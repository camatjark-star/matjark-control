import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const safeSlug = slug.trim().slice(0, 200);
  if (!safeSlug) return NextResponse.json({ error: "invalid_slug" }, { status: 400 });

  const db = await createClient();
  const { data: product, error } = await db.from("products")
    .select("id,slug,name,description,images,price,discount_price,stock_quantity,is_available,category_id,global_store_id,global_eta_days_min,global_eta_days_max,global_return_policy,store:global_category_stores!products_global_store_id_fkey(id,store_slug,name,image_url,description,category_id,status,category:categories!global_category_stores_category_id_fkey(id,is_active)),source:global_product_sources!global_product_sources_product_id_fkey(source_status)")
    .eq("catalog_scope", "global")
    .eq("is_available", true)
    .is("admin_deleted_at", null)
    .eq("slug", safeSlug)
    .maybeSingle();

  if (error) return NextResponse.json({ error: "global_product_unavailable" }, { status: 503 });
  if (!product) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const store = Array.isArray(product.store) ? product.store[0] : product.store;
  const source = Array.isArray(product.source) ? product.source[0] : product.source;
  const category = store && (Array.isArray(store.category) ? store.category[0] : store.category);
  if (store?.status !== "active" || category?.is_active !== true || source?.source_status !== "published") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { data: variants } = await db.from("product_variants")
    .select("id,name,sku,price_delta,stock_quantity,is_available,is_default,sort_order")
    .eq("product_id", product.id)
    .eq("is_available", true)
    .gt("stock_quantity", 0)
    .order("sort_order", { ascending: true });

  return NextResponse.json({
    product: {
      id: product.id,
      slug: product.slug,
      name: product.name,
      description: product.description,
      images: product.images,
      categoryId: product.category_id,
      globalStoreId: product.global_store_id,
      globalStore: product.store,
      price: product.discount_price && product.discount_price > 0 ? product.discount_price : product.price,
      stockQuantity: product.stock_quantity,
      etaDaysMin: product.global_eta_days_min,
      etaDaysMax: product.global_eta_days_max,
      returnPolicy: product.global_return_policy,
    },
    variants: (variants ?? []).map((variant) => ({
      id: variant.id,
      name: variant.name,
      sku: variant.sku,
      priceDelta: variant.price_delta,
      stockQuantity: variant.stock_quantity,
      isDefault: variant.is_default,
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
