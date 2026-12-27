import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const rawPage = Number(searchParams.get("page") ?? "1");
  const rawLimit = Number(searchParams.get("limit") ?? "50");
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50;
  const categoryId = searchParams.get("category_id")?.trim() ?? "";
  if (categoryId && !/^[0-9a-f-]{36}$/i.test(categoryId)) {
    return NextResponse.json({ error: "invalid_category_id" }, { status: 400 });
  }

  const db = await createClient();
  let query = db.from("global_category_stores")
    .select("id,store_slug,name,image_url,description,category_id,created_at,category:categories!global_category_stores_category_id_fkey(id,name,slug,parent_id,sort_order)", { count: "exact" })
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .range((page - 1) * limit, page * limit - 1);
  if (categoryId) query = query.eq("category_id", categoryId);

  const { data, count, error } = await query;
  if (error) return NextResponse.json({ error: "global_stores_unavailable" }, { status: 503 });

  return NextResponse.json({
    page,
    limit,
    total: count ?? 0,
    stores: (data ?? []).map((store) => ({
      id: store.id,
      slug: store.store_slug,
      name: store.name,
      image: store.image_url,
      description: store.description,
      categoryId: store.category_id,
      category: store.category,
      createdAt: store.created_at,
    })),
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}