import "server-only";
import { aliexpressConfig, requireAliExpressCredentials } from "./auth";
import { AliExpressIntegrationError } from "./errors";
import type { AliExpressCredentials, AliExpressTokenResponse } from "./types";

export async function refreshAliExpressToken(credentials: AliExpressCredentials): Promise<AliExpressCredentials> {
  await requireAliExpressCredentials();
  const config = await aliexpressConfig();
  if (!config.tokenUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_TOKEN_URL_MISSING");
  const url = new URL(config.tokenUrl);
  url.searchParams.set("grant_type", "refresh_token");
  url.searchParams.set("refresh_token", credentials.refreshToken);
  url.searchParams.set("client_id", config.appKey!);
  url.searchParams.set("client_secret", config.appSecret!);
  const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
  const raw = await response.text();
  let data: AliExpressTokenResponse;
  try { data = JSON.parse(raw) as AliExpressTokenResponse; } catch { throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_RESPONSE_INVALID"); }
  if (!response.ok) throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_FAILED", `AliExpress refresh failed (${response.status}).`);
  if (typeof data.access_token !== "string" || !data.access_token.trim()) throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_RESPONSE_INVALID_FIELDS", "AliExpress refresh response did not contain access_token.");
  const now = Date.now();
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" && data.refresh_token.trim() ? data.refresh_token : credentials.refreshToken,
    accessTokenExpiresAt: new Date(now + (typeof data.expires_in === "number" ? data.expires_in : 0) * 1000).toISOString(),
    refreshTokenExpiresAt: typeof data.refresh_expires_in === "number" ? new Date(now + data.refresh_expires_in * 1000).toISOString() : credentials.refreshTokenExpiresAt,
    accountId: credentials.accountId,
  };
}
