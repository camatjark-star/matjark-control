import { NextResponse } from "next/server";
import { processCodPartnerWebhook } from "@/lib/integrations/codpartner/webhook";
import { isValidCodPartnerWebhookAuthorization } from "@/lib/integrations/codpartner/webhook-auth";
import { codPartnerWebhookEventHash, parseCodPartnerWebhook } from "@/lib/integrations/codpartner/webhook-payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8 * 1024;
export async function POST(request: Request) {
  if (!process.env.CODPARTNER_WEBHOOK_TOKEN?.trim()) {
    return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 });
  }
  if (!isValidCodPartnerWebhookAuthorization(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    const text = await readBody(request, MAX_BODY_BYTES);
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const payload = parseCodPartnerWebhook(raw);
  if (!payload) return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  const eventHash = codPartnerWebhookEventHash(payload);
  try {
    const result = await processCodPartnerWebhook(payload, eventHash);
    return NextResponse.json({ received: true, duplicate: result === "duplicate" });
  } catch {
    return NextResponse.json({ error: "webhook_processing_failed" }, { status: 500 });
  }
}

async function readBody(request: Request, maximumBytes: number) {
  if (!request.body) throw new Error("WEBHOOK_BODY_MISSING");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      throw new Error("WEBHOOK_BODY_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
