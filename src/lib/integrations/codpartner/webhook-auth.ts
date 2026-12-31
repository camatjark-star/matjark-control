import { timingSafeEqual } from "node:crypto";

export function isValidCodPartnerWebhookAuthorization(
  header: string | null,
  expectedToken = process.env.CODPARTNER_WEBHOOK_TOKEN?.trim(),
) {
  if (!expectedToken || !header?.startsWith("Bearer ")) return false;
  const received = Buffer.from(header.slice(7));
  const configured = Buffer.from(expectedToken);
  return received.length === configured.length && timingSafeEqual(received, configured);
}
