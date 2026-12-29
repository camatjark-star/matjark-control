import Image from "next/image";
import Link from "next/link";
import { ArrowRight, PackagePlus } from "lucide-react";
import { requireAdminPermission } from "@/lib/auth";
import { localized, safeRemoteImage } from "@/lib/marketplace";
import { GlobalProductStatusForm } from "@/components/admin/dropshipping-forms";
import { GlobalImportListsPanel, GlobalImportListProductActions } from "@/components/admin/global-import-lists-panel";

export const dynamic = "force-dynamic";

const statusLabels: Record<string, string> = {
  draft: "مسودة", review: "قيد المراجعة", approved: "معتمد", published: "منشور",
  paused: "غير منشور", archived: "مؤرشف", rejected: "مرفوض",
};
const filters = [
  ["all", "الكل"], ["review", "قيد المراجعة"], ["approved", "معتمد"],
  ["published", "منشور"], ["unpublished", "غير منشور"], ["rejected", "مرفوض"], ["unavailable", "غير متوفر"],
] as const;
type SearchParams = { q?: string; status?: string; page?: string; list?: string };

export default async function GlobalDropshippingProductsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const params = await searchParams;
  const queryText = String(params.q ?? "").trim().slice(0, 100);
  const requestedStatus = String(params.status ?? "all");
  const status = filters.some(([value]) => value === requestedStatus) ? requestedStatus : "all";
  const rawPage = Number(params.page ?? 1);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = 20;
  const { data: listRows, error: listsError } = await db.from("global_import_lists")
    .select("id,name,status,items:global_import_list_products(count)").order("created_at", { ascending: false });
  const lists = (listRows ?? []).map(row => ({
    id: row.id,
    name: row.name,
    status: row.status,
    product_count: Array.isArray(row.items) ? Number((row.items[0] as { count?: number } | undefined)?.count ?? 0) : 0,
  }));
  const selectedList = lists.find(list => list.id === String(params.list ?? "")) ?? null;
  let listProductIds: string[] | null = null;
  if (selectedList) {
    const { data: listItems, error: listItemsError } = await db.from("global_import_list_products")
      .select("product_id").eq("list_id", selectedList.id).order("added_at", { ascending: false });
    listProductIds = listItemsError ? [] : (listItems ?? []).map(item => item.product_id);
  }
  const { data: importAttempts, error: attemptsError } = selectedList
    ? await db.from("global_product_import_attempts").select("id,external_product_id,status,error_code,created_at")
      .eq("list_id", selectedList.id).order("created_at", { ascending: false }).limit(20)
    : { data: null, error: null };

  let query = db.from("global_product_sources")
    .select("product_id,provider_id,external_product_id,source_status,supplier_currency,supplier_cost,international_shipping_cost,fx_rate,known_fees,landed_cost_snapshot,sale_price_snapshot,synced_stock,last_synced_at,created_at,product:products!global_product_sources_product_id_fkey(id,slug,name,images,price,discount_price,stock_quantity,is_available,category_id,global_store_id),supplier:global_dropship_suppliers!global_product_sources_supplier_id_fkey(display_name)", { count: "exact" })
    .order("created_at", { ascending: false });
  if (listProductIds !== null) query = query.in("product_id", listProductIds.length ? listProductIds : ["00000000-0000-0000-0000-000000000000"]);
  if (status === "unavailable") query = query.lte("synced_stock", 0);
  else if (status === "unpublished") query = query.neq("source_status", "published");
  else if (status !== "all") query = query.eq("source_status", status);
  if (queryText) query = query.ilike("product.name->>ar", `%${queryText}%`);

  const { data, error, count } = await query.range((page - 1) * pageSize, page * pageSize - 1);
  const pageProducts = (data ?? []).map(row => Array.isArray(row.product) ? row.product[0] : row.product);
  const storeIds = [...new Set(pageProducts.flatMap(product => product?.global_store_id ? [product.global_store_id] : []))];
  const { data: storeRows } = storeIds.length
    ? await db.from("global_category_stores").select("id,store_slug,name,category_id").in("id", storeIds)
    : { data: [] };
  const storeCategoryIds = [...new Set((storeRows ?? []).map(store => store.category_id))];
  const { data: storeCategoryRows } = storeCategoryIds.length
    ? await db.from("categories").select("id,name").in("id", storeCategoryIds)
    : { data: [] };
  const categoryNameById = new Map((storeCategoryRows ?? []).map(category => [category.id, category.name]));
  const storeById = new Map((storeRows ?? []).map(store => [store.id, { ...store, categoryName: categoryNameById.get(store.category_id) }]));
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const href = (nextStatus: string, nextPage = 1) => {
    const search = new URLSearchParams();
    if (queryText) search.set("q", queryText);
    if (nextStatus !== "all") search.set("status", nextStatus);
    if (selectedList) search.set("list", selectedList.id);
    if (nextPage > 1) search.set("page", String(nextPage));
    const value = search.toString();
    return `/admin/dropshipping/products${value ? `?${value}` : ""}`;
  };

  return <section dir="rtl" className="grid w-full min-w-0 gap-5 pb-2">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/admin/dropshipping" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>مركز الدروب شيبنج</Link>
        <h1 className="mt-2 text-2xl font-black">المنتجات المستوردة</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">المنتجات المحفوظة تظهر هنا للمراجعة؛ النشر في المتجر خطوة منفصلة.</p>
      </div>
      <div className="flex flex-wrap gap-2"><Link href="/admin/dropshipping/localization" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">متابعة التعريب</Link><Link href="/admin/dropshipping/products/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white"><PackagePlus size={17}/>استيراد منتج</Link></div>
    </header>

    {listsError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-xs text-orange-900">تعذر تحميل قوائم الاستيراد. تحقق من تطبيق Migration 0126.</p> : <GlobalImportListsPanel lists={lists} selectedListId={selectedList?.id}/>}
    {selectedList && !attemptsError && importAttempts?.length ? <section className="grid gap-2 rounded-xl border border-[var(--line)] bg-white p-3"><h2 className="text-sm font-black">آخر محاولات الاستيراد · {selectedList.name}</h2><div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3"><span className="rounded-lg bg-[var(--surface)] p-2 text-xs">ناجحة: {importAttempts.filter(item => item.status === "imported").length}</span><span className="rounded-lg bg-[var(--surface)] p-2 text-xs">مكررة: {importAttempts.filter(item => item.status === "duplicate").length}</span><span className="rounded-lg bg-[var(--surface)] p-2 text-xs">فاشلة: {importAttempts.filter(item => item.status === "failed").length}</span></div><div className="grid gap-1">{importAttempts.slice(0, 6).map(attempt => <div key={attempt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] p-2 text-[10px]"><span dir="ltr">{attempt.external_product_id}</span><span>{attempt.status}{attempt.error_code ? ` · ${attempt.error_code}` : ""}</span>{attempt.status === "failed" && selectedList ? <Link href={`/admin/dropshipping/products/new?list=${encodeURIComponent(selectedList.id)}&external_product_id=${encodeURIComponent(attempt.external_product_id)}`} className="font-bold text-[var(--brand-orange)]">إعادة فتح التفاصيل</Link> : null}</div>)}</div></section> : null}

    <form method="get" className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_12rem_auto]">
      <label className="grid gap-1 text-xs font-bold">بحث باسم المنتج<input name="q" defaultValue={queryText} maxLength={100} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-3"/></label>
      <label className="grid gap-1 text-xs font-bold">حالة المنتج<select name="status" defaultValue={status} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2">{filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button className="min-h-10 self-end rounded-lg border border-[var(--line)] px-4 text-xs font-bold">تطبيق</button>
    </form>

    <nav aria-label="تصفية حالة المنتجات" className="flex gap-2 overflow-x-auto border-b border-[var(--line)] pb-2">
      {filters.map(([value, label]) => <Link key={value} href={href(value)} aria-current={status === value ? "page" : undefined} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold ${status === value ? "bg-[var(--brand-orange)] text-white" : "bg-[var(--surface)] text-[var(--muted)]"}`}>{label}</Link>)}
    </nav>

    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل المنتجات المستوردة. تحقق من تطبيق ترحيلات الدروب شيبنج وصلاحية إدارة الكتالوج.</p> : data?.length ? <>
      <div className="grid gap-3">{data.map(row => {
        const product = (Array.isArray(row.product) ? row.product[0] : row.product) as { id: string; slug: string | null; name: unknown; images: unknown; price: number; discount_price: number | null; is_available: boolean; global_store_id: string | null } | null;
        const supplier = Array.isArray(row.supplier) ? row.supplier[0] : row.supplier;
        const globalStore = product?.global_store_id ? storeById.get(product.global_store_id) : null;
        const name = product?.name && typeof product.name === "object" ? localized(product.name as never) : "منتج عالمي";
        const imageValues = Array.isArray(product?.images) ? product.images.filter((value): value is string => typeof value === "string") : [];
        const image = imageValues.length ? safeRemoteImage(imageValues[0]) : null;
        const effectivePrice = Number(product?.discount_price && product.discount_price > 0 ? product.discount_price : product?.price ?? row.sale_price_snapshot);
        return <article key={row.product_id} className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-3 sm:grid-cols-[5rem_minmax(0,1fr)_auto] sm:items-center">
          <div className="relative aspect-square w-20 overflow-hidden rounded-lg bg-[var(--surface)]">{image ? <Image src={image} alt="" fill sizes="80px" className="object-cover"/> : <span className="grid h-full place-items-center text-[10px] text-[var(--muted)]">لا صورة</span>}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-black">{name}</h2><span className="rounded-md bg-[var(--surface)] px-2 py-1 text-[10px] font-bold">{statusLabels[row.source_status] ?? row.source_status}</span><span className="rounded-md bg-[var(--surface)] px-2 py-1 text-[10px] font-bold">{row.provider_id}</span></div>
            <p className="mt-1 text-xs text-[var(--muted)]">المورد: {supplier?.display_name || "—"} · معرّف المورد: <span dir="ltr">{row.external_product_id}</span></p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs"><span>تكلفة المورد: <b dir="ltr">{row.supplier_currency} {Number(row.supplier_cost).toFixed(2)}</b></span><span>سعر البيع: <b>{effectivePrice.toFixed(2)} EGP</b></span><span>الربح المتوقع: <b>{(effectivePrice - Number(row.landed_cost_snapshot)).toFixed(2)} EGP</b></span><span>المخزون: <b>{row.synced_stock}</b></span></div>
            <p className="mt-1 text-[10px] text-[var(--muted)]">متجر التصنيف: {globalStore?.categoryName ? localized(globalStore.categoryName as never) : "غير معيّن"} · {product?.is_available ? "ظاهر للمتجر" : "غير منشور"} · استيراد {new Date(row.created_at).toLocaleDateString("ar-EG")}</p>
          </div>
          <div className="grid gap-2 sm:min-w-40"><GlobalProductStatusForm productId={row.product_id} currentStatus={row.source_status}/><Link href={`/admin/dropshipping/products/${row.product_id}`} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--line)] px-3 text-xs font-bold">مراجعة التفاصيل</Link>{globalStore?.id ? <Link href={`/admin/dropshipping/stores/${globalStore.id}`} className="inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-[11px] font-bold text-[var(--muted)]">فتح متجر التصنيف</Link> : null}{selectedList ? <GlobalImportListProductActions productId={row.product_id} currentListId={selectedList.id} lists={lists}/> : null}</div>
        </article>;
      })}</div>
      <footer className="flex items-center justify-between gap-3 text-xs"><span>{total} منتج · الصفحة {safePage} من {totalPages}</span><div className="flex gap-2"><Link aria-disabled={safePage <= 1} href={href(status, Math.max(1, safePage - 1))} className={`rounded-lg border border-[var(--line)] px-3 py-2 font-bold ${safePage <= 1 ? "pointer-events-none opacity-40" : ""}`}>السابق</Link><Link aria-disabled={safePage >= totalPages} href={href(status, Math.min(totalPages, safePage + 1))} className={`rounded-lg border border-[var(--line)] px-3 py-2 font-bold ${safePage >= totalPages ? "pointer-events-none opacity-40" : ""}`}>التالي</Link></div></footer>
    </> : <p role="status" className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد منتجات مستوردة بهذه الفلاتر. جرّب عرض الكل أو استورد منتجًا جديدًا.</p>}
  </section>;
}
