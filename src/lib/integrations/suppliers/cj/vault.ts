import "server-only";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CjStoredCredentials } from "./auth";

function decodeDatabaseCiphertext(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value !== "string") throw new Error("CJ_CREDENTIAL_CIPHERTEXT_INVALID");
  if (value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  return Buffer.from(value, "base64");
}

export async function readCjCredentials() {
  const admin = createAdminClient();
  if (!admin) throw new Error("CJ_SERVICE_ROLE_UNAVAILABLE");
  const { data, error } = await admin.from("global_provider_credentials").select("ciphertext").eq("provider_id", "cj").maybeSingle();
  if (error) throw new Error("CJ_CREDENTIAL_READ_FAILED");
  if (!data?.ciphertext) return null;
  let raw: string | null;
  try { raw = decryptProviderSecret(decodeDatabaseCiphertext(data.ciphertext)); }
  catch { throw new Error("CJ_CREDENTIAL_DECRYPT_FAILED"); }
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("CJ_CREDENTIAL_PAYLOAD_INVALID"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("CJ_CREDENTIAL_PAYLOAD_INVALID");
  const candidate = parsed as Record<string, unknown>;
  if (typeof candidate.apiKey !== "string" || candidate.apiKey.length < 8 || candidate.apiKey.length > 200) throw new Error("CJ_API_KEY_INVALID");
  return candidate as CjStoredCredentials;
}

export async function persistCjCredentials(credentials: CjStoredCredentials) {
  const admin = createAdminClient();
  if (!admin) throw new Error("CJ_SERVICE_ROLE_UNAVAILABLE");
  const encrypted = encryptProviderSecret(JSON.stringify(credentials));
  if (!encrypted) throw new Error("CJ_CREDENTIAL_ENCRYPTION_FAILED");
  const { error } = await admin.from("global_provider_credentials").update({
    ciphertext: `\\x${encrypted.toString("hex")}`,
    updated_at: new Date().toISOString(),
  }).eq("provider_id", "cj");
  if (error) throw new Error("CJ_CREDENTIAL_UPDATE_FAILED");
}
