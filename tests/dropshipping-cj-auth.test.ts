import assert from "node:assert/strict";
import test from "node:test";
import { ensureCjAccessTokenCore } from "../src/lib/integrations/suppliers/cj/auth-core";

const now = Date.parse("2026-12-27T10:00:00.000Z");
const response = {
  accessToken: "access-new",
  accessTokenExpiryDate: "2027-06-25T10:00:00.000Z",
  refreshToken: "refresh-new",
  refreshTokenExpiryDate: "2027-06-25T10:00:00.000Z",
};

test("CJ auth reuses an access token when it remains valid beyond the refresh buffer", async () => {
  let providerCalls = 0;
  const credentials = {
    apiKey: "cj-api-key-fixture",
    accessToken: "access-existing",
    accessTokenExpiryDate: "2027-01-01T00:00:00.000Z",
    refreshToken: "refresh-existing",
  };
  const result = await ensureCjAccessTokenCore(credentials, {
    obtain: async () => { providerCalls++; return response; },
    refresh: async () => { providerCalls++; return response; },
  }, now);

  assert.equal(result.token, "access-existing");
  assert.equal(result.changed, false);
  assert.equal(providerCalls, 0);
});

test("CJ auth refreshes expired access tokens and falls back to API Key without refresh token", async () => {
  const calls: string[] = [];
  const methods = {
    obtain: async (apiKey: string) => { calls.push(`obtain:${apiKey}`); return response; },
    refresh: async (refreshToken: string) => { calls.push(`refresh:${refreshToken}`); return response; },
  };
  const refreshed = await ensureCjAccessTokenCore({
    apiKey: "cj-api-key-fixture", accessToken: "expired", accessTokenExpiryDate: "2026-12-27T09:00:00.000Z", refreshToken: "refresh-existing",
  }, methods, now);
  const obtained = await ensureCjAccessTokenCore({ apiKey: "cj-api-key-fixture" }, methods, now);

  assert.equal(refreshed.token, "access-new");
  assert.equal(refreshed.changed, true);
  assert.equal(obtained.token, "access-new");
  assert.equal(obtained.changed, true);
  assert.deepEqual(calls, ["refresh:refresh-existing", "obtain:cj-api-key-fixture"]);
});
