import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export async function authorizeSafkaWebhook(request: Request) {
  const admin = createAdminClient();
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!admin || token.length < 40 || token.length > 128) return null;
  const supplied = Buffer.from(createHash("sha256").update(token).digest("hex"), "hex");
  const { data, error } = await admin.from("local_dropship_webhook_tokens").select("token_hash").eq("provider_id", "safka").maybeSingle();
  if (error || !data?.token_hash || !/^[0-9a-f]{64}$/i.test(data.token_hash)) return null;
  const expected = Buffer.from(data.token_hash, "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? admin : null;
}

export async function readBoundedJson(request: Request, maxBytes = 100_000) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) return null;
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}
