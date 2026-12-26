import "server-only";
import { cjRequest } from "./client";

export type CjStoredCredentials = {
  apiKey: string;
  accessToken?: string;
  accessTokenExpiryDate?: string;
  refreshToken?: string;
  refreshTokenExpiryDate?: string;
};

type CjTokenResponse = {
  accessToken?: string;
  accessTokenExpiryDate?: string;
  refreshToken?: string;
  refreshTokenExpiryDate?: string;
};

function validDate(value: string | undefined) {
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? date : 0;
}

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

export async function ensureCjAccessToken(credentials: CjStoredCredentials) {
  if (!credentials.apiKey || credentials.apiKey.length > 200) throw new Error("CJ_API_KEY_INVALID");
  if (credentials.accessToken && validDate(credentials.accessTokenExpiryDate) > Date.now() + 5 * 60_000) {
    return { credentials, token: credentials.accessToken, changed: false };
  }
  const next = credentials.refreshToken ? await refreshToken(credentials) : await getToken(credentials);
  return { credentials: next, token: next.accessToken!, changed: true };
}
