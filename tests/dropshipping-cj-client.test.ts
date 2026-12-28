import assert from "node:assert/strict";
import test from "node:test";
import { CjApiError, cjRequest } from "../src/lib/integrations/suppliers/cj/client-core";
import { buildCjSupplierOrderPayload } from "../src/lib/integrations/suppliers/cj/orders-core";

test("CJ requests stay on the official host and keep tokens in the server-side header", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const result = await cjRequest<{ ok: boolean }>("/product/query", {
    token: "fixture-server-token",
    query: { pid: "product-1" },
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ code: 200, result: true, success: true, data: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  const parsedUrl = new URL(requestUrl);
  assert.equal(parsedUrl.protocol, "https:");
  assert.equal(parsedUrl.hostname, "developers.cjdropshipping.com");
  assert.equal(parsedUrl.pathname, "/api2.0/v1/product/query");
  assert.equal(parsedUrl.searchParams.get("pid"), "product-1");
  assert.equal(new Headers(requestInit?.headers).get("CJ-Access-Token"), "fixture-server-token");
  assert.equal(requestInit?.cache, "no-store");
  assert.deepEqual(result, { ok: true });
});

test("CJ errors are normalized without copying provider response text", async () => {
  await assert.rejects(
    cjRequest("/product/query", {
      fetcher: async () => new Response(JSON.stringify({ code: 123456, result: false, message: "private provider details" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    }),
    (error: unknown) => {
      assert.ok(error instanceof CjApiError);
      assert.equal(error.kind, "provider");
      assert.equal(error.message.includes("private provider details"), false);
      return true;
    },
  );
});

test("CJ order payload creates an unpaid order and validates address, logistics, and variants", () => {
  const payload = buildCjSupplierOrderPayload({
    orderNumber: "global-fulfillment:order-1:supplier-1",
    shippingCountry: "Egypt",
    shippingCountryCode: "EG",
    shippingCity: "Cairo",
    shippingCustomerName: "Customer",
    shippingAddress: "Street 1",
    logisticName: "CJPacket",
    fromCountryCode: "CN",
    products: [{ vid: "variant-1", quantity: 2, storeLineItemId: "order-1:0:variant-1" }],
  });

  assert.equal(payload.payType, 3);
  assert.equal(payload.orderFlow, 1);
  assert.equal(payload.products[0].quantity, 2);
  assert.throws(() => buildCjSupplierOrderPayload({
    orderNumber: "order-1",
    shippingCountry: "Egypt",
    shippingCountryCode: "EG",
    shippingCity: "Cairo",
    shippingCustomerName: "Customer",
    shippingAddress: "Street 1",
    logisticName: "",
    fromCountryCode: "CN",
    products: [{ vid: "variant-1", quantity: 1, storeLineItemId: "line-1" }],
  }), /CJ_ORDER_LOGISTICS_INVALID/);
});

test("CJ unpaid orders use the official create-order endpoint and stable payload", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  await cjRequest("/shopping/order/createOrderV2", {
    method: "POST",
    token: "fixture-server-token",
    body: { orderNumber: "same-key", payType: 3, products: [{ vid: "variant-1", quantity: 1 }] },
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ code: 200, result: true, success: true, data: { orderId: "cj-order-1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(new URL(requestUrl).pathname, "/api2.0/v1/shopping/order/createOrderV2");
  assert.equal(new Headers(requestInit?.headers).get("CJ-Access-Token"), "fixture-server-token");
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    orderNumber: "same-key",
    payType: 3,
    products: [{ vid: "variant-1", quantity: 1 }],
  });
});
