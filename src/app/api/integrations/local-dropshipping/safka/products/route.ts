import { normalizeSafkaProduct } from "@/lib/integrations/local-suppliers/safka";
import { matchLocalCategoryId, mergeReviewedVariantCosts, providerProductUpsertRow } from "@/lib/integrations/local-suppliers/catalog";
import { authorizeSafkaWebhook, readBoundedJson } from "@/lib/integrations/local-suppliers/webhook-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const admin = await authorizeSafkaWebhook(request);
  if (!admin) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const payload = await readBoundedJson(request, 100_000);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return Response.json({ error: "invalid_request" }, { status: 400 });
  const rawProduct = (payload as Record<string, unknown>).product ?? payload;
  const normalized = normalizeSafkaProduct(rawProduct);
  if (!normalized) return Response.json({ error: "invalid_product" }, { status: 422 });
  const { data: categories, error: categoryError } = await admin.from("categories").select("id,name,slug").eq("is_active", true);
  if (categoryError) return Response.json({ error: "category_read_failed" }, { status: 503 });
  const { data: existing, error: readError } = await admin.from("local_dropship_products")
    .select("category_id,variants,supplier_cost_egp,manual_stock_quantity,source_payload").eq("provider_id", "safka").eq("external_product_id", normalized.external_product_id).maybeSingle();
  if (readError) return Response.json({ error: "catalog_read_failed" }, { status: 503 });
  const categoryId = (typeof existing?.category_id === "string" ? existing.category_id : null)
    ?? matchLocalCategoryId(normalized.category_name, categories ?? []);
  const product = {
    ...providerProductUpsertRow(mergeReviewedVariantCosts(normalized, existing)),
    ...(categoryId ? { category_id: categoryId } : {}),
  };
  const { error } = await admin.from("local_dropship_products").upsert(product, { onConflict: "provider_id,external_product_id" });
  if (error) return Response.json({ error: "save_failed" }, { status: 503 });
  await admin.from("local_dropship_providers").update({ last_sync_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", "safka");
  return Response.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
