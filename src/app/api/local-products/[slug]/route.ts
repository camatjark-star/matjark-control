import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const safeSlug = slug.trim().slice(0, 180);
  if (!/^[a-z0-9-]+$/i.test(safeSlug)) {
    return NextResponse.json({ error: "invalid_slug" }, { status: 400 });
  }
  const db = await createClient();
  const { data, error } = await db
    .from("products")
    .select("id,slug,name,description,images,price,discount_price,stock_quantity,is_available,category_id,local_store_id,store:local_category_stores!products_local_store_fk(id,store_slug,name,image_url,description,category_id,status)")
    .eq("catalog_scope", "local")
    .eq("slug", safeSlug)
    .eq("is_available", true)
    .gt("stock_quantity", 0)
    .is("admin_deleted_at", null)
    .is("vendor_id", null)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "local_product_unavailable" }, { status: 503 });
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const store = Array.isArray(data.store) ? data.store[0] : data.store;
  if (store?.status !== "active") return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { data: variants, error: variantsError } = await db.from("product_variants")
    .select("id,name,sku,price_delta,stock_quantity,is_available,is_default,sort_order")
    .eq("product_id", data.id)
    .eq("is_available", true)
    .gt("stock_quantity", 0)
    .order("sort_order", { ascending: true });
  if (variantsError) return NextResponse.json({ error: "local_product_variants_unavailable" }, { status: 503 });
  return NextResponse.json({
    product: {
      id: data.id,
      slug: data.slug,
      name: data.name,
      description: data.description,
      images: data.images,
      categoryId: data.category_id,
      localStoreId: data.local_store_id,
      localStore: store,
      price: data.discount_price && data.discount_price > 0 ? data.discount_price : data.price,
      stockQuantity: data.stock_quantity,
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
