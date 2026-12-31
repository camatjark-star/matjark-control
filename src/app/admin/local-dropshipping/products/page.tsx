import Image from "next/image";
import Link from "next/link";
import { requireAdminPermission } from "@/lib/auth";
import { safeLocalSupplierImageUrl } from "@/lib/integrations/local-suppliers/media";
import { isLocalSupplierProductCustomerVisible } from "@/lib/integrations/local-suppliers/publication-visibility";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const statuses = [
  ["all", "الكل"],
  ["review", "قيد المراجعة"],
  ["published", "منشور"],
  ["paused", "متوقف"],
  ["unavailable", "غير متاح"],
  ["archived", "مؤرشف"],
] as const;

type SearchParams = { q?: string; status?: string; page?: string };

function localized(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? "—");
  }
  return "—";
}

const statusLabels: Record<string, string> = {
  review: "قيد المراجعة",
  published: "منشور للعملاء",
  paused: "متوقف",
  unavailable: "غير متاح لدى المورد",
  archived: "مؤرشف",
};

export default async function LocalDropshippingProductsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping/products");
  const admin = createAdminClient();
  const params = await searchParams;
  const queryText = (params.q ?? "").trim().slice(0, 100);
  const requestedStatus = params.status ?? "all";
  const status = statuses.some(([value]) => value === requestedStatus) ? requestedStatus : "all";
  const rawPage = Number(params.page ?? 1);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = 20;

  let query = db.from("local_dropship_products")
    .select("id,provider_id,external_product_id,name,images,supplier_cost_egp,manual_stock_quantity,provider_available,source_status,category_name,category_id,platform_product_id,updated_at", { count: "exact" })
    .order("updated_at", { ascending: false });
  if (queryText) query = query.ilike("name->>ar", `%${queryText}%`);
  if (status !== "all") query = query.eq("source_status", status);

  const { data, error, count } = await query.range((page - 1) * pageSize, page * pageSize - 1);
  const rows = data ?? [];
  const productIds = rows.flatMap((row) => row.platform_product_id ? [row.platform_product_id] : []);
  const providerIds = [...new Set(rows.map((row) => row.provider_id))];
  const [{ data: platformProducts }, { data: categoryRows, error: categoryError }, { data: platformMappings, error: mappingError }, { data: supplierProviders, error: providerError }] = await Promise.all([
    productIds.length
      ? db.from("products").select("id,slug,price,stock_quantity,vendor_id,catalog_scope,admin_deleted_at,is_available,category_id,local_store_id").in("id", productIds)
      : Promise.resolve({ data: [] }),
    db.from("categories").select("id,name").eq("is_active", true),
    rows.length && admin
      ? admin.from("local_dropship_platform_store_products").select("source_product_id,product_id,source_status").in("source_product_id", rows.map((row) => row.id))
      : Promise.resolve({ data: [], error: null }),
    providerIds.length
      ? db.from("local_dropship_providers").select("id,integration_status").in("id", providerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const storeIds = [...new Set((platformProducts ?? []).flatMap((product) => product.local_store_id ? [product.local_store_id] : []))];
  const { data: storeRows } = storeIds.length
    ? await db.from("local_category_stores").select("id,store_slug,name,status,category_id").in("id", storeIds)
    : { data: [] };
  const productById = new Map((platformProducts ?? []).map((product) => [product.id, product]));
  const storeById = new Map((storeRows ?? []).map((store) => [store.id, store]));
  const mappingBySourceId = new Map((platformMappings ?? []).map((mapping) => [mapping.source_product_id, mapping]));
  const providerById = new Map((supplierProviders ?? []).map((provider) => [provider.id, provider]));
  const activeCategoryIds = new Set((categoryRows ?? []).map((category) => category.id));
  const categoryById = new Map((categoryRows ?? []).map((category) => [category.id, localized(category.name)]));
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const href = (nextStatus: string, nextPage = 1) => {
    const search = new URLSearchParams();
    if (queryText) search.set("q", queryText);
    if (nextStatus !== "all") search.set("status", nextStatus);
    if (nextPage > 1) search.set("page", String(nextPage));
    return `/admin/local-dropshipping/products${search.size ? `?${search}` : ""}`;
  };

  return <section dir="rtl" className="grid gap-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/admin/local-dropshipping" className="text-xs font-bold text-[var(--brand-orange)]">إدارة الموردين المحليين</Link>
        <h1 className="mt-1 text-2xl font-black">المنتجات المحلية</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">راجع بيانات المورد، عدّل المنتج، وافتح تفاصيل المتجر المرتبط بتصنيفه.</p>
      </div>
      <Link href="/admin/local-dropshipping/import" className="inline-flex min-h-10 items-center rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">استيراد منتجات</Link>
    </header>

    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm">تعذر تحميل المنتجات المحلية. تحقق من تطبيق ترحيلات 0140–0142.</p> : null}
    {categoryError || mappingError || providerError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-xs">تعذر تحميل أسماء التصنيفات أو التحقق من ظهور المنتج وحالة منصة المورد.</p> : null}

    <form method="get" className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_12rem_auto]">
      <label className="grid gap-1 text-xs font-bold">اسم المنتج<input name="q" defaultValue={queryText} maxLength={100} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-3"/></label>
      <label className="grid gap-1 text-xs font-bold">الحالة<select name="status" defaultValue={status} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2">{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button className="min-h-10 self-end rounded-lg border border-[var(--line)] px-4 text-xs font-bold">تصفية</button>
    </form>

    <nav aria-label="تصفية المنتجات المحلية" className="flex gap-2 overflow-x-auto border-b border-[var(--line)] pb-2">
      {statuses.map(([value, label]) => <Link key={value} href={href(value)} aria-current={status === value ? "page" : undefined} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold ${status === value ? "bg-[var(--brand-orange)] text-white" : "bg-[var(--surface)] text-[var(--muted)]"}`}>{label}</Link>)}
    </nav>

    {rows.length ? <>
      <div className="grid gap-2">{rows.map((row) => {
        const platformProduct = row.platform_product_id ? productById.get(row.platform_product_id) : null;
        const store = platformProduct?.local_store_id ? storeById.get(platformProduct.local_store_id) : null;
        const customerPublished = isLocalSupplierProductCustomerVisible({
          source: row,
          product: platformProduct ?? null,
          store: store ?? null,
          mapping: mappingBySourceId.get(row.id) ?? null,
          providerIntegrationStatus: providerById.get(row.provider_id)?.integration_status ?? "",
          activeCategoryIds,
        });
        const visibilityCheckUnavailable = !admin || Boolean(mappingError);
        const statusLabel = row.source_status === "published"
          ? customerPublished ? "ظاهر في كتالوج المنتجات" : !row.provider_available ? "غير متاح لدى المورد" : visibilityCheckUnavailable ? "تعذر التحقق من الظهور" : "اعتماد محفوظ · غير ظاهر في المتجر"
          : statusLabels[row.source_status] ?? row.source_status;
        const imageValues = Array.isArray(row.images) ? row.images.filter((value): value is string => typeof value === "string") : [];
        const image = imageValues.map(safeLocalSupplierImageUrl).find((value): value is string => Boolean(value)) ?? null;
        return <article key={row.id} className="grid min-w-0 gap-3 rounded-xl border border-[var(--line)] bg-white p-3 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto] sm:items-center">
          <div className="relative aspect-square w-18 overflow-hidden rounded-lg bg-[var(--surface)]">{image ? <Image src={image} alt="" fill sizes="72px" unoptimized className="object-contain"/> : <span className="grid h-full place-items-center text-[10px] text-[var(--muted)]">لا صورة</span>}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-black">{localized(row.name)}</h2><span className="rounded-md bg-[var(--surface)] px-2 py-1 text-[10px] font-bold">{statusLabel}</span></div>
            <p className="mt-1 truncate text-[10px] text-[var(--muted)]">{row.provider_id} · معرف المصدر <span dir="ltr">{row.external_product_id}</span></p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]"><span>التصنيف: <b>{row.category_id ? categoryById.get(row.category_id) ?? "—" : row.category_name ?? "غير معيّن"}</b></span><span>الكمية: <b>{row.manual_stock_quantity ?? "غير معلنة"}</b></span><span>تكلفة المورد: <b>{row.supplier_cost_egp === null ? "—" : `${Number(row.supplier_cost_egp).toLocaleString("ar-EG")} ج.م`}</b></span>{platformProduct ? <span>سعر المتجر: <b>{Number(platformProduct.price).toLocaleString("ar-EG")} ج.م</b></span> : null}</div>
            <p className="mt-1 text-[10px] text-[var(--muted)]">{store ? `المتجر: ${localized(store.name)} · قسم ${platformProduct?.category_id ? categoryById.get(platformProduct.category_id) ?? "—" : "—"}` : row.source_status === "published" ? "المتجر المركزي غير مرتبط — أعد حفظ النشر." : "ينشر المنتج داخل متجر المنتجات المحلية."} · {customerPublished ? "ظاهر في /products" : "غير ظاهر في /products"}</p>
          </div>
          <Link href={`/admin/local-dropshipping/products/${row.id}`} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--line)] px-4 text-xs font-bold">تفاصيل وتعديل</Link>
        </article>;
      })}</div>
      <footer className="flex items-center justify-between gap-3 text-xs"><span>{total} منتج · الصفحة {safePage} من {totalPages}</span><div className="flex gap-2"><Link aria-disabled={safePage <= 1} href={href(status, Math.max(1, safePage - 1))} className={`rounded-lg border border-[var(--line)] px-3 py-2 font-bold ${safePage <= 1 ? "pointer-events-none opacity-40" : ""}`}>السابق</Link><Link aria-disabled={safePage >= totalPages} href={href(status, Math.min(totalPages, safePage + 1))} className={`rounded-lg border border-[var(--line)] px-3 py-2 font-bold ${safePage >= totalPages ? "pointer-events-none opacity-40" : ""}`}>التالي</Link></div></footer>
    </> : !error ? <p role="status" className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد منتجات محلية بهذه الفلاتر.</p> : null}
  </section>;
}
