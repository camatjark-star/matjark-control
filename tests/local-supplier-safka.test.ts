import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createSafkaClient, mergeSafkaProductDetails, normalizeSafkaProduct, SafkaApiError, validateSafkaApiKeyInput } from "../src/lib/integrations/local-suppliers/safka";
import { createLocalSupplierAdapter, LocalSupplierAccessRequired, parsePendingLocalSupplierCredential } from "../src/lib/integrations/local-suppliers/adapter";
import { hydrateSafkaProducts, matchLocalCategoryId, mergeReviewedVariantCosts, providerProductUpsertRow, resolveLocalCategoryId } from "../src/lib/integrations/local-suppliers/catalog";
import { safeLocalSupplierImageUrl } from "../src/lib/integrations/local-suppliers/media";
import { isLocalSupplierVariantAvailable, resolveLocalSupplierVariantCost } from "../src/lib/integrations/local-suppliers/publication";
import { isLocalSupplierProductCustomerVisible } from "../src/lib/integrations/local-suppliers/publication-visibility";
import { getLocalSupplierDispatchBlockReason } from "../src/lib/integrations/local-suppliers/dispatch-eligibility";
import { createMsweqClient, normalizeMsweqProduct, validateMsweqCredentials, verifyMsweqSignature } from "../src/lib/integrations/local-suppliers/msweq";
import { getLocalSupplierStatus } from "../src/lib/integrations/local-suppliers/status";

test("successful supplier tests render as connected for Safka and Msweq", () => {
  assert.deepEqual(getLocalSupplierStatus("safka", "connected"), { kind: "connected", label: "اتصال موثق" });
  assert.deepEqual(getLocalSupplierStatus("msweq", "connected"), { kind: "connected", label: "اتصال موثق" });
  assert.equal(getLocalSupplierStatus("msweq", "access_required").kind, "approval");
  assert.equal(getLocalSupplierStatus("msweq", "error").label, "تعذر الاتصال");
});

test("Msweq credentials and webhook signing are server-only and validated", () => {
  assert.ok(validateMsweqCredentials("mpt_1234abcd.ABC_def-123", "pwh_12345678"));
  const secret = "pwh_test-signing-secret";
  const body = Buffer.from("{\"id\":\"evt-1\",\"type\":\"ping\",\"data\":{\"message\":\"test\"}}");
  const timestamp = Math.floor(Date.now() / 1000);
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
  assert.equal(verifyMsweqSignature(secret, body, `t=${timestamp},v1=${expected}`, timestamp), true);
  assert.equal(verifyMsweqSignature(secret, body, `t=${timestamp - 301},v1=${expected}`, timestamp), false);
});

test("Msweq catalog normalization preserves SKU stock and cost", () => {
  const product = normalizeMsweqProduct({
    code: "1001",
    name: "Winter velvet pyjama",
    description: "Warm",
    category: "Pyjamas",
    status: "active",
    images: ["https://cdn.example.com/a.jpg"],
    variants: [
      { sku: "1001-BLK-L", color: "Black", size: "L", cost_price: "300.00", min_price: "450.00", suggested_price: "499.00", available: 10, active: true },
      { sku: "1001-BLK-XL", color: "Black", size: "XL", cost_price: "300.00", min_price: "450.00", suggested_price: "499.00", available: 0, active: true },
    ],
  });
  assert.ok(product);
  assert.equal(product.provider_id, "msweq");
  assert.equal(product.external_product_id, "1001");
  assert.equal(product.manual_stock_quantity, 10);
  assert.equal(product.provider_available, true);
  assert.equal(product.variants.length, 2);
  assert.equal(product.variants[0].stock_quantity, 10);
  assert.equal(product.variants[1].is_available, false);
});

test("Msweq client reads documented endpoints and sends bearer API key", async () => {
  const calls: string[] = [];
  const api = createMsweqClient({
    apiKey: "mpt_1234abcd.ABC_def",
    signingSecret: "pwh_test-signing-secret",
  }, async (input) => {
    calls.push(String(input));
    const url = String(input);
    if (url.includes("/shipping-zones")) return new Response(JSON.stringify({ ok: true, zones: [{ code: "CAI", name: "القاهرة", fee: "75.00" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/stock")) return new Response(JSON.stringify({ ok: true, items: [{ sku: "1001-BLK-L", available: 10 }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/products")) return new Response(JSON.stringify({ ok: true, products: [], next_cursor: null }), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ ok: true, connection: { connection_id: "1", mode: "test" } }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  await api.getMe();
  await api.getShippingZones();
  await api.getStock();
  await api.listProducts();
  assert.equal(calls.some((url) => url.endsWith("/me")), true);
  assert.equal(calls.some((url) => url.endsWith("/shipping-zones")), true);
  assert.equal(calls.some((url) => url.endsWith("/stock")), true);
  assert.equal(calls.some((url) => url.includes("/products?")), true);
});

test("Msweq order submission uses a stable external id and documented fields", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const api = createMsweqClient({
    apiKey: "mpt_1234abcd.ABC_def",
    signingSecret: "pwh_test-signing-secret",
  }, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({
      ok: true,
      order: {
        number: "K100001",
        external_id: "MATJARK-ORDER-1",
        status: "new",
        cod_amount: "574.00",
      },
    }), { status: 201, headers: { "Content-Type": "application/json" } });
  });
  const order = await api.createOrder({
    external_id: "MATJARK-ORDER-1",
    customer_name: "عميل تجريبي",
    customer_phone: "01012345678",
    governorate: "CAI",
    city: "Nasr City",
    address: "12 Abbas El Akkad Street",
    lines: [{ sku: "1001-BLK-L", qty: 1, unit_price: "499.00" }],
    shipping_fee: "75.00",
    discount: "0.00",
    paid_online: false,
  });
  assert.equal(requestUrl, "https://msweq.com/api/partner/v1/orders");
  assert.equal(requestInit?.method, "POST");
  const body = JSON.parse(String(requestInit?.body));
  assert.equal(body.external_id, "MATJARK-ORDER-1");
  assert.equal(body.paid_online, false);
  assert.deepEqual(body.lines, [{ sku: "1001-BLK-L", qty: 1, unit_price: "499.00" }]);
  assert.equal(order.number, "K100001");
});

test("local supplier dispatch requires confirmed payment except for supported cash-on-delivery orders", () => {
  const base = {
    orderStatus: "pending",
    paymentStatus: "paid",
    paymentMethod: "instapay",
    customerCodSupported: false,
  };

  assert.equal(getLocalSupplierDispatchBlockReason(base), null);
  assert.equal(getLocalSupplierDispatchBlockReason({ ...base, paymentStatus: "pending" }), "payment_not_confirmed");
  assert.equal(getLocalSupplierDispatchBlockReason({ ...base, orderStatus: "cancelled" }), "order_cancelled");
  assert.equal(getLocalSupplierDispatchBlockReason({ ...base, paymentStatus: "refunded" }), "payment_reversed");
  assert.equal(getLocalSupplierDispatchBlockReason({
    ...base,
    paymentStatus: "pending",
    paymentMethod: "cash",
    customerCodSupported: true,
  }), null);
  assert.equal(getLocalSupplierDispatchBlockReason({
    ...base,
    paymentStatus: "pending",
    paymentMethod: "cash",
  }), "cash_not_supported");
});

test("customer visibility requires the same active publication links as the public catalog policy", () => {
  const input = {
    source: { id: "source-1", provider_id: "safka", source_status: "published", provider_available: true, platform_product_id: "product-1" },
    product: { id: "product-1", vendor_id: null, catalog_scope: "local", local_store_id: "store-1", category_id: "category-1", admin_deleted_at: null, is_available: true },
    store: { id: "store-1", store_slug: "local-electronics-a1b2c3d4e5f6", status: "active", category_id: "category-1" },
    mapping: { source_product_id: "source-1", product_id: "product-1", source_status: "active" },
    providerIntegrationStatus: "connected",
    activeCategoryIds: new Set(["category-1"]),
  };

  assert.equal(isLocalSupplierProductCustomerVisible(input), true);
  assert.equal(isLocalSupplierProductCustomerVisible({ ...input, product: { ...input.product!, admin_deleted_at: "2026-12-30T00:00:00.000Z" } }), false);
  assert.equal(isLocalSupplierProductCustomerVisible({ ...input, mapping: { ...input.mapping, source_status: "paused" } }), false);
  assert.equal(isLocalSupplierProductCustomerVisible({ ...input, activeCategoryIds: new Set() }), false);
  assert.equal(isLocalSupplierProductCustomerVisible({
    ...input,
    source: { ...input.source, provider_id: "taager" },
  }), true);
  assert.equal(isLocalSupplierProductCustomerVisible({
    ...input,
    store: { ...input.store, category_id: "category-2" },
  }), false);
  assert.equal(isLocalSupplierProductCustomerVisible({
    ...input,
    product: { ...input.product!, category_id: null },
  }), false);
  assert.equal(isLocalSupplierProductCustomerVisible({ ...input, providerIntegrationStatus: "access_required" }), false);
});

test("variant availability requires positive option or product stock", () => {
  assert.equal(isLocalSupplierVariantAvailable(true, 0, 10), false);
  assert.equal(isLocalSupplierVariantAvailable(true, null, 10), true);
  assert.equal(isLocalSupplierVariantAvailable(true, null, 0), false);
});

test("publishing an unavailable variant with no positive cost falls back to the product cost", () => {
  assert.equal(resolveLocalSupplierVariantCost(0, false, 125), 125);
  assert.equal(resolveLocalSupplierVariantCost(null, false, 125), 125);
});

test("an available variant with zero cost remains invalid for publish validation", () => {
  assert.equal(resolveLocalSupplierVariantCost(0, true, 125), 0);
});

test("normalizes supplier cost from the Safka price and commission while keeping undeclared stock unknown", () => {
  const product = normalizeSafkaProduct({
    _id: "product-1",
    name: "منتج محلي",
    description: "وصف",
    barcode: "sku-1",
    sale_price: 420,
    commission: 20,
    images: ["https://cdn.example.com/a.webp", "http://unsafe.example/a.jpg"],
    properties: [{ _id: "variant-1", key: "أحمر", value: 50, sale_price: "430", is_available: true }],
    is_active: true,
  }, "2026-12-29T00:00:00.000Z");

  assert.ok(product);
  assert.equal(product.external_product_id, "product-1");
  assert.equal(product.source_price, 420);
  assert.equal(product.supplier_cost_egp, 400);
  assert.equal(product.manual_stock_quantity, null);
  assert.deepEqual(product.images, ["https://cdn.example.com/a.webp"]);
  assert.equal(product.variants[0]?.sale_price, 430);
  assert.equal(product.variants[0]?.supplier_cost_egp, 400);
  assert.equal(product.provider_available, true);
});

test("requires an active available Safka property before publishing provider availability", () => {
  const noProperties = normalizeSafkaProduct({ _id: "product-2", name: "بدون خيارات", is_active: true, properties: [] });
  const unavailable = normalizeSafkaProduct({ _id: "product-3", name: "نفد", is_active: true, properties: [{ _id: "v-3", key: "أسود", is_available: false }] });
  assert.equal(noProperties?.provider_available, false);
  assert.equal(unavailable?.provider_available, false);
});

test("reads nested Safka category and inventory data and derives availability from positive stock", () => {
  const product = normalizeSafkaProduct({
    _id: "product-stock",
    name: "منتج بمخزون",
    category: { _id: "source-category-1", name: { ar: "إلكترونيات", en: "Electronics" } },
    inventory: { available_quantity: "7" },
    properties: [{ _id: "variant-stock", key: "أسود", stock: { quantity: 7 } }],
    is_active: true,
  });

  assert.ok(product);
  assert.equal(product.category_name, "إلكترونيات");
  assert.equal(product.manual_stock_quantity, 7);
  assert.equal(product.variants[0]?.stock_quantity, 7);
  assert.equal(product.variants[0]?.is_available, true);
  assert.equal(product.provider_available, true);
});

test("merges detailed stock and category into summary product fields", () => {
  const merged = mergeSafkaProductDetails(
    {
      _id: "product-detail",
      name: "منتج",
      properties: [{ _id: "variant-detail", key: "أزرق", is_available: true }],
    },
    {
      _id: "product-detail",
      inventory: { available_quantity: 4 },
      category: { name: { ar: "أدوات منزلية" } },
      properties: [{ _id: "variant-detail", stock_quantity: 4 }],
    },
  );
  const product = normalizeSafkaProduct(merged);

  assert.ok(product);
  assert.equal(product.category_name, "أدوات منزلية");
  assert.equal(product.manual_stock_quantity, 4);
  assert.equal(product.variants[0]?.stock_quantity, 4);
  assert.equal(product.variants[0]?.is_available, true);
});

test("maps a supplier category to an exact Arabic, English, or slug match only", () => {
  const categories = [
    { id: "electronics-id", name: { ar: "إلكترونيات", en: "Electronics" }, slug: "electronics" },
    { id: "home-id", name: { ar: "الأدوات المنزلية", en: "Home Tools" }, slug: "home-tools" },
  ];

  assert.equal(matchLocalCategoryId("ELECTRONICS", categories), "electronics-id");
  assert.equal(matchLocalCategoryId("الأدوات المنزلية", categories), "home-id");
  assert.equal(matchLocalCategoryId("Home", categories), null);
});

test("manual local category selection works without supplier category and overrides automatic matches", () => {
  const categories = [
    { id: "electronics-id", name: { ar: "إلكترونيات", en: "Electronics" }, slug: "electronics" },
    { id: "home-id", name: { ar: "الأدوات المنزلية", en: "Home Tools" }, slug: "home-tools" },
  ];

  assert.equal(resolveLocalCategoryId("home-id", null, null, categories), "home-id");
  assert.equal(resolveLocalCategoryId("home-id", null, "Electronics", categories), "home-id");
  assert.equal(resolveLocalCategoryId(null, "home-id", null, categories), "home-id");
  assert.equal(resolveLocalCategoryId(null, null, "Electronics", categories), "electronics-id");
  assert.equal(resolveLocalCategoryId(null, null, null, categories), null);
  assert.equal(resolveLocalCategoryId(null, null, "Unknown supplier category", categories), null);
});

test("lists products through the official public API with Safka key header", async () => {
  let calledUrl = "";
  let calledHeaders: Headers | undefined;
  const client = createSafkaClient("secret-key", async (input, init) => {
    calledUrl = String(input);
    calledHeaders = new Headers(init?.headers);
    return Response.json({ data: [{ _id: "x" }], pages: 2, itemsCount: 51, currentPage: 1 });
  });
  const result = await client.listProducts(1, 50, "lamp");
  assert.match(calledUrl, /^https:\/\/api\.safka-eg\.com\/api\/v1\/public\/products\?/);
  assert.match(calledUrl, /query=lamp/);
  assert.equal(calledHeaders?.get("api-safka-key"), "secret-key");
  assert.equal(result.pages, 2);
  assert.equal(result.totalItems, 51);
});

test("fetches detailed products from the supplier detail endpoint", async () => {
  let calledUrl = "";
  const client = createSafkaClient("secret-key", async (input) => {
    calledUrl = String(input);
    return Response.json({
      data: {
        product: {
          _id: "product-detail",
          name: "منتج",
          stock_quantity: 6,
        },
      },
    });
  });

  const product = await client.getProduct("product-detail");

  assert.match(calledUrl, /\/product\/product-detail$/);
  assert.equal(product.stock_quantity, 6);
});

test("manual Safka API key input trims outer whitespace and rejects empty, short, and oversized values", () => {
  assert.equal(validateSafkaApiKeyInput("  spk-valid-key  "), "spk-valid-key");
  assert.equal(validateSafkaApiKeyInput("short"), null);
  assert.equal(validateSafkaApiKeyInput(" ".repeat(12)), null);
  assert.equal(validateSafkaApiKeyInput("x".repeat(8193)), null);
  assert.equal(validateSafkaApiKeyInput(null), null);
});

test("submits the documented Safka order shape and extracts its external identifier", async () => {
  let body: Record<string, unknown> = {};
  const client = createSafkaClient("secret-key", async (_input, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ success: true, data: { _id: "safka-order-1", serial_number: "SK-1", status: "pending" } }, { status: 201 });
  });
  const result = await client.createOrder({
    client_name: "Test Customer", client_phone1: "01000000000", client_address: "Cairo",
    shipping_governorate: "gov-id", city: "city-id", total: 500, commission: 70,
    items: [{ product: "product-1", property: "variant-1", qty: 1 }],
  });
  assert.equal(result.externalId, "safka-order-1");
  assert.equal(result.serialNumber, "SK-1");
  assert.equal(body.shipping_governorate, "gov-id");
  assert.deepEqual(body.items, [{ product: "product-1", property: "variant-1", qty: 1 }]);
});

test("classifies failed order responses so uncertain sends are never retried automatically", async () => {
  const rejected = createSafkaClient("secret-key", async () => Response.json({ success: false }, { status: 400 }));
  await assert.rejects(() => rejected.createOrder({
    client_name: "Customer", client_phone1: "01000000000", client_address: "Cairo",
    shipping_governorate: "g", city: "c", total: 100, commission: 0,
    items: [{ product: "p", property: "v", qty: 1 }],
  }), (error: unknown) => error instanceof SafkaApiError && error.uncertain === false);

  const uncertain = createSafkaClient("secret-key", async () => Response.json({ error: "timeout" }, { status: 502 }));
  await assert.rejects(() => uncertain.createOrder({
    client_name: "Customer", client_phone1: "01000000000", client_address: "Cairo",
    shipping_governorate: "g", city: "c", total: 100, commission: 0,
    items: [{ product: "p", property: "v", qty: 1 }],
  }), (error: unknown) => error instanceof SafkaApiError && error.uncertain === true);
});

test("provider factory exposes only the configured official Safka adapter", () => {
  const adapter = createLocalSupplierAdapter("safka", "official-key");
  assert.equal(adapter.providerId, "safka");
  assert.equal(typeof adapter.catalog.listProducts, "function");
  assert.throws(() => createLocalSupplierAdapter("taager", ""), LocalSupplierAccessRequired);
});

test("pending suppliers accept bounded API credentials but never Safka or arbitrary providers", () => {
  for (const providerId of ["taager", "angazny", "msweq"] as const) {
    assert.deepEqual(parsePendingLocalSupplierCredential(providerId, "  api-token  "), { providerId, credential: "api-token" });
  }
  assert.equal(parsePendingLocalSupplierCredential("safka", "api-token"), null);
  assert.equal(parsePendingLocalSupplierCredential("unknown", "api-token"), null);
  assert.equal(parsePendingLocalSupplierCredential("taager", "  "), null);
  assert.equal(parsePendingLocalSupplierCredential("taager", "x".repeat(8193)), null);
  assert.equal(parsePendingLocalSupplierCredential("taager", new Blob(["secret"])), null);
});

test("provider sync preserves staff reviewed option costs and does not overwrite the approved base cost", () => {
  const incoming = normalizeSafkaProduct({ _id: "product-review", name: "Product", properties: [{ _id: "option-1", key: "Blue", is_available: true }] });
  assert.ok(incoming);
  const merged = mergeReviewedVariantCosts(incoming, { variants: [{ _id: "option-1", key: "Old Blue", supplier_cost_egp: 245 }] });
  const row = providerProductUpsertRow(merged);
  assert.equal((row.variants as Array<{ supplier_cost_egp?: number }>)[0]?.supplier_cost_egp, 245);
  assert.equal("supplier_cost_egp" in row, false);
  assert.equal("manual_stock_quantity" in row, false);
});

test("supplier quantity updates replace stale stored stock, including a real zero", () => {
  const incoming = normalizeSafkaProduct({ _id: "product-stock-refresh", name: "Product", stock_quantity: 0 });
  assert.ok(incoming);

  const merged = mergeReviewedVariantCosts(incoming, { manual_stock_quantity: 12 });

  assert.equal(merged.manual_stock_quantity, 0);
  assert.equal(providerProductUpsertRow(merged).manual_stock_quantity, 0);
});

test("catalog hydration fetches missing supplier stock, cost, category, and images before import", async () => {
  let requestedId = "";
  const [result] = await hydrateSafkaProducts(
    [{ _id: "product-hydrate", name: "منتج", properties: [{ _id: "variant-hydrate", key: "أزرق", is_available: true }] }],
    async (id) => {
      requestedId = id;
      return {
        _id: id,
        sale_price: 120,
        commission: 20,
        stock_quantity: 8,
        category: { name: { ar: "إلكترونيات" } },
        images: ["https://cdn.example.com/product.webp"],
        properties: [{ _id: "variant-hydrate", stock_quantity: 8 }],
      };
    },
  );

  assert.equal(requestedId, "product-hydrate");
  assert.ok(result);
  assert.equal(result.detailUnavailable, false);
  assert.equal(result.product.manual_stock_quantity, 8);
  assert.equal(result.product.supplier_cost_egp, 100);
  assert.equal(result.product.category_name, "إلكترونيات");
  assert.deepEqual(result.product.images, ["https://cdn.example.com/product.webp"]);
  const row = providerProductUpsertRow(result.product);
  assert.equal(row.manual_stock_quantity, 8);
  assert.equal(row.supplier_cost_egp, 100);
  assert.deepEqual(row.images, ["https://cdn.example.com/product.webp"]);
});

test("catalog hydration preserves unknown supplier stock when detail retrieval fails", async () => {
  const [result] = await hydrateSafkaProducts(
    [{ _id: "product-unknown-stock", name: "منتج", sale_price: 90 }],
    async () => {
      throw new Error("supplier unavailable");
    },
  );

  assert.ok(result);
  assert.equal(result.detailUnavailable, true);
  assert.equal(result.product.manual_stock_quantity, null);
});

test("local supplier image URLs allow secure remote images without relaxing HTTP image rules", () => {
  assert.equal(safeLocalSupplierImageUrl("https://cdn.example.com/product.webp"), "https://cdn.example.com/product.webp");
  assert.equal(safeLocalSupplierImageUrl("http://cdn.example.com/product.webp"), null);
  assert.equal(safeLocalSupplierImageUrl("https://user:password@cdn.example.com/product.webp"), null);
  assert.equal(safeLocalSupplierImageUrl("javascript:alert(1)"), null);
});
