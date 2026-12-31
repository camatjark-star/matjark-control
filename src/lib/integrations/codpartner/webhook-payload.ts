import { createHash } from "node:crypto";
import type { CodPartnerWebhookPayload } from "./types";

const timestampPattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export function parseCodPartnerWebhook(value: unknown): CodPartnerWebhookPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (typeof source.reference !== "string" || !source.reference.trim()
      || typeof source.order_status !== "string" || !source.order_status.trim()
      || typeof source.shipment_status !== "string" || !source.shipment_status.trim()
  ) return null;

  const fulfilledAt = parseTimestamp(source.fulfilled_at);
  const shippedAt = parseTimestamp(source.shipped_at);
  const deliveredAt = parseTimestamp(source.delivered_at);
  if (fulfilledAt === undefined || shippedAt === undefined || deliveredAt === undefined) return null;
  return {
    reference: source.reference,
    order_status: source.order_status.trim(),
    shipment_status: source.shipment_status.trim(),
    fulfilled_at: fulfilledAt,
    shipped_at: shippedAt,
    delivered_at: deliveredAt,
  };
}

export function codPartnerWebhookEventHash(payload: CodPartnerWebhookPayload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function parseTimestamp(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !timestampPattern.test(value)) return undefined;
  return value;
}
