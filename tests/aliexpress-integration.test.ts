import assert from "node:assert/strict";
import test from "node:test";
import {
  aliExpressOAuthCookieOptions,
  aliExpressRefreshEndpoint,
  buildAliExpressAuthorizationUrl,
  DEFAULT_ALIEXPRESS_TOKEN_URL,
  exchangeAliExpressCodeWithConfig,
  hashOAuthValue,
  isAliExpressOAuthStateValid,
  newOAuthState,
  normalizeAliExpressTokenEndpoint,
  refreshAliExpressTokenWithConfig,
  safeEqualHex,
  type AliExpressOAuthConfig,
} from "../src/lib/integrations/aliexpress/auth";
import { signAliExpressParams, signAliExpressSystemParams } from "../src/lib/integrations/aliexpress/signature";
import {
  aliExpressFreightQueryParameters,
  aliExpressProductDetailParameters,
  aliExpressProductSearchParameters,
  ALIEXPRESS_PRODUCT_SORTS,
  positiveInteger,
  requiredString,
} from "../src/lib/integrations/aliexpress/schemas";
import {
  inspectAliExpressProductResponse,
  normalizeAliExpressProduct,
  normalizeAliExpressProducts,
  normalizeAliExpressShippingOptions,
} from "../src/lib/integrations/aliexpress/normalize";
import { buildAliExpressSignedParams } from "../src/lib/integrations/aliexpress/request-params";
import { AliExpressIntegrationError, safeAliExpressErrorCode } from "../src/lib/integrations/aliexpress/errors";
import { encryptProviderSecret, decryptProviderSecret } from "../src/lib/dropshipping/secret-vault";

const oauthConfig: AliExpressOAuthConfig = {
  appKey: "fixture-app-key",
  appSecret: "fixture-app-secret",
  callbackUrl: "https://control.matjark.store/api/integrations/aliexpress/callback",
  authorizeUrl: "https://api-sg.aliexpress.com/oauth/authorize",
  tokenUrl: DEFAULT_ALIEXPRESS_TOKEN_URL,
  apiBaseUrl: "https://api-sg.aliexpress.com/sync",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json;charset=utf-8" },
  });
}

function hasIntegrationCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

test("AliExpress Seller Authorization builds the registered redirect URI and includes state", () => {
  const url = new URL(buildAliExpressAuthorizationUrl(oauthConfig, "state-value"));
  assert.equal(url.origin + url.pathname, "https://api-sg.aliexpress.com/oauth/authorize");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("client_id"), oauthConfig.appKey);
  assert.equal(url.searchParams.get("redirect_uri"), oauthConfig.callbackUrl);
  assert.equal(url.searchParams.get("state"), "state-value");
  assert.equal(url.searchParams.has("client_secret"), false);
});

test("AliExpress Seller Authorization exchanges code at the signed Open Platform endpoint", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  let requestSecretLeaked = false;
  const credentials = await exchangeAliExpressCodeWithConfig("single-use-code", oauthConfig, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    requestSecretLeaked = String(input).includes(oauthConfig.appSecret) || String(init?.body).includes(oauthConfig.appSecret);
    return jsonResponse({
      code: "0",
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
      expires_in: "3600",
      refresh_expires_in: "86400",
      account_id: "seller-123",
    });
  });
  const tokenUrl = new URL(requestUrl);
  assert.equal(tokenUrl.origin + tokenUrl.pathname, "https://api-sg.aliexpress.com/rest/auth/token/create");
  assert.equal(requestInit?.method, "POST");
  assert.match(String(new Headers(requestInit?.headers).get("content-type")), /application\/x-www-form-urlencoded/);
  const form = new URLSearchParams(String(requestInit?.body));
  const query = Object.fromEntries(tokenUrl.searchParams);
  const signature = query.sign;
  delete query.sign;
  assert.deepEqual(Object.keys(query).sort(), ["app_key", "sign_method", "timestamp"]);
  assert.deepEqual(Object.fromEntries(form), { code: "single-use-code" });
  assert.equal(query.app_key, oauthConfig.appKey);
  assert.equal(query.sign_method, "sha256");
  assert.ok(Number(query.timestamp) > Date.now() - 60_000);
  assert.ok(Number(query.timestamp) <= Date.now() + 1_000);
  assert.equal("client_secret" in query, false);
  assert.equal("redirect_uri" in query, false);
  assert.equal("grant_type" in query, false);
  assert.equal(signature, signAliExpressSystemParams("/auth/token/create", {
    ...query,
    code: "single-use-code",
  }, oauthConfig.appSecret));
  assert.equal(requestSecretLeaked, false);
  assert.equal(requestInit?.redirect, "manual");
  assert.deepEqual(credentials, {
    accessToken: "fixture-access",
    refreshToken: "fixture-refresh",
    accessTokenExpiresAt: credentials.accessTokenExpiresAt,
    refreshTokenExpiresAt: credentials.refreshTokenExpiresAt,
    accountId: "seller-123",
  });
  assert.ok(Date.parse(credentials.accessTokenExpiresAt) > Date.now());
  assert.ok(Date.parse(credentials.refreshTokenExpiresAt) > Date.now());
});

test("AliExpress IOP token signature matches the documented system-call test vector", () => {
  const parameters = {
    app_key: "12345678",
    code: "3_500102_JxZ05Ux3cnnSSUm6dCxYg6Q26",
    sign_method: "sha256",
    timestamp: "1517820392000",
  };
  assert.equal(
    signAliExpressSystemParams("/auth/token/create", parameters, "helloworld"),
    "35607762342831B6A417A0DED84B79C05FEFBF116969C48AD6DC00279A9F4D81",
  );
});

test("AliExpress system signature rejects an empty secret or missing token parameters", () => {
  const valid = { app_key: "test-key", code: "test-code", sign_method: "sha256", timestamp: "1" };
  assert.throws(() => signAliExpressSystemParams("/auth/token/create", valid, ""), /ALIEXPRESS_APP_SECRET_MISSING/);
  assert.throws(
    () => signAliExpressSystemParams("/auth/token/create", { ...valid, app_key: "" }, "secret"),
    /ALIEXPRESS_TOKEN_SIGN_PARAMETERS_MISSING/,
  );
  assert.throws(
    () => signAliExpressSystemParams("/auth/token/create", { app_key: "key", sign_method: "sha256", timestamp: "1" }, "secret"),
    /ALIEXPRESS_TOKEN_SIGN_PARAMETERS_MISSING/,
  );
});

test("AliExpress system signature is independent of parameter order and signs raw values before form encoding", () => {
  const params = {
    app_key: "test-key",
    code: "code +/=",
    sign_method: "sha256",
    timestamp: "123",
  };
  const reversed = Object.fromEntries(Object.entries(params).reverse());
  const signature = signAliExpressSystemParams("/auth/token/create", params, "secret");
  assert.equal(signAliExpressSystemParams("/auth/token/create", reversed, "secret"), signature);
  const encoded = new URLSearchParams(params);
  assert.equal(encoded.get("code"), params.code);
  assert.notEqual(signAliExpressSystemParams("/auth/token/create", { ...params, code: encodeURIComponent(params.code) }, "secret"), signature);
});

test("AliExpress token endpoint normalizes legacy production and REST-base environment values", () => {
  assert.equal(
    normalizeAliExpressTokenEndpoint("https://api-sg.aliexpress.com/auth/token/create"),
    "https://api-sg.aliexpress.com/rest/auth/token/create",
  );
  assert.equal(
    normalizeAliExpressTokenEndpoint("https://api-sg.aliexpress.com/rest"),
    "https://api-sg.aliexpress.com/rest/auth/token/create",
  );
  assert.equal(normalizeAliExpressTokenEndpoint(), DEFAULT_ALIEXPRESS_TOKEN_URL);
  assert.throws(
    () => normalizeAliExpressTokenEndpoint("https://api-sg.aliexpress.com/rest/rest/auth/token/create"),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_ENDPOINT_INVALID"),
  );
});

test("AliExpress HTTP 404 remains an endpoint error, not a credentials error", async () => {
  let requests = 0;
  let observedError: unknown;
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("fixture-code", oauthConfig, async () => {
      requests++;
      return jsonResponse({
        code: "RouteNotFound",
        message: "provider response must not be copied into an error",
        request_id: "fixture-request",
        _trace_id_: "fixture-trace",
      }, 404);
    }),
    (error: unknown) => {
      observedError = error;
      return hasIntegrationCode(error, "ALIEXPRESS_TOKEN_HTTP_404");
    },
  );
  assert.equal(requests, 1);
  assert.ok(observedError instanceof Error && "details" in observedError);
  if (observedError instanceof Error && "details" in observedError) {
    const details = observedError.details as { providerCode?: string; httpStatus?: number };
    assert.equal(details.providerCode, "RouteNotFound");
    assert.equal(details.httpStatus, 404);
    assert.equal(observedError.message.includes("provider response"), false);
    assert.equal("requestId" in observedError && observedError.requestId, "fixture-request");
    assert.equal("traceId" in observedError && observedError.traceId, "fixture-trace");
  }
});

test("AliExpress token endpoint redirects are not followed to another route", async () => {
  let redirectMode: RequestRedirect | undefined;
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("fixture-code", oauthConfig, async (_input, init) => {
      redirectMode = init?.redirect as RequestRedirect | undefined;
      return new Response(null, {
        status: 302,
        headers: { location: "https://api-sg.aliexpress.com/rest/auth/token/create" },
      });
    }),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_HTTP_302"),
  );
  assert.equal(redirectMode, "manual");
});

test("AliExpress HTTP 404 non-JSON responses retain safe response metadata", async () => {
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("fixture-code", oauthConfig, async () => new Response("<html>not-found</html>", {
      status: 404,
      headers: { "content-type": "text/html", "x-request-id": "fixture-html-request" },
    })),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_HTTP_404")
      && error instanceof Error
      && "details" in error
      && (error.details as { contentType?: string }).contentType === "text/html",
  );
});

test("AliExpress malformed JSON is rejected without exposing response contents", async () => {
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("fixture-code", oauthConfig, async () => new Response("private-token-material", {
      headers: { "content-type": "application/json" },
    })),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_RESPONSE_INVALID_JSON")
      && error instanceof Error
      && !error.message.includes("private-token-material"),
  );
});

test("AliExpress successful responses with a non-JSON content type are rejected", async () => {
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("fixture-code", oauthConfig, async () => new Response("not-json", {
      headers: { "content-type": "text/plain" },
    })),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_RESPONSE_INVALID_CONTENT_TYPE"),
  );
});

test("AliExpress expired and replayed authorization codes use the provider error", async () => {
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("expired-code", oauthConfig, async () => jsonResponse({ code: "InvalidCode" }, 400)),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_INVALIDCODE"),
  );
});

test("AliExpress IncompleteSignature preserves a sanitized provider message", async () => {
  await assert.rejects(
    exchangeAliExpressCodeWithConfig("private-auth-code", oauthConfig, async () => jsonResponse({
      code: "IncompleteSignature",
      message: "Bad signature; access_token=private-token",
      request_id: "fixture-request",
    })),
    (error: unknown) => hasIntegrationCode(error, "ALIEXPRESS_TOKEN_INCOMPLETESIGNATURE")
      && error instanceof Error
      && "details" in error
      && (error.details as { providerCode?: string; providerMessage?: string }).providerCode === "IncompleteSignature"
      && (error.details as { providerMessage?: string }).providerMessage === "Bad signature; access_token=[redacted]",
  );
});

test("AliExpress refresh uses the Open Platform refresh endpoint and preserves rotated credentials", async () => {
  assert.equal(
    aliExpressRefreshEndpoint(oauthConfig.tokenUrl),
    "https://api-sg.aliexpress.com/rest/auth/token/refresh",
  );
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const credentials = await refreshAliExpressTokenWithConfig({
    accessToken: "old-access",
    refreshToken: "old-refresh",
    accessTokenExpiresAt: new Date(0).toISOString(),
    refreshTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  }, oauthConfig, async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return jsonResponse({
      code: "0",
      access_token: "new-access",
      refresh_token: "rotated-refresh",
      expires_in: 3600,
      refresh_expires_in: 86400,
    });
  });
  const tokenUrl = new URL(requestUrl);
  assert.equal(tokenUrl.origin + tokenUrl.pathname, "https://api-sg.aliexpress.com/rest/auth/token/refresh");
  const query = Object.fromEntries(tokenUrl.searchParams);
  const signature = query.sign;
  delete query.sign;
  const form = new URLSearchParams(String(requestInit?.body));
  assert.deepEqual(Object.fromEntries(form), { refresh_token: "old-refresh" });
  assert.deepEqual(Object.keys(query).sort(), ["app_key", "sign_method", "timestamp"]);
  assert.equal(signature, signAliExpressSystemParams("/auth/token/refresh", {
    ...query,
    refresh_token: "old-refresh",
  }, oauthConfig.appSecret));
  assert.equal(credentials.accessToken, "new-access");
  assert.equal(credentials.refreshToken, "rotated-refresh");
});

test("AliExpress callback state is bound to its cookie and an unconsumed, unexpired database record", () => {
  const state = "state-value";
  const nonce = "nonce-value";
  const now = Date.now();
  const pending = {
    nonce_hash: hashOAuthValue(nonce),
    expires_at: new Date(now + 60_000).toISOString(),
    consumed_at: null,
  };
  assert.equal(isAliExpressOAuthStateValid({ state, cookieState: state, cookieNonce: nonce, pending, now }), true);
  assert.equal(isAliExpressOAuthStateValid({ state, cookieState: "other-state", cookieNonce: nonce, pending, now }), false);
  assert.equal(isAliExpressOAuthStateValid({ state, cookieState: state, cookieNonce: nonce, pending: { ...pending, consumed_at: new Date().toISOString() }, now }), false);
  assert.equal(isAliExpressOAuthStateValid({ state, cookieState: state, cookieNonce: nonce, pending: { ...pending, expires_at: new Date(now - 1).toISOString() }, now }), false);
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

test("AliExpress product search uses the API parameter names and validates pagination", () => {
  assert.deepEqual(aliExpressProductSearchParameters(" desk lamp ", 2, 20), {
    keyWord: "desk lamp",
    local: "en_US",
    countryCode: "EG",
    currency: "EGP",
    sortBy: "orders,desc",
    pageIndex: 2,
    pageSize: 20,
  });
  assert.throws(() => aliExpressProductSearchParameters(" ", 1, 20), /ALIEXPRESS_INPUT_INVALID_KEYWORDS/);
  assert.throws(() => aliExpressProductSearchParameters("lamp", 0, 20), /ALIEXPRESS_INPUT_INVALID_PAGE/);
  for (const sortBy of ALIEXPRESS_PRODUCT_SORTS) {
    assert.equal(aliExpressProductSearchParameters("phone", 1, 20, {
      locale: "en_US",
      countryCode: "EG",
      currency: "EGP",
      sortBy,
    }).sortBy, sortBy);
  }
  assert.throws(() => aliExpressProductSearchParameters("phone", 1, 20, {
    locale: "en_US",
    countryCode: "EG",
    currency: "EGP",
    sortBy: "unsupported",
  }), /ALIEXPRESS_INPUT_INVALID_SORTBY/);
});

test("AliExpress final signed search request matches the current IOP API contract", () => {
  const params = aliExpressProductSearchParameters("phone", 1, 20, {
    locale: "en_US",
    countryCode: "EG",
    currency: "EGP",
    sortBy: "min_price,asc",
  });
  const signed = buildAliExpressSignedParams({
    appKey: "fixture-app-key",
    appSecret: "fixture-app-secret",
    methodName: "aliexpress.ds.text.search",
    accessToken: "fixture-access-token",
    timestamp: "1798848000000",
    parameters: params,
  });
  const { sign, ...unsigned } = signed;
  const url = new URL("https://api-sg.aliexpress.com/sync");
  for (const [key, value] of Object.entries(signed)) url.searchParams.set(key, value);
  assert.equal(url.searchParams.get("method"), "aliexpress.ds.text.search");
  assert.equal(url.searchParams.get("keyWord"), "phone");
  assert.equal(url.searchParams.get("local"), "en_US");
  assert.equal(url.searchParams.get("countryCode"), "EG");
  assert.equal(url.searchParams.get("currency"), "EGP");
  assert.equal(url.searchParams.get("sortBy"), "min_price,asc");
  assert.equal(url.searchParams.get("pageIndex"), "1");
  assert.equal(url.searchParams.get("pageSize"), "20");
  assert.equal(url.searchParams.get("sign_method"), "sha256");
  assert.equal(url.searchParams.get("simplify"), "true");
  assert.equal(url.searchParams.has("key_words"), false);
  assert.equal(url.searchParams.has("page_no"), false);
  assert.equal(url.searchParams.has("keywords"), false);
  assert.equal(url.searchParams.has("page"), false);
  assert.equal(sign, signAliExpressParams(unsigned, "fixture-app-secret", "hmac-sha256"));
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

test("AliExpress search response diagnostics report count and first-item shape without values", () => {
  const summary = inspectAliExpressProductResponse({ result: { products: { product: [
    { product_id: "one", product_title: "Private title", product_main_image_url: "https://example.test/one.jpg", access_token: "must-not-be-logged" },
    { product_id: "two", product_title: "Another title" },
  ] } } });
  assert.equal(summary.resultCount, 2);
  assert.deepEqual(summary.firstResultShape, {
    product_id: "string",
    product_title: "string",
    product_main_image_url: "string",
    access_token: "string",
  });
  assert.equal(summary.providerErrorCode, null);
  assert.equal(JSON.stringify(summary).includes("Private title"), false);
  assert.equal(JSON.stringify(summary).includes("must-not-be-logged"), false);
});

test("AliExpress text search response maps documented data.products fields", () => {
  const response = {
    msg: "message",
    code: "0",
    data: {
      pageIndex: "1",
      pageSize: "20",
      totalCount: "2",
      products: [
        {
          itemId: "100500123",
          title: "Phone case",
          itemMainPic: "https://ae-pic.example/case.jpg",
          itemUrl: "https://www.aliexpress.com/item/100500123.html",
          targetSalePrice: "12.45",
          salePriceCurrency: "EGP",
          accessToken: "do-not-retain",
        },
        { itemId: "100500456", title: "Phone stand" },
      ],
    },
  };
  const products = normalizeAliExpressProducts(response);
  assert.equal(products.length, 2);
  assert.equal(products[0].id, "100500123");
  assert.equal(products[0].name, "Phone case");
  assert.equal(products[0].price, "12.45");
  assert.equal(products[0].currency, "EGP");
  assert.deepEqual(products[0].images, ["https://ae-pic.example/case.jpg"]);
  assert.equal(products[0].url, "https://www.aliexpress.com/item/100500123.html");
  assert.equal("accessToken" in products[0].raw, false);
  assert.equal(inspectAliExpressProductResponse(response).resultCount, 2);
});

test("AliExpress HTTP 200 provider errors are distinguished from empty product results", () => {
  const summary = inspectAliExpressProductResponse({
    error_response: { code: "InvalidSession", msg: "private diagnostic value" },
  });
  assert.equal(summary.resultCount, 0);
  assert.equal(summary.firstResultShape, null);
  assert.equal(summary.providerErrorCode, "InvalidSession");
  assert.equal(JSON.stringify(summary).includes("private diagnostic value"), false);
});

test("AliExpress search diagnostics expose safe error codes, never arbitrary error text", () => {
  assert.equal(safeAliExpressErrorCode(new AliExpressIntegrationError("ALIEXPRESS_API_HTTP_503")), "ALIEXPRESS_API_HTTP_503");
  assert.equal(safeAliExpressErrorCode(new Error("network failed with token=private-value")), "ALIEXPRESS_SEARCH_FAILED");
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

test("AliExpress official product detail maps nested price, stock, SKU and image fields", () => {
  const product = normalizeAliExpressProduct({
    code: "0",
    result: {
      ae_item_sku_info_dtos: [
        { sku_id: "sku-a", sku_attr: "Blue", sku_price: "3.94", channel_discount_price: "2.99", currency_code: "EGP", sku_available_stock: "57" },
        { sku_id: "sku-b", sku_attr: "Red", sku_price: "4.20", channel_discount_price: "3.50", currency_code: "EGP", sku_available_stock: "0" },
      ],
      ae_multimedia_info_dto: { image_urls: "https://ae-pic.example/a.jpg;https://ae-pic.example/b.jpg" },
      ae_item_base_info_dto: {
        product_id: "12345",
        subject: "Example glasses",
        detail: "<p>Official product detail</p>",
        currency_code: "EGP",
        category_id: "33902",
      },
      logistics_info_dto: { ship_to_country: "EG" },
    },
  }, "12345");
  assert.equal(product?.name, "Example glasses");
  assert.equal(product?.description, "<p>Official product detail</p>");
  assert.equal(product?.price, "2.99");
  assert.equal(product?.currency, "EGP");
  assert.equal(product?.stock, 57);
  assert.deepEqual(product?.images, ["https://ae-pic.example/a.jpg", "https://ae-pic.example/b.jpg"]);
  assert.equal(product?.variants[0].stock, 57);
  assert.equal(product?.variants[0].price, "2.99");
  assert.equal(product?.variants[1].stock, 0);
});

test("AliExpress freight API parameters and delivery options preserve official cost and currency", () => {
  assert.deepEqual(aliExpressProductDetailParameters("12345", {
    shipToCountry: "eg", currency: "egp", language: "en",
  }), {
    ship_to_country: "EG",
    product_id: "12345",
    target_currency: "EGP",
    target_language: "en",
  });
  const query = JSON.parse(aliExpressFreightQueryParameters("12345", "sku-a", {
    shipToCountry: "EG", currency: "EGP", locale: "en_US",
  }).queryDeliveryReq);
  assert.deepEqual(query, {
    quantity: "1",
    shipToCountry: "EG",
    productId: "12345",
    selectedSkuId: "sku-a",
    language: "en_US",
    currency: "EGP",
    locale: "en_US",
  });
  const signedFreightRequest = buildAliExpressSignedParams({
    appKey: "fixture-app-key",
    appSecret: "fixture-app-secret",
    methodName: "aliexpress.ds.freight.query",
    accessToken: "fixture-access-token",
    timestamp: "1798848000000",
    parameters: aliExpressFreightQueryParameters("12345", "sku-a", {
      shipToCountry: "EG", currency: "EGP", locale: "en_US",
    }),
  });
  const { sign, ...unsigned } = signedFreightRequest;
  assert.equal(JSON.parse(signedFreightRequest.queryDeliveryReq).selectedSkuId, "sku-a");
  assert.equal(sign, signAliExpressParams(unsigned, "fixture-app-secret", "hmac-sha256"));
  const options = normalizeAliExpressShippingOptions({
    code: "0",
    result: {
      delivery_options: [
        { code: "STANDARD", company: "Standard", shipping_fee_currency: "EGP", shipping_fee_cent: "25.50", available_stock: "57", estimated_delivery_time: "20" },
        { code: "FREE", company: "Free delivery", shipping_fee_currency: "EGP", shipping_fee_cent: "0", free_shipping: "true", available_stock: "57" },
      ],
    },
  });
  assert.equal(options[0].code, "FREE");
  assert.equal(options[1].shippingCost, "25.50");
  assert.equal(options[1].currency, "EGP");
  assert.equal(options[1].availableStock, 57);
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
