import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AliExpressCredentials, AliExpressTokenResponse } from "./types";
import { AliExpressIntegrationError } from "./errors";

export const DEFAULT_ALIEXPRESS_TOKEN_URL = "https://api-sg.aliexpress.com/oauth/access_token";

export function hashOAuthValue(value: string) { return createHash("sha256").update(value).digest("hex"); }
export function newOAuthState() { return randomBytes(32).toString("base64url"); }
export function aliExpressOAuthCookieOptions(requestUrl: string) {
  let secure = false;
  try { secure = new URL(requestUrl).protocol === "https:"; } catch { secure = true; }
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/api/integrations/aliexpress/callback",
    maxAge: 600,
  };
}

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
  const tokenUrl = process.env.ALIEXPRESS_OAUTH_TOKEN_URL?.trim() || DEFAULT_ALIEXPRESS_TOKEN_URL;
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
    need_refresh_token: "true",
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
  const responseRequestId = response.headers.get("x-request-id") || response.headers.get("x-requestid") || response.headers.get("x-trace-id") || null;
  const candidateRequestId = typeof candidate.request_id === "string" ? candidate.request_id
    : typeof candidate.requestId === "string" ? candidate.requestId
    : typeof candidate.trace_id === "string" ? candidate.trace_id
    : null;
  const requestId = responseRequestId || candidateRequestId;
  const traceId = response.headers.get("x-trace-id") || (typeof candidate.trace_id === "string" ? candidate.trace_id : null);
  const embeddedErrorCode = typeof data.error_code === "string" || typeof data.error_code === "number"
    ? String(data.error_code)
    : typeof (data as Record<string, unknown>).code === "string" || typeof (data as Record<string, unknown>).code === "number"
      ? String((data as Record<string, unknown>).code)
      : null;
  const embeddedErrorMessage = typeof data.error_msg === "string"
    ? data.error_msg
    : typeof data.error_description === "string"
      ? data.error_description
      : typeof data.error === "string"
        ? data.error
        : null;
  if (!response.ok || embeddedErrorCode || embeddedErrorMessage) {
    const apiError = typeof data.error === "string" ? data.error
      : typeof data.error_code === "string" || typeof data.error_code === "number" ? String(data.error_code)
      : typeof candidate.error === "string" ? candidate.error
      : typeof candidate.error_code === "string" || typeof candidate.error_code === "number" ? String(candidate.error_code)
      : embeddedErrorCode;
    const safeError = apiError && /^[A-Z0-9_.:-]{1,64}$/i.test(apiError) ? apiError : `HTTP_${response.status}`;
    throw new AliExpressIntegrationError(`ALIEXPRESS_TOKEN_${safeError.toUpperCase()}`, `AliExpress token exchange failed (${response.status}).`, requestId || undefined, traceId || undefined);
  }
  const accessToken = typeof data.access_token === "string" ? data.access_token
    : typeof data.accessToken === "string" ? data.accessToken
    : typeof data.access_token_value === "string" ? data.access_token_value
    : null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token
    : typeof data.refreshToken === "string" ? data.refreshToken
    : typeof data.refresh_token_value === "string" ? data.refresh_token_value
    : null;
  if (!accessToken?.trim()) {
    const topKeys = Object.keys(candidate).slice(0, 20).sort().join(",").replace(/[^a-zA-Z0-9_,]/g, "");
    throw new AliExpressIntegrationError(
      topKeys ? `ALIEXPRESS_TOKEN_INVALID_FIELDS_${topKeys.slice(0, 48)}` : "ALIEXPRESS_TOKEN_RESPONSE_INVALID_FIELDS",
      "AliExpress token response did not contain an access token.",
      requestId || undefined,
      traceId || undefined,
    );
  }
  const now = Date.now();
  const parseExpirySeconds = (value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      if (value > 100000000000) return Math.max(0, Math.ceil((value - now) / 1000));
      if (value > 1000000000) return Math.max(0, Math.ceil((value * 1000 - now) / 1000));
      return value;
    }
    if (typeof value !== "string") return 0;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - now) / 1000)) : 0;
  };
  const expiresIn = typeof data.expires_in === "number"
    ? data.expires_in
    : parseExpirySeconds(data.expire_time ?? data.w1_valid);
  const refreshExpiresIn = typeof data.refresh_expires_in === "number"
    ? data.refresh_expires_in
    : typeof data.refresh_token_valid_time === "number"
      ? data.refresh_token_valid_time
      : parseExpirySeconds(data.refresh_expire_time ?? data.w2_valid);
  return {
    accessToken,
    refreshToken: refreshToken?.trim() || "",
    accessTokenExpiresAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshTokenExpiresAt: new Date(now + refreshExpiresIn * 1000).toISOString(),
    accountId: typeof data.account === "string" ? data.account
      : typeof data.account_id === "string" ? data.account_id
      : typeof data.user_id === "string" ? data.user_id
      : typeof data.platform_user_id === "string" ? data.platform_user_id
      : typeof data.user_nick === "string" ? data.user_nick
      : undefined,
  };
}
