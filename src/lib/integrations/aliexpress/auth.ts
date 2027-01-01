import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AliExpressCredentials, AliExpressTokenResponse } from "./types";
import { AliExpressIntegrationError } from "./errors";
import { signAliExpressSystemParams } from "./signature";

export const DEFAULT_ALIEXPRESS_TOKEN_URL = "https://api-sg.aliexpress.com/rest/auth/token/create";

export type AliExpressOAuthConfig = {
  appKey: string;
  appSecret: string;
  callbackUrl: string;
  authorizeUrl: string;
  tokenUrl: string;
  apiBaseUrl: string;
  credentialSource?: "database" | "environment";
  storedCredentialsMatchEnvironment?: boolean | null;
};

type TokenParameters = Record<string, string>;
type Fetcher = typeof fetch;

export function normalizeAliExpressTokenEndpoint(value?: string) {
  const endpoint = new URL(value?.trim() || DEFAULT_ALIEXPRESS_TOKEN_URL);
  if (endpoint.hostname === "api-sg.aliexpress.com") {
    const path = endpoint.pathname.replace(/\/+$/, "");
    if (["", "/auth/token/create", "/rest"].includes(path)) {
      endpoint.pathname = "/rest/auth/token/create";
    } else if (path !== "/rest/auth/token/create") {
      throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_ENDPOINT_INVALID");
    }
  }
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint.toString();
}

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
  const { readAliExpressStoredCredentials } = await import("./vault");
  const stored = await readAliExpressStoredCredentials();
  const environmentAppKey = process.env.ALIEXPRESS_APP_KEY?.trim();
  const environmentAppSecret = process.env.ALIEXPRESS_APP_SECRET?.trim();
  const appKey = stored?.appKey || environmentAppKey;
  const appSecret = stored?.appSecret || environmentAppSecret;
  const callbackUrl = stored?.callbackUrl || process.env.ALIEXPRESS_CALLBACK_URL?.trim() || "https://control.matjark.store/api/integrations/aliexpress/callback";
  const authorizeUrl = process.env.ALIEXPRESS_OAUTH_AUTHORIZE_URL?.trim() || "https://api-sg.aliexpress.com/oauth/authorize";
  const tokenUrl = normalizeAliExpressTokenEndpoint(process.env.ALIEXPRESS_OAUTH_TOKEN_URL);
  const apiBaseUrl = process.env.ALIEXPRESS_API_BASE_URL?.trim() || "https://api-sg.aliexpress.com/sync";
  return {
    appKey,
    appSecret,
    callbackUrl,
    authorizeUrl,
    tokenUrl,
    apiBaseUrl,
    credentialSource: stored ? "database" as const : "environment" as const,
    storedCredentialsMatchEnvironment: stored && environmentAppKey && environmentAppSecret
      ? stored.appKey === environmentAppKey && stored.appSecret === environmentAppSecret
      : null,
  };
}

export async function requireAliExpressCredentials(): Promise<AliExpressOAuthConfig> {
  const config = await aliexpressConfig();
  if (!config.appKey || !config.appSecret) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIALS_MISSING", "AliExpress API credentials are not configured.");
  return { ...config, appKey: config.appKey, appSecret: config.appSecret };
}

export function buildAliExpressAuthorizationUrl(config: AliExpressOAuthConfig, state: string) {
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.appKey);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function authorizeUrl(state: string) {
  const config = await requireAliExpressCredentials();
  if (!config.authorizeUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_AUTHORIZE_URL_MISSING");
  return buildAliExpressAuthorizationUrl(config, state);
}

export function safeEqualHex(left: string, right: string) {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function isAliExpressOAuthStateValid(input: {
  state: string;
  cookieState: string | undefined;
  cookieNonce: string | undefined;
  pending: { nonce_hash: string; expires_at: string; consumed_at: string | null } | null;
  now?: number;
}) {
  const { state, cookieState, cookieNonce, pending } = input;
  const now = input.now ?? Date.now();
  return Boolean(
    state
    && cookieState
    && cookieNonce
    && pending
    && !pending.consumed_at
    && new Date(pending.expires_at).getTime() >= now
    && safeEqualHex(hashOAuthValue(state), hashOAuthValue(cookieState))
    && safeEqualHex(pending.nonce_hash, hashOAuthValue(cookieNonce)),
  );
}

function isJsonContentType(contentType: string) {
  return /^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(contentType);
}

function flattenTokenResponse(value: Record<string, unknown>) {
  const flattened = { ...value };
  const visited = new Set<Record<string, unknown>>();
  const visit = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return;
    const record = candidate as Record<string, unknown>;
    if (visited.has(record)) return;
    visited.add(record);
    Object.assign(flattened, record);
    for (const child of Object.values(record)) visit(child);
  };
  visit(value);
  return flattened as AliExpressTokenResponse;
}

function expirySeconds(value: unknown, now: number) {
  if (typeof value === "number" || typeof value === "string") {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      if (numeric > 100_000_000_000) return Math.max(0, Math.ceil((numeric - now) / 1000));
      if (numeric > 1_000_000_000) return Math.max(0, Math.ceil((numeric * 1000 - now) / 1000));
      return Math.ceil(numeric);
    }
    if (typeof value === "string") {
      const timestamp = Date.parse(value);
      if (Number.isFinite(timestamp)) return Math.max(0, Math.ceil((timestamp - now) / 1000));
    }
  }
  return 0;
}

function tokenCredentials(data: AliExpressTokenResponse, now: number): AliExpressCredentials {
  const accessToken = typeof data.access_token === "string" ? data.access_token
    : typeof data.accessToken === "string" ? data.accessToken
      : typeof data.access_token_value === "string" ? data.access_token_value
        : null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token
    : typeof data.refreshToken === "string" ? data.refreshToken
      : typeof data.refresh_token_value === "string" ? data.refresh_token_value
        : null;
  if (!accessToken?.trim()) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_RESPONSE_INVALID_FIELDS", "AliExpress token response did not contain an access token.");
  }
  if (!refreshToken?.trim()) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_REFRESH_TOKEN_MISSING", "AliExpress token response did not contain a refresh token.");
  }
  const expiresIn = expirySeconds(data.expires_in, now) || expirySeconds(data.expire_time ?? data.w1_valid, now);
  const refreshExpiresIn = expirySeconds(data.refresh_expires_in, now)
    || expirySeconds(data.refresh_token_valid_time ?? data.refresh_expire_time ?? data.w2_valid, now);
  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshTokenExpiresAt: new Date(now + refreshExpiresIn * 1000).toISOString(),
    accountId: typeof data.account_id === "string" ? data.account_id
      : typeof data.account === "string" ? data.account
        : typeof data.user_id === "string" ? data.user_id
          : typeof data.platform_user_id === "string" ? data.platform_user_id
            : typeof data.user_nick === "string" ? data.user_nick
              : undefined,
  };
}

function systemSignaturePath(endpoint: string) {
  const pathname = new URL(endpoint).pathname;
  const path = pathname.replace(/^\/rest(?=\/auth\/token\/(?:create|refresh)$)/, "");
  if (path !== "/auth/token/create" && path !== "/auth/token/refresh") {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_ENDPOINT_INVALID");
  }
  return path;
}

function providerMessage(value: unknown) {
  if (typeof value !== "string") return undefined;
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/((?:app[_-]?secret|access[_-]?token|refresh[_-]?token|authorization[_-]?code|code|sign)\s*[=:]\s*)[^&\s,;]+/gi, "$1[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, 240) || undefined;
}

export async function requestAliExpressToken(
  endpoint: string,
  parameters: TokenParameters,
  config: Pick<AliExpressOAuthConfig, "appKey" | "appSecret" | "credentialSource" | "storedCredentialsMatchEnvironment">,
  fetcher: Fetcher = fetch,
): Promise<AliExpressCredentials> {
  const signaturePath = systemSignaturePath(endpoint);
  const tokenParameters = {
    app_key: config.appKey,
    timestamp: Date.now().toString(),
    sign_method: "sha256",
    ...parameters,
  };
  const signature = signAliExpressSystemParams(signaturePath, tokenParameters, config.appSecret);
  const systemParameters = {
    app_key: tokenParameters.app_key,
    timestamp: tokenParameters.timestamp,
    sign_method: tokenParameters.sign_method,
    sign: signature,
  };
  const requestUrl = new URL(endpoint);
  requestUrl.search = new URLSearchParams(systemParameters).toString();
  const form = new URLSearchParams(parameters);
  console.info("matjark_aliexpress_token_request", JSON.stringify({
    endpoint: `${requestUrl.host}${requestUrl.pathname}`,
    signaturePath,
    method: "POST",
    queryFields: Object.keys(systemParameters).sort(),
    bodyFields: Object.keys(parameters).sort(),
    appKeyPresent: Boolean(config.appKey),
    appSecretPresent: Boolean(config.appSecret),
    credentialSource: config.credentialSource,
    storedCredentialsMatchEnvironment: config.storedCredentialsMatchEnvironment,
    timestampFormat: "unix-milliseconds",
  }));

  let response: Response;
  try {
    response = await fetcher(requestUrl.toString(), {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded;charset=utf-8",
      },
      body: form.toString(),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_NETWORK_ERROR", "Could not reach the AliExpress token endpoint.");
  }

  const requestId = response.headers.get("x-request-id") || response.headers.get("x-requestid") || undefined;
  const traceId = response.headers.get("x-trace-id") || undefined;
  const raw = await response.text();
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  let root: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      root = parsed as Record<string, unknown>;
    }
  } catch {
    // Keep provider response bodies out of errors and logs.
  }
  const data = root ? flattenTokenResponse(root) : null;
  const candidateRequestId = typeof data?.request_id === "string" ? data.request_id
    : typeof data?.requestId === "string" ? data.requestId
      : typeof data?.trace_id === "string" ? data.trace_id
        : undefined;
  const candidateTraceId = typeof data?._trace_id_ === "string" ? data._trace_id_
    : typeof data?.trace_id === "string" ? data.trace_id
      : undefined;
  const finalRequestId = requestId || candidateRequestId;
  const finalTraceId = traceId || candidateTraceId;
  const apiCode = data?.error_code ?? data?.errorCode
    ?? (data?.code !== undefined && String(data.code) !== "0" ? data.code : undefined);
  const rawProviderMessage = data?.message ?? data?.error_msg ?? data?.error_description ?? data?.errorMessage;
  const safeProviderMessage = providerMessage(rawProviderMessage);
  const providerCode = typeof apiCode === "string" || typeof apiCode === "number"
    ? String(apiCode).slice(0, 64)
    : undefined;
  const details = {
    httpStatus: response.status,
    providerCode,
    providerMessage: safeProviderMessage,
    contentType: contentType.slice(0, 100),
  };
  if (response.status === 404) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_HTTP_404", "AliExpress token endpoint returned HTTP 404.", finalRequestId, finalTraceId, details);
  }
  if (!isJsonContentType(contentType)) {
    if (!response.ok) {
      throw new AliExpressIntegrationError(`ALIEXPRESS_TOKEN_HTTP_${response.status}`, `AliExpress token endpoint returned HTTP ${response.status}.`, finalRequestId, finalTraceId, details);
    }
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_RESPONSE_INVALID_CONTENT_TYPE", "AliExpress token endpoint did not return JSON.", finalRequestId, finalTraceId, details);
  }

  if (!root || !data) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_RESPONSE_INVALID_JSON", "AliExpress token endpoint returned invalid JSON.", finalRequestId, finalTraceId, details);
  }
  const apiError = data.error ?? data.error_msg ?? data.error_description ?? data.errorMessage ?? apiCode;
  if (!response.ok || apiError) {
    const safeError = typeof apiError === "string" || typeof apiError === "number"
      ? String(apiError)
      : `HTTP_${response.status}`;
    const code = /^[A-Z0-9_.:-]{1,64}$/i.test(safeError) ? safeError.toUpperCase() : `HTTP_${response.status}`;
    throw new AliExpressIntegrationError(`ALIEXPRESS_TOKEN_${code}`, `AliExpress token exchange failed (${response.status}).`, finalRequestId, finalTraceId, details);
  }
  return tokenCredentials(data, Date.now());
}

export async function exchangeAliExpressCodeWithConfig(
  code: string,
  config: AliExpressOAuthConfig,
  fetcher: Fetcher = fetch,
) {
  return requestAliExpressToken(config.tokenUrl, { code }, config, fetcher);
}

export async function exchangeAliExpressCode(code: string): Promise<AliExpressCredentials> {
  if (!code.trim()) throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_CODE_MISSING");
  const config = await requireAliExpressCredentials();
  if (!config.tokenUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_TOKEN_URL_MISSING");
  return exchangeAliExpressCodeWithConfig(code, config);
}

export function aliExpressRefreshEndpoint(tokenEndpoint: string) {
  const endpoint = new URL(tokenEndpoint);
  endpoint.pathname = "/rest/auth/token/refresh";
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint.toString();
}

export async function refreshAliExpressTokenWithConfig(
  credentials: AliExpressCredentials,
  config: Pick<AliExpressOAuthConfig, "appKey" | "appSecret" | "tokenUrl">,
  fetcher: Fetcher = fetch,
): Promise<AliExpressCredentials> {
  if (!credentials.refreshToken.trim()) {
    throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_TOKEN_MISSING");
  }
  if (!config.tokenUrl) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_TOKEN_URL_MISSING");
  const refreshed = await requestAliExpressToken(
    aliExpressRefreshEndpoint(config.tokenUrl),
    { refresh_token: credentials.refreshToken },
    config,
    fetcher,
  );
  const refreshExpiry = Date.parse(refreshed.refreshTokenExpiresAt);
  return {
    ...refreshed,
    refreshTokenExpiresAt: Number.isFinite(refreshExpiry) && refreshExpiry > Date.now()
      ? refreshed.refreshTokenExpiresAt
      : credentials.refreshTokenExpiresAt,
    accountId: refreshed.accountId || credentials.accountId,
  };
}

export async function refreshAliExpressToken(
  credentials: AliExpressCredentials,
  fetcher: Fetcher = fetch,
): Promise<AliExpressCredentials> {
  const config = await requireAliExpressCredentials();
  return refreshAliExpressTokenWithConfig(credentials, config, fetcher);
}
