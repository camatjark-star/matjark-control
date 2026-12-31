import "server-only";
import { randomUUID } from "node:crypto";
import { refreshAliExpressToken } from "./auth";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { createAdminClient } from "@/lib/supabase/admin";
import { AliExpressIntegrationError } from "./errors";
import type { AliExpressCredentials } from "./types";

const refreshFlights = new Map<string, Promise<AliExpressCredentials>>();
const REFRESH_LOCK_ID = "aliexpress_refresh_lock_id";
const REFRESH_LOCK_UNTIL = "aliexpress_refresh_lock_until";

function decodeCiphertext(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value !== "string") throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_CIPHERTEXT_INVALID");
  return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64");
}

function readCredentials(ciphertext: unknown): AliExpressCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decryptProviderSecret(decodeCiphertext(ciphertext)) || "null");
  } catch {
    throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_DECRYPT_FAILED");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID");
  }
  const credentials = parsed as Partial<AliExpressCredentials>;
  if (typeof credentials.accessToken !== "string" || typeof credentials.refreshToken !== "string") {
    throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID");
  }
  return credentials as AliExpressCredentials;
}

function accountMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return { ...(value as Record<string, unknown>) };
  return {};
}

function isAccessTokenCurrent(account: { expires_at: string | null }, credentials: AliExpressCredentials) {
  const expiresAt = Date.parse(account.expires_at || credentials.accessTokenExpiresAt || "");
  return Number.isFinite(expiresAt) && expiresAt > Date.now() + 60_000;
}

async function refreshStoredAliExpressAccountWithLock(accountId: string, actorId?: string, force = false): Promise<AliExpressCredentials> {
  const admin = createAdminClient();
  if (!admin) throw new AliExpressIntegrationError("ALIEXPRESS_SERVICE_UNAVAILABLE");
  const { data: initial, error: readError } = await admin.from("global_supplier_accounts")
    .select("id,ciphertext,expires_at,updated_at,metadata")
    .eq("id", accountId)
    .is("deleted_at", null)
    .maybeSingle();
  if (readError) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_READ_FAILED");
  if (!initial?.ciphertext) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_REQUIRED");

  const startingCiphertext = initial.ciphertext;
  let current = initial;
  let lockId: string | null = null;
  let lockedMetadata: Record<string, unknown> | null = null;
  let saved = false;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      const currentCredentials = readCredentials(current.ciphertext);
      if ((!force || current.ciphertext !== startingCiphertext) && isAccessTokenCurrent(current, currentCredentials)) {
        return currentCredentials;
      }
      const metadata = accountMetadata(current.metadata);
      const leaseUntil = Number(metadata[REFRESH_LOCK_UNTIL] ?? 0);
      if (typeof metadata[REFRESH_LOCK_ID] === "string" && leaseUntil > Date.now()) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const { data: latest, error } = await admin.from("global_supplier_accounts")
          .select("id,ciphertext,expires_at,updated_at,metadata")
          .eq("id", accountId)
          .is("deleted_at", null)
          .maybeSingle();
        if (error) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_READ_FAILED");
        if (!latest?.ciphertext) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_REQUIRED");
        current = latest;
        continue;
      }

      lockId = randomUUID();
      lockedMetadata = { ...metadata, [REFRESH_LOCK_ID]: lockId, [REFRESH_LOCK_UNTIL]: Date.now() + 30_000 };
      const previousUpdateTime = Date.parse(current.updated_at);
      const lockUpdatedAt = new Date(Math.max(Date.now(), previousUpdateTime + 1)).toISOString();
      const { data: claimed, error: claimError } = await admin.from("global_supplier_accounts")
        .update({ metadata: lockedMetadata, updated_at: lockUpdatedAt })
        .eq("id", accountId)
        .eq("updated_at", current.updated_at)
        .is("deleted_at", null)
        .select("id")
        .maybeSingle();
      if (claimError) throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_LOCK_FAILED");
      if (!claimed) {
        lockId = null;
        lockedMetadata = null;
        const { data: latest, error } = await admin.from("global_supplier_accounts")
          .select("id,ciphertext,expires_at,updated_at,metadata")
          .eq("id", accountId)
          .is("deleted_at", null)
          .maybeSingle();
        if (error) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_READ_FAILED");
        if (!latest?.ciphertext) throw new AliExpressIntegrationError("ALIEXPRESS_OAUTH_REQUIRED");
        current = latest;
        continue;
      }

      const refreshed = await refreshAliExpressToken(currentCredentials);
      const encrypted = encryptProviderSecret(JSON.stringify(refreshed));
      if (!encrypted) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_ENCRYPTION_FAILED");
      const nextMetadata = { ...lockedMetadata };
      delete nextMetadata[REFRESH_LOCK_ID];
      delete nextMetadata[REFRESH_LOCK_UNTIL];
      const saveUpdatedAt = new Date(Math.max(Date.now(), Date.parse(lockUpdatedAt) + 1)).toISOString();
      const { data: savedAccount, error: saveError } = await admin.from("global_supplier_accounts")
        .update({
          ciphertext: `\\x${encrypted.toString("hex")}`,
          status: "connected",
          expires_at: refreshed.accessTokenExpiresAt,
          refresh_expires_at: refreshed.refreshTokenExpiresAt,
          metadata: nextMetadata,
          ...(actorId ? { updated_by: actorId } : {}),
          updated_at: saveUpdatedAt,
        })
        .eq("id", accountId)
        .eq(`metadata->>${REFRESH_LOCK_ID}`, lockId)
        .is("deleted_at", null)
        .select("id")
        .maybeSingle();
      if (saveError) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIAL_SAVE_FAILED");
      if (!savedAccount) throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_LOCK_LOST");
      saved = true;
      return refreshed;
    }
    throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_IN_PROGRESS");
  } finally {
    if (lockId && lockedMetadata && !saved) {
      const releasedMetadata = { ...lockedMetadata };
      delete releasedMetadata[REFRESH_LOCK_ID];
      delete releasedMetadata[REFRESH_LOCK_UNTIL];
      const { error } = await admin.from("global_supplier_accounts")
        .update({ metadata: releasedMetadata, updated_at: new Date().toISOString() })
        .eq("id", accountId)
        .eq(`metadata->>${REFRESH_LOCK_ID}`, lockId)
        .is("deleted_at", null);
      if (error) throw new AliExpressIntegrationError("ALIEXPRESS_REFRESH_LOCK_RELEASE_FAILED");
    }
  }
}

export function refreshStoredAliExpressAccount(accountId: string, actorId?: string, force = false) {
  const active = refreshFlights.get(accountId);
  if (active) return active;
  const refresh = refreshStoredAliExpressAccountWithLock(accountId, actorId, force);
  refreshFlights.set(accountId, refresh);
  void refresh.then(() => {
    if (refreshFlights.get(accountId) === refresh) refreshFlights.delete(accountId);
  }, () => {
    if (refreshFlights.get(accountId) === refresh) refreshFlights.delete(accountId);
  });
  return refresh;
}
