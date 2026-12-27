import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const q = searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const categoryId = searchParams.get("category_id")?.trim() ?? "";
  const storeSlug = searchParams.get("store_slug")?.trim().slice(0, 120) ?? "";
  if (categoryId && !/^[0-9a-f-]{36}$/i.test(categoryId)) {
    return NextResponse.json({ error: "invalid_category_id" }, { status: 400 });
  }
  if ((categoryId && storeSlug) || (storeSlug && !/^[a-z0-9-]+$/i.test(storeSlug))) {
    return NextResponse.json({ error: "invalid_global_store_filter" }, { status: 400 });
  }
  const rawPage = Number(searchParams.get("page") ?? "1");
  const rawLimit = Number(searchParams.get("limit") ?? "20");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20;
  const offset = (page - 1) * limit;

  const db = await createClient();
  let globalStoreId = "";
  if (categoryId || storeSlug) {
    const { data: store, error: storeError } = await db.from("global_category_stores")
      .select("id")
      .eq("status", "active")
      .eq(categoryId ? "category_id" : "store_slug", categoryId || storeSlug)
      .maybeSingle();
    if (storeError) return NextResponse.json({ error: "global_stores_unavailable" }, { status: 503 });
    if (!store) return NextResponse.json({ page, limit, total: 0, products: [] });
    globalStoreId = store.id;
  }
  let query = db.from("products")
    .select("id,slug,name,description,images,price,discount_price,stock_quantity,is_available,category_id,global_store_id,global_eta_days_min,global_eta_days_max,global_return_policy,created_at,store:global_category_stores!products_global_store_id_fkey(id,store_slug,name,image_url,description,category_id,status,category:categories!global_category_stores_category_id_fkey(id,is_active)),source:global_product_sources!global_product_sources_product_id_fkey(source_status)", { count: "exact" })
    .eq("catalog_scope", "global")
    .eq("is_available", true)
    .is("admin_deleted_at", null)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (q) query = query.ilike("name->>ar", `%${q}%`);
  if (globalStoreId) query = query.eq("global_store_id", globalStoreId);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "global_products_unavailable" }, { status: 503 });

  const visibleProducts = (data ?? []).filter((product) => {
    const store = Array.isArray(product.store) ? product.store[0] : product.store;
    const source = Array.isArray(product.source) ? product.source[0] : product.source;
    const category = store && (Array.isArray(store.category) ? store.category[0] : store.category);
    return store?.status === "active"
      && category?.is_active === true
      && source?.source_status === "published";
  });

  return NextResponse.json({
    page,
    limit,
    total: visibleProducts.length,
    products: visibleProducts.map((product) => ({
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
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
