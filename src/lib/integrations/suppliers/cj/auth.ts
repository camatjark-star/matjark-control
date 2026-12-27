import "server-only";
import { cjRequest } from "./client";
import { ensureCjAccessTokenCore, type CjAuthCredentials, type CjTokenResponse } from "./auth-core";

export type CjStoredCredentials = CjAuthCredentials;

async function getToken(credentials: CjStoredCredentials): Promise<CjStoredCredentials> {
  const data = await cjRequest<CjTokenResponse>("/authentication/getAccessToken", {
    method: "POST",
    body: { apiKey: credentials.apiKey },
  });
  if (!data?.accessToken || !data.refreshToken || !data.accessTokenExpiryDate) throw new Error("CJ_TOKEN_RESPONSE_INVALID");
  return { ...credentials, ...data };
}

async function refreshToken(credentials: CjStoredCredentials): Promise<CjStoredCredentials> {
  if (!credentials.refreshToken) return getToken(credentials);
  const data = await cjRequest<CjTokenResponse>("/authentication/refreshAccessToken", {
    method: "POST",
    body: { refreshToken: credentials.refreshToken },
  });
  if (!data?.accessToken || !data.refreshToken || !data.accessTokenExpiryDate) throw new Error("CJ_TOKEN_RESPONSE_INVALID");
  return { ...credentials, ...data };
}

const inFlightRefresh = new Map<string, Promise<Awaited<ReturnType<typeof ensureCjAccessTokenCore>>>>();

export async function ensureCjAccessToken(credentials: CjStoredCredentials) {
  const existing = inFlightRefresh.get(credentials.apiKey);
  if (existing) return existing;
  const operation = ensureCjAccessTokenCore(credentials, {
    obtain: apiKey => getToken({ apiKey }),
    refresh: refreshTokenValue => refreshToken({ ...credentials, refreshToken: refreshTokenValue }),
  }).finally(() => inFlightRefresh.delete(credentials.apiKey));
  inFlightRefresh.set(credentials.apiKey, operation);
  return operation;
}
