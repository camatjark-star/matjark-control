import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";

export type ProductTranslationConfig = { key: string; endpoint: string };

function decodeCiphertext(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value !== "string") throw new Error("TRANSLATION_CREDENTIAL_INVALID");
  return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64");
}

export async function readProductTranslationConfig(): Promise<ProductTranslationConfig> {
  const envKey = process.env.DEEPL_AUTH_KEY?.trim() ?? "";
  const configuredEnvEndpoint = process.env.DEEPL_API_URL?.trim();
  const freeAccount = envKey.toLowerCase().endsWith(":fx");
  const envEndpoint = freeAccount
    && (!configuredEnvEndpoint || configuredEnvEndpoint === "https://api.deepl.com/v2/translate")
    ? "https://api-free.deepl.com/v2/translate"
    : configuredEnvEndpoint || "https://api.deepl.com/v2/translate";
  const admin = createAdminClient();
  if (!admin) return { key: envKey, endpoint: envEndpoint };
  const { data, error } = await admin.from("global_translation_settings").select("ciphertext,endpoint").eq("id", "product_localization").maybeSingle();
  if (error) {
    if (["42P01", "PGRST205", "PGRST202"].includes(error.code ?? "")) return { key: envKey, endpoint: envEndpoint };
    throw new Error("TRANSLATION_SETTINGS_READ_FAILED");
  }
  if (!data?.ciphertext) return { key: envKey, endpoint: envEndpoint };
  let raw: string | null;
  try { raw = decryptProviderSecret(decodeCiphertext(data.ciphertext)); }
  catch { throw new Error("TRANSLATION_CREDENTIAL_DECRYPT_FAILED"); }
  if (!raw?.trim()) return { key: envKey, endpoint: envEndpoint };
  return { key: raw.trim(), endpoint: data.endpoint?.trim() || envEndpoint };
}

export async function hasProductTranslationConfig() {
  try { return Boolean((await readProductTranslationConfig()).key); }
  catch { return false; }
}
