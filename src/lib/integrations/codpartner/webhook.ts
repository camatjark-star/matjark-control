import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { CodPartnerWebhookPayload } from "./types";
import { isValidCodPartnerWebhookAuthorization } from "./webhook-auth";

export { isValidCodPartnerWebhookAuthorization };

export async function processCodPartnerWebhook(
  payload: CodPartnerWebhookPayload,
  eventHash: string,
) {
  const admin = createAdminClient();
  if (!admin) throw new Error("CODPARTNER_STORAGE_UNAVAILABLE");
  const { data: inserted, error: insertError } = await admin.from("codpartner_webhook_events").insert({
    event_hash: eventHash,
    external_reference: payload.reference,
    order_status: payload.order_status,
    shipment_status: payload.shipment_status,
    fulfilled_at: payload.fulfilled_at,
    shipped_at: payload.shipped_at,
    delivered_at: payload.delivered_at,
    payload,
  }).select("id,processed_at").maybeSingle();

  let eventId = inserted?.id;
  if (insertError?.code === "23505") {
    const { data: existing, error } = await admin.from("codpartner_webhook_events")
      .select("id,processed_at")
      .eq("event_hash", eventHash)
      .maybeSingle();
    if (error) throw new Error("CODPARTNER_WEBHOOK_EVENT_READ_FAILED");
    if (existing?.processed_at) return "duplicate";
    eventId = existing?.id;
  } else if (insertError) {
    throw new Error("CODPARTNER_WEBHOOK_EVENT_SAVE_FAILED");
  }
  if (!eventId) throw new Error("CODPARTNER_WEBHOOK_EVENT_ID_MISSING");

  const { data: order, error: orderError } = await admin.from("codpartner_orders")
    .select("id")
    .eq("external_reference", payload.reference)
    .maybeSingle();
  if (orderError) throw new Error("CODPARTNER_WEBHOOK_ORDER_LOOKUP_FAILED");
  if (!order) {
    const { error } = await admin.from("codpartner_webhook_events").update({
      processing_error: "CODPARTNER_REFERENCE_NOT_FOUND",
    }).eq("id", eventId);
    if (error) throw new Error("CODPARTNER_WEBHOOK_EVENT_UPDATE_FAILED");
    return "unmatched";
  }

  const { error: updateError } = await admin.from("codpartner_orders").update({
    order_status: payload.order_status,
    shipment_status: payload.shipment_status,
    fulfilled_at: payload.fulfilled_at,
    shipped_at: payload.shipped_at,
    delivered_at: payload.delivered_at,
    updated_at: new Date().toISOString(),
  }).eq("id", order.id);
  if (updateError) {
    await admin.from("codpartner_webhook_events")
      .update({ processing_error: "CODPARTNER_WEBHOOK_ORDER_UPDATE_FAILED" })
      .eq("id", eventId);
    throw new Error("CODPARTNER_WEBHOOK_ORDER_UPDATE_FAILED");
  }
  const { error: eventUpdateError } = await admin.from("codpartner_webhook_events").update({
    processing_error: null,
    processed_at: new Date().toISOString(),
  }).eq("id", eventId);
  if (eventUpdateError) throw new Error("CODPARTNER_WEBHOOK_EVENT_FINALIZE_FAILED");
  return "processed";
}
