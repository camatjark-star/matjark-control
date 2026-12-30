import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";

export async function readSafkaApiKey() {
  const admin = createAdminClient();
  if (!admin) throw new Error("LOCAL_SUPPLIER_SERVICE_UNAVAILABLE");
  const { data, error } = await admin.from("local_dropship_credentials")
    .select("api_key_ciphertext").eq("provider_id", "safka").maybeSingle();
  if (error || !data?.api_key_ciphertext) throw new Error("SAFKA_CREDENTIALS_MISSING");
  try {
    const secret = decryptProviderSecret(Buffer.from(data.api_key_ciphertext, "base64"));
    if (!secret) throw new Error("SAFKA_CREDENTIALS_MISSING");
    return secret;
  } catch {
    throw new Error("SAFKA_CREDENTIALS_UNREADABLE");
  }
}
