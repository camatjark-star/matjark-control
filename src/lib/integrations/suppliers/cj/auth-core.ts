export type CjAuthCredentials = {
  apiKey: string;
  accessToken?: string;
  accessTokenExpiryDate?: string;
  refreshToken?: string;
  refreshTokenExpiryDate?: string;
};

export type CjTokenResponse = Pick<CjAuthCredentials, "accessToken" | "accessTokenExpiryDate" | "refreshToken" | "refreshTokenExpiryDate">;

function validDate(value: string | undefined) {
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? date : 0;
}

export async function ensureCjAccessTokenCore(
  credentials: CjAuthCredentials,
  methods: {
    obtain: (apiKey: string) => Promise<CjTokenResponse>;
    refresh: (refreshToken: string) => Promise<CjTokenResponse>;
  },
  now = Date.now(),
) {
  if (!credentials.apiKey || credentials.apiKey.length > 200) throw new Error("CJ_API_KEY_INVALID");
  if (credentials.accessToken && validDate(credentials.accessTokenExpiryDate) > now + 5 * 60_000) {
    return { credentials, token: credentials.accessToken, changed: false };
  }
  const refreshExpiry = validDate(credentials.refreshTokenExpiryDate);
  const refreshValid = Boolean(credentials.refreshToken && (!credentials.refreshTokenExpiryDate || refreshExpiry > now));
  const next = refreshValid
    ? await methods.refresh(credentials.refreshToken!)
    : await methods.obtain(credentials.apiKey);
  if (!next.accessToken || !next.refreshToken || !next.accessTokenExpiryDate) throw new Error("CJ_TOKEN_RESPONSE_INVALID");
  const merged = { ...credentials, ...next };
  return { credentials: merged, token: merged.accessToken!, changed: true };
}
