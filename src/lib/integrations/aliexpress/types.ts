export type AliExpressTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  refresh_token_valid_time?: number;
  account?: string;
  user_nick?: string;
  error?: string;
  error_description?: string;
  [key: string]: unknown;
};

export type AliExpressCredentials = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  accountId?: string;
};
