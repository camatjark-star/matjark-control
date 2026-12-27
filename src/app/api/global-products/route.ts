import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const q = searchParams.get("q")?.trim().slice(0, 100) ?? "";
  const rawPage = Number(searchParams.get("page") ?? "1");
  const rawLimit = Number(searchParams.get("limit") ?? "20");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20;
  const offset = (page - 1) * limit;

  const db = await createClient();
  let query = db.from("products")
    .select("id,slug,name,description,images,price,discount_price,stock_quantity,is_available,global_eta_days_min,global_eta_days_max,global_return_policy,created_at", { count: "exact" })
    .eq("catalog_scope", "global")
    .eq("is_available", true)
    .is("admin_deleted_at", null)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (q) query = query.ilike("name->>ar", `%${q}%`);

  const { data, count, error } = await query;
  if (error) return NextResponse.json({ error: "global_products_unavailable" }, { status: 503 });

  return NextResponse.json({
    page,
    limit,
    total: count ?? 0,
    products: (data ?? []).map((product) => ({
      id: product.id,
      slug: product.slug,
      name: product.name,
      description: product.description,
      images: product.images,
      price: product.discount_price && product.discount_price > 0 ? product.discount_price : product.price,
      stockQuantity: product.stock_quantity,
      etaDaysMin: product.global_eta_days_min,
      etaDaysMax: product.global_eta_days_max,
      returnPolicy: product.global_return_policy,
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
