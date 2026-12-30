import { authorizeSafkaWebhook, readBoundedJson } from "@/lib/integrations/local-suppliers/webhook-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const returnedStatuses = new Set([
  "skip", "ask_to_exchange", "returned_exchange", "ask_to_return", "returned1", "returned2",
  "no_response_to_rep", "client_evaded", "cancelled_with_rep", "refused_to_receive", "canceled_via_phone",
  "no_shipping_governorate", "received_elsewhere", "cs_new_order_registered", "cs_cancelled_shipment",
  "cs_no_response", "cancelled_whatsapp_with_rep", "other_reason",
]);

function localStatus(value: string) {
  if (value === "pending") return "accepted";
  if (value === "preparing" || value === "printing") return "preparing";
  if (value === "shipped") return "shipped";
  if (value === "available" || value === "collected") return "delivered";
  if (value === "declined1" || value === "declined2") return "cancelled";
  if (returnedStatuses.has(value)) return "returned";
  return "manual_review";
}

function matjarkStatus(supplierStatus: string, previous: string) {
  if (supplierStatus === "accepted" && previous === "pending") return "accepted";
  if (supplierStatus === "preparing" && ["pending", "accepted"].includes(previous)) return "preparing";
  if (supplierStatus === "shipped" && !["delivered", "cancelled", "refunded"].includes(previous)) return "out_for_delivery";
  if (supplierStatus === "delivered" && !["cancelled", "refunded"].includes(previous)) return "delivered";
  if (supplierStatus === "cancelled" && !["delivered", "refunded"].includes(previous)) return "cancelled";
  if (supplierStatus === "returned") return previous === "delivered" ? "refunded" : "cancelled";
  return null;
}

export async function POST(request: Request) {
  const admin = await authorizeSafkaWebhook(request);
  if (!admin) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const payload = await readBoundedJson(request, 30_000);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return Response.json({ error: "invalid_request" }, { status: 400 });
  const body = payload as Record<string, unknown>;
  const order = body.order && typeof body.order === "object" && !Array.isArray(body.order) ? body.order as Record<string, unknown> : null;
  const externalId = typeof order?._id === "string" ? order._id.trim() : "";
  const providerStatus = typeof order?.status === "string" ? order.status.trim() : "";
  if (body.event !== "order.status.updated" || !externalId || !providerStatus) return Response.json({ error: "invalid_event" }, { status: 422 });
  const { data: supplierOrder, error: readError } = await admin.from("local_dropship_orders").select("id,order_id,status").eq("provider_id", "safka").eq("external_order_id", externalId).maybeSingle();
  if (readError) return Response.json({ error: "lookup_failed" }, { status: 503 });
  if (!supplierOrder) return Response.json({ ok: true, ignored: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
  const normalized = localStatus(providerStatus);
  const updatedAt = typeof order?.updated_at === "string" ? order.updated_at : "";
  const previousStatus = typeof order?.previous_status === "string" ? order.previous_status : "";
  const reason = order?.customer_rejection_reason && typeof order.customer_rejection_reason === "object" ? (order.customer_rejection_reason as Record<string, unknown>).key : "";
  const trackingNumber = typeof order?.tracking_number === "string" ? order.tracking_number.trim().slice(0, 180) : null;
  let trackingUrl: string | null = null;
  if (typeof order?.tracking_url === "string") {
    try {
      const parsed = new URL(order.tracking_url);
      if (parsed.protocol === "https:" && !parsed.username && !parsed.password) trackingUrl = parsed.toString().slice(0, 1500);
    } catch { trackingUrl = null; }
  }
  const eventId = `safka:${externalId}:${updatedAt}:${providerStatus}:${previousStatus}:${String(reason ?? "")}`.slice(0, 500);
  const { error: eventError } = await admin.from("local_dropship_order_events").insert({
    supplier_order_id: supplierOrder.id,
    event_type: "provider_status_updated",
    previous_status: supplierOrder.status,
    next_status: normalized,
    external_event_id: eventId,
    metadata: { provider_status: providerStatus, serial_number: typeof order?.serial_number === "string" ? order.serial_number.slice(0, 120) : null, tracking_number: trackingNumber, tracking_url: trackingUrl },
  });
  if (eventError?.code === "23505") return Response.json({ ok: true, duplicate: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
  if (eventError) return Response.json({ error: "event_save_failed" }, { status: 503 });
  await admin.from("local_dropship_orders").update({ status: normalized, external_serial_number: typeof order?.serial_number === "string" ? order.serial_number.slice(0, 120) : null, tracking_number: trackingNumber, tracking_url: trackingUrl, updated_at: new Date().toISOString() }).eq("id", supplierOrder.id).eq("external_order_id", externalId);

  const { data: matjarkOrder } = await admin.from("orders").select("status").eq("id", supplierOrder.order_id).maybeSingle();
  if (matjarkOrder?.status) {
    const nextStatus = matjarkStatus(normalized, matjarkOrder.status);
    if (nextStatus) await admin.from("orders").update({ status: nextStatus, updated_at: new Date().toISOString() }).eq("id", supplierOrder.order_id).eq("status", matjarkOrder.status);
  }
  return Response.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
