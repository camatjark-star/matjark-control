import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";

export type AliExpressStoredCredentials = {
  appKey: string;
  appSecret: string;
  callbackUrl: string;
};

function decodeDatabaseCiphertext(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value !== "string") throw new Error("ALIEXPRESS_CREDENTIAL_CIPHERTEXT_INVALID");
  if (value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  return Buffer.from(value, "base64");
}

export async function readAliExpressStoredCredentials(): Promise<AliExpressStoredCredentials | null> {
  const admin = createAdminClient();
  if (!admin) throw new Error("ALIEXPRESS_CREDENTIAL_SERVICE_UNAVAILABLE");
  const { data, error } = await admin.from("global_provider_credentials").select("ciphertext").eq("provider_id", "aliexpress").maybeSingle();
  if (error) throw new Error("ALIEXPRESS_CREDENTIAL_READ_FAILED");
  if (!data?.ciphertext) throw new Error("ALIEXPRESS_CREDENTIAL_NOT_SAVED");
  let raw: string | null;
  try { raw = decryptProviderSecret(decodeDatabaseCiphertext(data.ciphertext)); }
  catch { throw new Error("ALIEXPRESS_CREDENTIAL_DECRYPT_FAILED"); }
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID");
  const candidate = parsed as Record<string, unknown>;
  if (typeof candidate.appKey !== "string" || typeof candidate.appSecret !== "string" || typeof candidate.callbackUrl !== "string") {
    throw new Error("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID");
  }
  if (!candidate.appKey.trim() || !candidate.appSecret.trim()) throw new Error("ALIEXPRESS_CREDENTIAL_PAYLOAD_INVALID");
  return {
    appKey: candidate.appKey.trim(),
    appSecret: candidate.appSecret.trim(),
    callbackUrl: candidate.callbackUrl.trim(),
  };
}
