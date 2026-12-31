import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CODPARTNER_BASE_URL,
  CodPartnerApiError,
  CodPartnerClient,
  requestPasswordGrant,
  withUnauthorizedRetry,
} from "../src/lib/integrations/codpartner/client";
import { buildCodPartnerPayload } from "../src/lib/integrations/codpartner/order-payload";
import { isValidCodPartnerWebhookAuthorization } from "../src/lib/integrations/codpartner/webhook-auth";
import { codPartnerWebhookEventHash, parseCodPartnerWebhook } from "../src/lib/integrations/codpartner/webhook-payload";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("Password Grant sends only the documented fields to the fixed token URL", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const token = await requestPasswordGrant({
    clientId: "client-id",
    clientSecret: "client-secret",
    username: "seller@example.com",
    password: "seller-password",
  }, async (input, init = {}) => {
    calls.push({ url: String(input), init });
    return jsonResponse({ token_type: "Bearer", expires_in: 3600, access_token: "mock-token" });
  });

  assert.equal(calls[0].url, `${CODPARTNER_BASE_URL}/oauth/token`);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    grant_type: "password",
    client_id: "client-id",
    client_secret: "client-secret",
    username: "seller@example.com",
    password: "seller-password",
    scope: "read write",
  });
  assert.equal(token.access_token, "mock-token");
});

test("client uses documented lead, order, webhook, and shipping paths with Bearer auth", async () => {
  const calls: Array<{ url: string; init: RequestInit; body: unknown }> = [];
  const fetcher: typeof fetch = async (input, init = {}) => {
    calls.push({
      url: String(input),
      init,
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    if (String(input).endsWith("/api/shipping/supported_areas")) {
      return jsonResponse({ success: true, data: { "Saudi arabia": { cities: { Riyadh: { zones: [] } } } } });
    }
    return jsonResponse({ success: true, data: { id: 12, reference: "COD12" }, message: "ok" });
  };
  const client = new CodPartnerClient("mock-token", fetcher);
  const payload = {
    warehouse: "automatically",
    customer_name: "Customer",
    customer_phone1: "+966500000000",
    customer_country: "Saudi arabia",
    items: [{ sku: "partner-sku", quantity: 1, price: 25 }],
    currency: "SAR",
  };

  await client.getSupportedAreas();
  await client.createLead(payload);
  await client.updateLead("COD12", payload);
  await client.deleteLead("COD12");
  await client.createOrder(payload);
  await client.registerWebhook("https://control.example.test/api/integrations/codpartner/webhook", "hook-token");
  await client.deleteWebhook(3);

  assert.deepEqual(calls.map((call) => call.url.replace(CODPARTNER_BASE_URL, "")), [
    "/api/shipping/supported_areas",
    "/api/leads",
    "/api/leads/COD12",
    "/api/leads/COD12",
    "/api/orders",
    "/api/webhooks",
    "/api/webhooks/3",
  ]);
  assert.equal(new Headers(calls[1].init.headers).get("authorization"), "Bearer mock-token");
  assert.deepEqual(calls[5].body, {
    webhook_url: "https://control.example.test/api/integrations/codpartner/webhook",
    webhook_token: "hook-token",
  });
  assert.deepEqual(calls[6].body, null);
});

test("non-success API responses surface status without exposing response bodies", async () => {
  const client = new CodPartnerClient("mock-token", async () => jsonResponse({ message: "private details" }, 422));
  await assert.rejects(client.createOrder({
    warehouse: "automatically",
    customer_name: "Customer",
    customer_country: "Saudi arabia",
    items: [{ sku: "sku", quantity: 1, price: 1 }],
    currency: "SAR",
  }), (error: unknown) => error instanceof CodPartnerApiError
    && error.code === "CODPARTNER_HTTP_422"
    && error.message === "CODPARTNER_HTTP_422"
    && error.status === 422);

  await assert.rejects(requestPasswordGrant({
    clientId: "id", clientSecret: "secret", username: "user", password: "password",
  }, async () => jsonResponse({ error_description: "private details" }, 401)), (error: unknown) =>
    error instanceof CodPartnerApiError && error.code === "CODPARTNER_AUTH_FAILED");
});

test("a documented 401 causes one password-grant client refresh and one request retry", async () => {
  let requests = 0;
  const fetcher: typeof fetch = async () => {
    requests += 1;
    return requests === 1
      ? jsonResponse({ success: false, message: "Unauthenticated." }, 401)
      : jsonResponse({ success: true, data: { id: 1, reference: "COD1" } });
  };
  const expiredClient = new CodPartnerClient("expired-token", fetcher);
  const freshClient = new CodPartnerClient("fresh-token", fetcher);
  const result = await withUnauthorizedRetry(
    (client) => client.createOrder({
      warehouse: "automatically",
      customer_name: "Customer",
      customer_country: "Saudi arabia",
      items: [{ sku: "sku", quantity: 1, price: 1 }],
      currency: "SAR",
    }),
    async () => expiredClient,
    async () => freshClient,
  );
  assert.equal(requests, 2);
  assert.equal(result.data?.reference, "COD1");
});

test("order mapping requires supported country/city and complete SKUs", () => {
  const order = {
    id: "order-id",
    order_number: "MJ-ABC12345",
    status: "accepted",
    created_at: "2026-12-30T12:00:00.000Z",
    notes: "Ring first",
    customer: { customer_name: "Customer", customer_email: null, customer_phone: "+966500000000" },
    address: { country: "Saudi arabia", city: "Riyadh", line1: "Street 1", line2: null, latitude: null, longitude: null },
    items: [{ quantity: 1, unit_price: "25.50", product: { sku: "partner-sku" }, variant: null }],
  };
  const areas = { "Saudi arabia": { cities: { Riyadh: { zones: ["Olaya"] } } } };
  const result = buildCodPartnerPayload(order, { customer_country: "Saudi arabia", currency: "sar" }, areas);
  assert.equal(result.customer_country, "Saudi arabia");
  assert.equal(result.currency, "SAR");
  assert.equal(result.order_reference, "MJ-ABC12345");
  assert.deepEqual(result.items, [{ sku: "partner-sku", quantity: 1, price: 25.5 }]);
  assert.equal("delivery_fee" in result, false);
  const mapped = buildCodPartnerPayload({
    ...order,
    address: { ...order.address, country: "SA", city: "Riyadh Central" },
  }, {
    customer_country: "Saudi arabia",
    currency: "SAR",
    mapping: { partner_country: "Saudi arabia", partner_city: "Riyadh", partner_zone: "Olaya" },
  }, areas);
  assert.equal(mapped.customer_city, "Riyadh");
  assert.equal(mapped.customer_zone, "Olaya");
  assert.throws(
    () => buildCodPartnerPayload({ ...order, address: { ...order.address, country: "SA" } }, { customer_country: "Saudi arabia", currency: "SAR" }, areas),
    (error: unknown) => error instanceof CodPartnerApiError && error.code === "CODPARTNER_ADDRESS_MAPPING_MISSING",
  );
  assert.throws(
    () => buildCodPartnerPayload({
      ...order,
      address: { ...order.address, country: "Unknown" },
    }, { customer_country: "Unknown", currency: "SAR" }, areas),
    (error: unknown) => error instanceof CodPartnerApiError && error.code === "CODPARTNER_COUNTRY_UNSUPPORTED",
  );
  assert.throws(
    () => buildCodPartnerPayload({ ...order, items: [{ ...order.items[0], product: { sku: null } }] }, { customer_country: "Saudi arabia", currency: "SAR" }, areas),
    (error: unknown) => error instanceof CodPartnerApiError && error.code === "CODPARTNER_PRODUCTS_INCOMPLETE",
  );
});

test("webhook validation and idempotency hash use documented status payload", () => {
  const payload = parseCodPartnerWebhook({
    reference: "COD2955612",
    order_status: "Confirmed",
    shipment_status: "In transit",
    fulfilled_at: "2024-07-09 00:00:00",
    shipped_at: "2024-07-10 16:37:44",
    delivered_at: null,
    undocumented: "ignored",
  });
  assert.ok(payload);
  assert.equal(payload.delivered_at, null);
  assert.equal(codPartnerWebhookEventHash(payload), codPartnerWebhookEventHash(payload));
  assert.notEqual(
    codPartnerWebhookEventHash(payload),
    codPartnerWebhookEventHash({ ...payload, shipment_status: "Delivered" }),
  );
  assert.equal(parseCodPartnerWebhook({ ...payload, shipped_at: "not-a-date" }), null);
  assert.equal(parseCodPartnerWebhook({ ...payload, reference: "" }), null);
});

test("webhook authentication requires the exact configured Bearer token", () => {
  assert.equal(isValidCodPartnerWebhookAuthorization("Bearer secret-token", "secret-token"), true);
  assert.equal(isValidCodPartnerWebhookAuthorization("Bearer other-token", "secret-token"), false);
  assert.equal(isValidCodPartnerWebhookAuthorization("secret-token", "secret-token"), false);
  assert.equal(isValidCodPartnerWebhookAuthorization(null, "secret-token"), false);
  assert.equal(isValidCodPartnerWebhookAuthorization("Bearer secret-token", ""), false);
});
