import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { notFound } from "next/navigation";
import { GlobalCategoryStoreStatusForm } from "@/components/admin/dropshipping-forms";
import { requireAdminPermission } from "@/lib/auth";
import { localized, safeRemoteImage } from "@/lib/marketplace";

export const dynamic = "force-dynamic";

const sourceStatusLabels: Record<string, string> = {
  draft: "مسودة", review: "قيد المراجعة", approved: "معتمد", published: "منشور",
  paused: "غير منشور", archived: "مؤرشف", rejected: "مرفوض",
};

export default async function GlobalCategoryStoreDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/stores");
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: store, error: storeError } = await db.from("global_category_stores")
    .select("id,store_slug,name,image_url,description,category_id,status,created_at")
    .eq("id", id).maybeSingle();
  if (storeError) return <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل المتجر. تحقق من Migration 0117.</p>;
  if (!store) notFound();

  const { data: category } = await db.from("categories").select("id,parent_id,name,slug").eq("id", store.category_id).maybeSingle();
  const queryText = String(search.q ?? "").trim().slice(0, 100);
  const rawPage = Number(search.page ?? 1);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = 30;
  let productQuery = db.from("products")
    .select("id,slug,name,images,price,discount_price,stock_quantity,is_available,category_id,created_at", { count: "exact" })
    .eq("catalog_scope", "global").eq("global_store_id", store.id).is("admin_deleted_at", null)
    .order("created_at", { ascending: false });
  if (queryText) productQuery = productQuery.ilike("name->>ar", `%${queryText}%`);
  const { data: products, error: productsError, count } = await productQuery.range((page - 1) * pageSize, page * pageSize - 1);
  const productIds = (products ?? []).map(product => product.id);
  const { data: sources } = productIds.length
    ? await db.from("global_product_sources")
      .select("product_id,provider_id,external_product_id,source_status,supplier_cost,supplier_currency,synced_stock,supplier:global_dropship_suppliers!global_product_sources_supplier_id_fkey(display_name)")
      .in("product_id", productIds)
    : { data: [] };
  const sourceByProductId = new Map((sources ?? []).map(source => [source.product_id, source]));
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const href = (nextPage: number) => {
    const query = new URLSearchParams();
    if (queryText) query.set("q", queryText);
    if (nextPage > 1) query.set("page", String(nextPage));
    const serialized = query.toString();
    return `/admin/dropshipping/stores/${id}${serialized ? `?${serialized}` : ""}`;
  };

  return <section dir="rtl" className="grid w-full min-w-0 gap-5 pb-2">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/admin/dropshipping/stores" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>متاجر المنتجات العالمية</Link>
        <h1 className="mt-2 text-2xl font-black">{localized(store.name as never)}</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">التصنيف الرئيسي: {category ? localized(category.name as never) : "—"} · معرّف المتجر: <span dir="ltr">{store.store_slug}</span></p>
      </div>
      <GlobalCategoryStoreStatusForm storeId={store.id} status={store.status}/>
    </header>

    <form method="get" className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_auto]">
      <label className="grid gap-1 text-xs font-bold">بحث في منتجات هذا المتجر<input name="q" defaultValue={queryText} maxLength={100} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-3"/></label>
      <button className="min-h-10 self-end rounded-lg border border-[var(--line)] px-4 text-xs font-bold">بحث</button>
    </form>

    {productsError ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل منتجات المتجر.</p> : products?.length ? <>
      <div className="grid gap-3">{products.map(product => {
        const source = sourceByProductId.get(product.id);
        const imageValues = Array.isArray(product.images) ? product.images.filter((value): value is string => typeof value === "string") : [];
        const image = imageValues.length ? safeRemoteImage(imageValues[0]) : null;
        const supplier = source ? Array.isArray(source.supplier) ? source.supplier[0] : source.supplier : null;
        return <article key={product.id} className="grid gap-3 border-b border-[var(--line)] py-3 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:items-center">
          <div className="relative aspect-square w-16 overflow-hidden rounded-lg bg-[var(--surface)]">{image ? <Image src={image} alt="" fill sizes="64px" className="object-cover"/> : null}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{localized(product.name as never)}</h2><span className="rounded-md bg-[var(--surface)] px-2 py-1 text-[10px]">{sourceStatusLabels[source?.source_status ?? ""] ?? source?.source_status ?? "مصدر غير مسجل"}</span></div>
            <p className="mt-1 text-xs text-[var(--muted)]">{supplier?.display_name ?? source?.provider_id ?? "—"} · {source?.external_product_id ?? "—"} · بيع {Number(product.discount_price && product.discount_price > 0 ? product.discount_price : product.price).toFixed(2)} EGP · مخزون {source?.synced_stock ?? product.stock_quantity}</p>
          </div>
          <Link href={`/admin/dropshipping/products/${product.id}`} className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[var(--line)] px-3 text-xs font-bold">إدارة المنتج</Link>
        </article>;
      })}</div>
      <footer className="flex items-center justify-between gap-3 text-xs"><span>{total} منتج · الصفحة {page} من {totalPages}</span><div className="flex gap-2"><Link href={href(Math.max(1, page - 1))} aria-disabled={page <= 1} className={`rounded-lg border border-[var(--line)] px-3 py-2 ${page <= 1 ? "pointer-events-none opacity-40" : ""}`}>السابق</Link><Link href={href(Math.min(totalPages, page + 1))} aria-disabled={page >= totalPages} className={`rounded-lg border border-[var(--line)] px-3 py-2 ${page >= totalPages ? "pointer-events-none opacity-40" : ""}`}>التالي</Link></div></footer>
    </> : <p role="status" className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد منتجات مرتبطة بهذا المتجر بعد.</p>}
  </section>;
}