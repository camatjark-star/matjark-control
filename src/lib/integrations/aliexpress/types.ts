export type AliExpressTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  refresh_token_valid_time?: number;
  expire_time?: number | string;
  refresh_expire_time?: number | string;
  w1_valid?: number | string;
  w2_valid?: number | string;
  account?: string;
  user_nick?: string;
  error?: string;
  error_description?: string;
  error_msg?: string;
  error_code?: string | number;
  [key: string]: unknown;
};

export type AliExpressCredentials = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  accountId?: string;
};
