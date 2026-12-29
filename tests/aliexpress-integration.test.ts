import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ALIEXPRESS_TOKEN_URL, aliExpressOAuthCookieOptions, hashOAuthValue, newOAuthState, safeEqualHex } from "../src/lib/integrations/aliexpress/auth";
import { signAliExpressParams } from "../src/lib/integrations/aliexpress/signature";
import { positiveInteger, requiredString } from "../src/lib/integrations/aliexpress/schemas";
import { normalizeAliExpressProduct, normalizeAliExpressProducts } from "../src/lib/integrations/aliexpress/normalize";
import { encryptProviderSecret, decryptProviderSecret } from "../src/lib/dropshipping/secret-vault";

test("AliExpress OAuth uses the official Singapore POST token endpoint", () => {
  assert.equal(DEFAULT_ALIEXPRESS_TOKEN_URL, "https://api-sg.aliexpress.com/oauth/access_token");
});

test("AliExpress OAuth state is high entropy and replay-safe by constant-time hash comparison", () => {
  const state = newOAuthState();
  assert.ok(state.length >= 43);
  const hash = hashOAuthValue(state);
  assert.equal(hash.length, 64);
  assert.equal(safeEqualHex(hash, hashOAuthValue(state)), true);
  assert.equal(safeEqualHex(hash, hashOAuthValue("different-state")), false);
});

test("AliExpress OAuth state cookies use HTTPS only when the callback origin uses HTTPS", () => {
  assert.equal(aliExpressOAuthCookieOptions("http://localhost:3000/api/integrations/aliexpress/start").secure, false);
  assert.equal(aliExpressOAuthCookieOptions("https://control.matjark.store/api/integrations/aliexpress/start").secure, true);
  assert.equal(aliExpressOAuthCookieOptions("http://localhost:3000/start").path, "/api/integrations/aliexpress/callback");
});

test("AliExpress parameter signing produces deterministic canonical MD5 and HMAC values", () => {
  const params = { session: "token", method: "aliexpress.test", app_key: "123" };
  assert.equal(signAliExpressParams(params, "secret", "md5"), signAliExpressParams(params, "secret", "md5"));
  assert.notEqual(signAliExpressParams(params, "secret", "md5"), signAliExpressParams(params, "different-secret", "md5"));
  const hmac = signAliExpressParams(params, "secret", "hmac-sha256");
  assert.match(hmac, /^[A-F0-9]{64}$/);
});

test("AliExpress API input schemas reject blank values and non-positive pagination", () => {
  assert.throws(() => requiredString("", "keywords"), /ALIEXPRESS_INPUT_INVALID_KEYWORDS/);
  assert.throws(() => positiveInteger(0, "page"), /ALIEXPRESS_INPUT_INVALID_PAGE/);
  assert.equal(requiredString(" phone ", "keywords"), "phone");
  assert.equal(positiveInteger(20, "pageSize"), 20);
});

test("AliExpress product responses normalize nested search results and optional fields", () => {
  const products = normalizeAliExpressProducts({ aliexpress_ds_product_search_response: { resp_result: { result: {
    products: { product: [
      { product_id: 12345, product_title: "Example product", target_sale_price: "12.30", target_sale_price_currency: "USD", product_main_image_url: "https://ae-pic.example/item.jpg", product_detail_url: "https://www.aliexpress.com/item/12345.html", access_token: "must-not-be-retained" },
      { product_id: "missing-title" },
    ] },
  } } } });
  assert.equal(products.length, 1);
  assert.equal(products[0].id, "12345");
  assert.equal(products[0].price, "12.30");
  assert.deepEqual(products[0].images, ["https://ae-pic.example/item.jpg"]);
  assert.equal("access_token" in products[0].raw, false);
  assert.equal(products[0].stock, null);
});

test("AliExpress product detail normalizes variants and matches the requested supplier ID", () => {
  const response = { product: {
    product_id: "12345",
    product_title: "Example product",
    description: "Details",
    sku_info: [{ sku_id: "variant-blue", sku_code: "SKU-B", sku_attr: "Blue / M", sku_price: "13.40", sku_stock: "7" }],
  } };
  assert.equal(normalizeAliExpressProduct(response, "wrong-id"), null);
  const product = normalizeAliExpressProduct(response, "12345");
  assert.equal(product?.variants[0].id, "variant-blue");
  assert.equal(product?.variants[0].sku, "SKU-B");
  assert.equal(product?.variants[0].stock, 7);
});

test("AliExpress product detail keeps structured source specifications available for localization", () => {
  const product = normalizeAliExpressProduct({ product: {
    product_id: "spec-product",
    product_title: "Portable Lamp",
    product_specs: [
      { attr_name: "Material", attr_value: "Aluminum" },
      { attr_name: "Weight", attr_value: "250 g" },
      { attr_name: "Incomplete" },
    ],
  } }, "spec-product");
  assert.deepEqual(product?.specifications, [
    { name: "Material", value: "Aluminum" },
    { name: "Weight", value: "250 g" },
  ]);
});

test("AliExpress token fixtures are encrypted and decrypted without exposing plaintext", () => {
  const previous = process.env.INTEGRATION_ENCRYPTION_KEY;
  process.env.INTEGRATION_ENCRYPTION_KEY = "11".repeat(32);
  try {
    const plaintext = JSON.stringify({ accessToken: "fixture-access", refreshToken: "fixture-refresh" });
    const encrypted = encryptProviderSecret(plaintext);
    assert.ok(encrypted);
    assert.equal(encrypted.toString("base64").includes("fixture-access"), false);
    assert.equal(decryptProviderSecret(encrypted), plaintext);
  } finally {
    if (previous === undefined) delete process.env.INTEGRATION_ENCRYPTION_KEY;
    else process.env.INTEGRATION_ENCRYPTION_KEY = previous;
  }
});
