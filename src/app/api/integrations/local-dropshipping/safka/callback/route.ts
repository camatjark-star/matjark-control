import { encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { authorizeSafkaWebhook, readBoundedJson } from "@/lib/integrations/local-suppliers/webhook-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const admin = await authorizeSafkaWebhook(request);
  if (!admin) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const payload = await readBoundedJson(request, 20_000);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return Response.json({ error: "invalid_request" }, { status: 400 });
  const record = payload as Record<string, unknown>;
  const apiKey = typeof record.api_safka_key === "string" ? record.api_safka_key.trim() : "";
  if (apiKey.length < 8 || apiKey.length > 8192) return Response.json({ error: "invalid_request" }, { status: 400 });
  let ciphertext: Buffer;
  try {
    ciphertext = encryptProviderSecret(apiKey) ?? Buffer.alloc(0);
    if (!ciphertext.length) return Response.json({ error: "vault_unavailable" }, { status: 503 });
  } catch {
    return Response.json({ error: "vault_unavailable" }, { status: 503 });
  }
  const { error } = await admin.from("local_dropship_credentials").upsert({ provider_id: "safka", api_key_ciphertext: ciphertext.toString("base64"), updated_at: new Date().toISOString() }, { onConflict: "provider_id" });
  if (error) return Response.json({ error: "save_failed" }, { status: 503 });
  await admin.from("local_dropship_providers").update({
    integration_status: "needs_configuration",
    public_status_message: "استلمنا مفتاح Safka عبر موافقة التكامل؛ شغّل اختبار الاتصال قبل المزامنة.",
    last_error_code: null,
    updated_at: new Date().toISOString(),
  }).eq("id", "safka");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
