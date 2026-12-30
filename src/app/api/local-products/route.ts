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
    return NextResponse.json({ error: "invalid_local_store_filter" }, { status: 400 });
  }
  const rawPage = Number(searchParams.get("page") ?? "1");
  const rawLimit = Number(searchParams.get("limit") ?? "20");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20;
  const db = await createClient();

  let localStoreId = "";
  if (categoryId || storeSlug) {
    const { data: store, error: storeError } = await db.from("local_category_stores")
      .select("id")
      .eq("status", "active")
      .eq(categoryId ? "category_id" : "store_slug", categoryId || storeSlug)
      .maybeSingle();
    if (storeError) return NextResponse.json({ error: "local_stores_unavailable" }, { status: 503 });
    if (!store) return NextResponse.json({ page, limit, total: 0, products: [] });
    localStoreId = store.id;
  }

  let query = db.from("products")
    .select("id,slug,name,description,images,price,discount_price,stock_quantity,is_available,category_id,local_store_id,created_at,store:local_category_stores!products_local_store_fk(id,store_slug,name,image_url,description,category_id,status)", { count: "exact" })
    .eq("catalog_scope", "local")
    .eq("is_available", true)
    .gt("stock_quantity", 0)
    .is("admin_deleted_at", null)
    .is("vendor_id", null)
    .order("created_at", { ascending: false })
    .range((page - 1) * limit, page * limit - 1);

  if (q) query = query.ilike("name->>ar", `%${q}%`);
  if (localStoreId) query = query.eq("local_store_id", localStoreId);

  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: "local_products_unavailable" }, { status: 503 });
  const visible = (data ?? []).filter((product) => {
    const store = Array.isArray(product.store) ? product.store[0] : product.store;
    return store?.status === "active";
  });

  return NextResponse.json({
    page,
    limit,
    total: count ?? visible.length,
    products: visible.map((product) => ({
      id: product.id,
      slug: product.slug,
      name: product.name,
      description: product.description,
      images: product.images,
      categoryId: product.category_id,
      localStoreId: product.local_store_id,
      localStore: product.store,
      price: product.discount_price && product.discount_price > 0 ? product.discount_price : product.price,
      stockQuantity: product.stock_quantity,
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
