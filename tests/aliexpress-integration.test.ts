import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ALIEXPRESS_TOKEN_URL, hashOAuthValue, newOAuthState, safeEqualHex } from "../src/lib/integrations/aliexpress/auth";
import { signAliExpressParams } from "../src/lib/integrations/aliexpress/signature";
import { positiveInteger, requiredString } from "../src/lib/integrations/aliexpress/schemas";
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
