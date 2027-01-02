import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { readMsweqCredentials } from "@/lib/integrations/local-suppliers/credentials";
import { createMsweqClient, normalizeMsweqProduct, verifyMsweqSignature } from "@/lib/integrations/local-suppliers/msweq";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function statusFromMsweq(value: unknown) {
  switch (value) {
    case "under_review": return "manual_review";
    case "new": return "awaiting_dispatch";
    case "confirming":
    case "postponed": return "preparing";
    case "confirmed":
    case "preparing": return "preparing";
    case "shipped":
    case "out_for_delivery":
    case "delivery_issue": return "shipped";
    case "delivered": return "delivered";
    case "refused":
    case "returned":
    case "cancelled":
    case "invalid": return "cancelled";
    case "lost": return "failed";
    default: return null;
  }
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return new Response(null, { status: 400 });
  }
  let credentials;
  try {
    credentials = await readMsweqCredentials();
  } catch {
    return new Response(null, { status: 401 });
  }
  const raw = await request.arrayBuffer();
  const bytes = new Uint8Array(raw);
  if (bytes.byteLength > 1024 * 1024) return new Response(null, { status: 400 });
  const signature = request.headers.get("X-Msweq-Signature") || "";
  if (!verifyMsweqSignature(credentials.signingSecret, bytes, signature)) {
    return new Response(null, { status: 401 });
  }
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(Buffer.from(bytes).toString("utf8")) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  const id = typeof event.id === "string" ? event.id : "";
  const type = typeof event.type === "string" ? event.type : "";
  if (!id || !type) return new Response(null, { status: 400 });
  const admin = createAdminClient();
  if (!admin) return new Response(null, { status: 503 });
  const { data: existing } = await admin.from("local_dropship_webhook_events")
    .select("id,processed_at").eq("provider_id", "msweq").eq("id", id).maybeSingle();
  if (existing?.processed_at) return new Response(null, { status: 200 });

  const data = record(event.data) ?? {};
  try {
    if (type === "stock.changed") {
      const items = Array.isArray(data.items) ? data.items : [];
      for (const rawItem of items) {
        const item = record(rawItem);
        const sku = typeof item?.sku === "string" ? item.sku : "";
        const available = typeof item?.available === "number" ? item.available : Number(item?.available);
        if (!sku || !Number.isInteger(available) || available < 0) continue;
        const { data: sourceProducts } = await admin.from("local_dropship_products")
          .select("id,variants").eq("provider_id", "msweq").eq("source_status", "published");
        for (const source of sourceProducts ?? []) {
          const variants = Array.isArray(source.variants) ? source.variants as Array<Record<string, unknown>> : [];
          const matched = variants.some((variant) => variant._id === sku);
          if (!matched) continue;
          const nextVariants = variants.map((variant) => variant._id === sku
            ? { ...variant, stock_quantity: available, is_available: available > 0 }
            : variant);
          await admin.from("local_dropship_products").update({
            variants: nextVariants,
            manual_stock_quantity: nextVariants.reduce((sum, variant) => sum + (typeof variant.stock_quantity === "number" ? variant.stock_quantity : 0), 0),
            provider_available: nextVariants.some((variant) => variant.is_available === true),
            updated_at: new Date().toISOString(),
          }).eq("id", source.id);
        }
      }
    } else if (type === "product.updated") {
      const product = normalizeMsweqProduct(data);
      if (product) {
        const sourceStatus = data.status === "paused" ? "paused" : "review";
        await admin.from("local_dropship_products").update({
          name: product.name,
          description: product.description,
          images: product.images,
          category_name: product.category_name,
          source_price: product.source_price,
          supplier_cost_egp: product.supplier_cost_egp,
          manual_stock_quantity: product.manual_stock_quantity,
          provider_available: product.provider_available,
          variants: product.variants,
          source_status: sourceStatus,
          updated_at: new Date().toISOString(),
        }).eq("provider_id", "msweq").eq("external_product_id", product.external_product_id);
      }
    } else if (type === "catalog.resync") {
      const api = createMsweqClient(credentials);
      const stockItems = await api.getStock();
      const stockBySku = new Map(stockItems.map((item) => [item.sku, item.available]));
      const products: unknown[] = [];
      let cursor: string | null = null;
      do {
        const page = await api.listProducts(100, cursor ?? undefined);
        products.push(...page.products);
        cursor = page.nextCursor;
      } while (cursor);
      for (const rawProduct of products) {
        const product = normalizeMsweqProduct(rawProduct);
        if (!product) continue;
        const variants = product.variants.map((variant) => ({
          ...variant,
          stock_quantity: stockBySku.get(variant._id) ?? variant.stock_quantity ?? 0,
          is_available: (stockBySku.get(variant._id) ?? 0) > 0,
        }));
        await admin.from("local_dropship_products").update({
          variants,
          manual_stock_quantity: variants.reduce((sum, variant) => sum + (variant.stock_quantity ?? 0), 0),
          provider_available: variants.some((variant) => variant.is_available),
          updated_at: new Date().toISOString(),
        }).eq("provider_id", "msweq").eq("external_product_id", product.external_product_id);
      }
    } else if (type === "order.status_changed" || type === "order.updated" || type === "order.created") {
      const order = record(data.order);
      const number = typeof order?.number === "string" ? order.number : "";
      const externalId = typeof order?.external_id === "string" ? order.external_id : "";
      if (number || externalId) {
        let query = admin.from("local_dropship_orders").select("id").eq("provider_id", "msweq");
        query = number ? query.eq("external_order_id", number) : query.eq("idempotency_key", `msweq:order:${externalId}`);
        const { data: supplierOrder } = await query.maybeSingle();
        if (supplierOrder) {
          const status = statusFromMsweq(order?.status);
          await admin.from("local_dropship_orders").update({
            status: status ?? "awaiting_dispatch",
            external_order_id: number || null,
            tracking_number: typeof order?.tracking_number === "string" && order.tracking_number ? order.tracking_number : null,
            tracking_url: typeof order?.tracking_url === "string" && /^https:\/\//.test(order.tracking_url) ? order.tracking_url : null,
            response_metadata: order ?? {},
            updated_at: new Date().toISOString(),
          }).eq("id", supplierOrder.id);
        }
      }
    } else if (type === "connection.revoked") {
      await admin.from("local_dropship_providers").update({
        integration_status: "access_required",
        public_status_message: "تم إلغاء ربط Msweq؛ أعد الربط بمفتاح جديد.",
        last_error_code: "msweq_connection_revoked",
        updated_at: new Date().toISOString(),
      }).eq("id", "msweq");
    }

    await admin.from("local_dropship_webhook_events").upsert({
      id,
      provider_id: "msweq",
      event_type: type,
      payload: event,
      processed_at: new Date().toISOString(),
      processing_error: null,
      received_at: new Date().toISOString(),
    }, { onConflict: "id" });
  } catch (error) {
    await admin.from("local_dropship_webhook_events").upsert({
      id,
      provider_id: "msweq",
      event_type: type,
      payload: event,
      processed_at: null,
      processing_error: error instanceof Error ? error.message.slice(0, 80) : "msweq_webhook_processing_failed",
      received_at: new Date().toISOString(),
    }, { onConflict: "id" });
  }
  return new Response(null, { status: 200 });
}
