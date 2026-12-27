import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AliExpressCredentials, AliExpressTokenResponse } from "./types";
import { AliExpressIntegrationError } from "./errors";

export function hashOAuthValue(value: string) { return createHash("sha256").update(value).digest("hex"); }
export function newOAuthState() { return randomBytes(32).toString("base64url"); }

export async function aliexpressConfig() {
  let stored = null;
  try {
    const { readAliExpressStoredCredentials } = await import("./vault");
    stored = await readAliExpressStoredCredentials();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("ALIEXPRESS_CREDENTIAL")) throw error;
  }
  const appKey = stored?.appKey || process.env.ALIEXPRESS_APP_KEY?.trim();
  const appSecret = stored?.appSecret || process.env.ALIEXPRESS_APP_SECRET?.trim();
  const callbackUrl = stored?.callbackUrl || process.env.ALIEXPRESS_CALLBACK_URL?.trim() || "https://control.matjark.store/api/integrations/aliexpress/callback";
  const authorizeUrl = process.env.ALIEXPRESS_OAUTH_AUTHORIZE_URL?.trim() || "https://api-sg.aliexpress.com/oauth/authorize";
  const tokenUrl = process.env.ALIEXPRESS_OAUTH_TOKEN_URL?.trim() || "https://oauth.aliexpress.com/token";
  const apiBaseUrl = process.env.ALIEXPRESS_API_BASE_URL?.trim() || "https://api-sg.aliexpress.com/sync";
  return { appKey, appSecret, callbackUrl, authorizeUrl, tokenUrl, apiBaseUrl };
}

export async function requireAliExpressCredentials() {
  const config = await aliexpressConfig();
  if (!config.appKey || !config.appSecret) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIALS_MISSING", "AliExpress API credentials are not configured.");
  return config;
}

export async function authorizeUrl(state: string) {
  const config = await requireAliExpressCredentials();
  if (!config.authorizeUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_AUTHORIZE_URL_MISSING");
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.appKey!);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("state", state);
  return url.toString();
}

export function safeEqualHex(left: string, right: string) {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export async function exchangeAliExpressCode(code: string): Promise<AliExpressCredentials> {
  const config = await requireAliExpressCredentials();
  if (!config.tokenUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_TOKEN_URL_MISSING");
  const url = new URL(config.tokenUrl);
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: config.appKey!,
    client_secret: config.appSecret!,
    redirect_uri: config.callbackUrl,
  });
  let response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    cache: "no-store",
  });
  if (!response.ok) {
    const getUrl = new URL(config.tokenUrl);
    for (const [key, value] of form) getUrl.searchParams.set(key, value);
    response = await fetch(getUrl, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" });
  }
  const raw = await response.text();
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  let data: AliExpressTokenResponse;
  try { data = JSON.parse(raw) as AliExpressTokenResponse; } catch {
    const responseKind = contentType.includes("text/html") ? "HTML" : contentType.includes("text/") ? "TEXT" : "INVALID";
    throw new AliExpressIntegrationError(`ALIEXPRESS_TOKEN_RESPONSE_${responseKind}_${response.status}`, "AliExpress token endpoint did not return valid JSON.");
  }
  const candidate = data as Record<string, unknown>;
  const flattened: Record<string, unknown> = { ...candidate };
  const visited = new Set<Record<string, unknown>>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    if (visited.has(record)) return;
    visited.add(record);
    Object.assign(flattened, record);
    for (const child of Object.values(record)) visit(child);
  };
  visit(candidate);
  data = flattened as AliExpressTokenResponse;
  if (!response.ok) {
    const apiError = typeof data.error === "string" ? data.error
      : typeof data.error_code === "string" || typeof data.error_code === "number" ? String(data.error_code)
      : typeof candidate.error === "string" ? candidate.error
      : typeof candidate.error_code === "string" || typeof candidate.error_code === "number" ? String(candidate.error_code)
      : null;
    const safeError = apiError && /^[A-Z0-9_.:-]{1,64}$/i.test(apiError) ? apiError : `HTTP_${response.status}`;
    throw new AliExpressIntegrationError(`ALIEXPRESS_TOKEN_${safeError.toUpperCase()}`, `AliExpress token exchange failed (${response.status}).`);
  }
  const accessToken = typeof data.access_token === "string" ? data.access_token
    : typeof data.accessToken === "string" ? data.accessToken
    : typeof data.access_token_value === "string" ? data.access_token_value
    : null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token
    : typeof data.refreshToken === "string" ? data.refreshToken
    : typeof data.refresh_token_value === "string" ? data.refresh_token_value
    : null;
  if (!accessToken?.trim() || !refreshToken?.trim()) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_RESPONSE_INVALID_FIELDS", "AliExpress token response did not contain access and refresh tokens.");
  }
  const now = Date.now();
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 0;
  const refreshExpiresIn = typeof data.refresh_expires_in === "number" ? data.refresh_expires_in : (typeof data.refresh_token_valid_time === "number" ? data.refresh_token_valid_time : 0);
  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshTokenExpiresAt: new Date(now + refreshExpiresIn * 1000).toISOString(),
    accountId: typeof data.account === "string" ? data.account : undefined,
  };
}
