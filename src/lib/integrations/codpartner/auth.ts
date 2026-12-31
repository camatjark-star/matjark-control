import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import {
  CodPartnerApiError,
  CodPartnerClient,
  requestPasswordGrant,
  withUnauthorizedRetry,
} from "./client";

function getCredentials() {
  const clientId = process.env.CODPARTNER_CLIENT_ID?.trim();
  const clientSecret = process.env.CODPARTNER_CLIENT_SECRET?.trim();
  const username = process.env.CODPARTNER_USERNAME?.trim();
  const password = process.env.CODPARTNER_PASSWORD;
  if (!clientId || !clientSecret || !username || !password) {
    throw new CodPartnerApiError("CODPARTNER_CREDENTIALS_MISSING");
  }
  return { clientId, clientSecret, username, password };
}

function decodeCiphertext(value: string) {
  return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64");
}

export async function acquireCodPartnerToken() {
  return requestPasswordGrant(getCredentials());
}

export async function storeCodPartnerToken(
  token: { access_token: string; refresh_token?: string; expires_in: number },
  actorId: string | null,
) {
  const admin = createAdminClient();
  if (!admin) throw new CodPartnerApiError("CODPARTNER_STORAGE_UNAVAILABLE");
  const ciphertext = encryptProviderSecret(token.access_token);
  if (!ciphertext) throw new CodPartnerApiError("CODPARTNER_TOKEN_ENCRYPTION_FAILED");
  const refreshCiphertext = token.refresh_token ? encryptProviderSecret(token.refresh_token) : null;
  const now = new Date();
  const { error } = await admin.from("codpartner_connections").upsert({
    id: 1,
    status: "connected",
    access_token_ciphertext: Buffer.from(ciphertext).toString("base64"),
    refresh_token_ciphertext: refreshCiphertext ? Buffer.from(refreshCiphertext).toString("base64") : null,
    access_token_expires_at: new Date(now.getTime() + token.expires_in * 1000).toISOString(),
    last_error_code: null,
    updated_by: actorId,
    updated_at: now.toISOString(),
  }, { onConflict: "id" });
  if (error) throw new CodPartnerApiError("CODPARTNER_STORAGE_WRITE_FAILED");
}

export async function getCodPartnerClient(options: { forceLogin?: boolean } = {}) {
  const admin = createAdminClient();
  if (!admin) throw new CodPartnerApiError("CODPARTNER_STORAGE_UNAVAILABLE");
  const { data: connection, error } = await admin.from("codpartner_connections")
    .select("status,access_token_ciphertext,access_token_expires_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new CodPartnerApiError("CODPARTNER_STORAGE_READ_FAILED");
  if (connection?.status !== "connected") throw new CodPartnerApiError("CODPARTNER_NOT_CONNECTED");

  let token: string | null = null;
  if (!options.forceLogin && connection?.access_token_ciphertext
      && connection.access_token_expires_at
      && new Date(connection.access_token_expires_at).getTime() > Date.now() + 30_000) {
    try {
      token = decryptProviderSecret(decodeCiphertext(connection.access_token_ciphertext));
    } catch {
      throw new CodPartnerApiError("CODPARTNER_TOKEN_DECRYPT_FAILED");
    }
  }

  if (!token) {
    const fresh = await acquireCodPartnerToken();
    await storeCodPartnerToken(fresh, null);
    token = fresh.access_token;
  }
  if (!token) throw new CodPartnerApiError("CODPARTNER_TOKEN_MISSING");
  return new CodPartnerClient(token);
}

export async function withCodPartnerAuthRetry<T>(
  operation: (client: CodPartnerClient) => Promise<T>,
) {
  return withUnauthorizedRetry(
    operation,
    () => getCodPartnerClient(),
    () => getCodPartnerClient({ forceLogin: true }),
  );
}

export function codPartnerCredentialsConfigured() {
  return Boolean(
    process.env.CODPARTNER_CLIENT_ID?.trim()
      && process.env.CODPARTNER_CLIENT_SECRET?.trim()
      && process.env.CODPARTNER_USERNAME?.trim()
      && process.env.CODPARTNER_PASSWORD,
  );
}

export function isCodPartnerTokenExpired(expiresAt: string | null | undefined) {
  return Boolean(expiresAt && new Date(expiresAt).getTime() <= Date.now());
}
