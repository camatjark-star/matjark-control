import Image from "next/image";
import Link from "next/link";
import { requireAdminPermission } from "@/lib/auth";
import { readSafkaApiKey } from "@/lib/integrations/local-suppliers/credentials";
import type { LocalSupplierId } from "@/lib/integrations/local-suppliers/adapter";
import { createSafkaClient, SafkaApiError, type LocalSupplierProductInput } from "@/lib/integrations/local-suppliers/safka";
import { hydrateSafkaProducts, matchLocalCategoryId } from "@/lib/integrations/local-suppliers/catalog";
import { importSafkaProducts, syncMsweqCatalog } from "@/app/admin/local-dropshipping/actions";
import { readMsweqCredentials } from "@/lib/integrations/local-suppliers/credentials";
import { createMsweqClient, normalizeMsweqProduct } from "@/lib/integrations/local-suppliers/msweq";

export const dynamic = "force-dynamic";

const providers: Array<{ id: LocalSupplierId; name: string; status: string }> = [
  { id: "safka", name: "صفقة Safqa", status: "يظهر الكتالوج بعد نجاح الاتصال" },
  { id: "taager", name: "تاجر Taager", status: "بانتظار API رسمي وبيانات وصول" },
  { id: "angazny", name: "أنجزني Angazny", status: "بانتظار API رسمي وبيانات وصول" },
  { id: "msweq", name: "مسوق Msweq", status: "يتصل عبر partner/v1 ويزامن المخزون والشحن" },
];

function messageForError(error: unknown) {
  if (error instanceof SafkaApiError && error.code === "safka_auth_failed") return "فشل التحقق من مفتاح Safqa. احفظ مفتاحًا صالحًا ثم أعد المحاولة.";
  if (error instanceof Error && error.message === "SAFKA_CREDENTIALS_MISSING") return "لم يُحفظ مفتاح صفقة بعد. أضفه من لوحة الموردين ثم اختبر الاتصال.";
  if (error instanceof Error && error.message === "SAFKA_CREDENTIALS_UNREADABLE") return "تعذر فك تشفير المفتاح المحفوظ. تحقق من مفتاح التشفير في إعدادات الخادم.";
  return "تعذر تحميل المنتجات من صفقة. راجع اتصال المورد وسجل العمليات.";
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function categoryLabel(value: unknown, fallback: string) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? fallback);
  }
  return fallback;
}

export default async function LocalDropshippingImportPage({ searchParams }: { searchParams: Promise<{ provider?: string; q?: string; page?: string; result?: string }> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping/import");
  const params = await searchParams;
  const providerId: LocalSupplierId = providers.some((provider) => provider.id === params.provider) ? params.provider as LocalSupplierId : "safka";
  const query = (params.q ?? "").trim().slice(0, 180);
  const pageNumber = Math.max(1, Math.min(100, Number.parseInt(params.page ?? "1", 10) || 1));
  const provider = providers.find((item) => item.id === providerId)!;
  let products: Array<{ product: LocalSupplierProductInput; detailUnavailable: boolean }> = [];
  let total = 0;
  let pages = 1;
  let errorText: string | null = null;
  let categories: Array<{ id: string; name: unknown; slug: string }> = [];

  if (providerId === "safka") {
    try {
      const api = createSafkaClient(await readSafkaApiKey());
      const result = await api.listProducts(pageNumber, 30, query);
      products = await hydrateSafkaProducts(result.products, api.getProduct, 6);
      total = result.totalItems;
      pages = result.pages;
    } catch (error) {
      errorText = messageForError(error);
    }
    if (!errorText) {
      const { data, error } = await db.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null).order("sort_order");
      if (error) errorText = "تعذر تحميل تصنيفات Matjark، لذلك لم تُعرض المنتجات للاستيراد. أعد تحميل الصفحة أو تحقق من اتصال قاعدة البيانات.";
      else categories = data ?? [];
    }
  }
  if (providerId === "msweq") {
    try {
      const api = createMsweqClient(await readMsweqCredentials());
      const stock = await api.getStock();
      const stockBySku = new Map(stock.map((item) => [item.sku, item.available]));
      const rawProducts: unknown[] = [];
      let cursor: string | null = null;
      do {
        const pageResult = await api.listProducts(100, cursor ?? undefined);
        rawProducts.push(...pageResult.products);
        cursor = pageResult.nextCursor;
      } while (cursor);
      products = rawProducts.map((raw) => normalizeMsweqProduct(raw)).filter((product): product is NonNullable<typeof product> => Boolean(product)).map((product) => ({
        product: {
          ...product,
          variants: product.variants.map((variant) => ({
            ...variant,
            stock_quantity: stockBySku.get(variant._id) ?? variant.stock_quantity ?? 0,
            is_available: (stockBySku.get(variant._id) ?? 0) > 0,
          })),
          manual_stock_quantity: product.variants.reduce((sum, variant) => sum + (stockBySku.get(variant._id) ?? variant.stock_quantity ?? 0), 0),
        },
        detailUnavailable: false,
      }));
      total = products.length;
      pages = 1;
      const { data, error } = await db.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null).order("sort_order");
      if (error) errorText = "تعذر تحميل تصنيفات Matjark للاستيراد.";
      else categories = data ?? [];
    } catch (error) {
      errorText = error instanceof Error ? error.message : "تعذر تحميل كتالوج مسوق.";
    }
  }
  const detailUnavailableCount = products.filter((entry) => entry.detailUnavailable).length;

  return <section dir="rtl" className="grid gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-bold text-[var(--brand-orange)]">الدروبشيبنج المحلي</p><h1 className="mt-1 text-2xl font-black">استيراد المنتجات</h1><p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">ابحث في كتالوج المورد، راجع بياناته المباشرة، ثم استورد المنتجات المحددة إلى كتالوج Matjark-Control للمراجعة قبل إتاحتها للتجار.</p></div>
      <Link href="/admin/local-dropshipping" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">إدارة الموردين والكتالوج</Link>
    </header>

    {params.result?.startsWith("imported-") ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">اكتمل الاستيراد: {params.result.split("-")[1]} جديد، {params.result.split("-")[2]} تحديث.</p> : null}
    {params.result === "import-failed" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر استيراد بعض المنتجات. راجع سجل عمليات الدروبشيبنج المحلي.</p> : null}
    {params.result === "local_category_selection_invalid" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">التصنيف اليدوي غير صالح أو غير نشط. اختر تصنيفاً رئيسياً نشطاً ثم أعد الاستيراد.</p> : null}
    {params.result === "local_category_selection_required" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تصنيف المورد فارغ أو لا يطابق تصنيفاً نشطاً. اختر تصنيف Matjark يدوياً قبل الاستيراد.</p> : null}
    {params.result === "category-assignment-migration-missing" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">RPC تعيين تصنيف المورد غير متاحة. تحقق من تطبيق Migration 0154 وتحديث مخطط PostgREST.</p> : null}
    {params.result === "category-assignment-permission-denied" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">رفضت قاعدة البيانات صلاحية تعيين تصنيف المورد.</p> : null}
    {params.result === "category-assignment-failed" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر ربط قسم المنتج بمتجر المنتجات المحلية. راجع سبب قاعدة البيانات في سجل الخادم.</p> : null}
    {params.result === "select-products" ? <p role="status" className="rounded-xl bg-orange-50 p-3 text-sm">حدد منتجًا واحدًا على الأقل، بحد أقصى 50 منتجًا في العملية.</p> : null}

    <nav aria-label="الموردون المحليون" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {providers.map((item) => <Link key={item.id} href={`/admin/local-dropshipping/import?provider=${item.id}`} aria-current={providerId === item.id ? "page" : undefined} className={`grid gap-1 rounded-xl border p-3 ${providerId === item.id ? "border-[var(--brand-orange)] bg-orange-50" : "border-[var(--line)] bg-white"}`}><span className="font-black">{item.name}</span><span className="text-xs leading-5 text-[var(--muted)]">{item.status}</span></Link>)}
    </nav>

    <form method="get" className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end">
      <label className="grid gap-1 text-xs font-bold">المورد<select name="provider" defaultValue={providerId} className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="safka">صفقة Safqa</option><option value="taager">تاجر Taager</option><option value="angazny">أنجزني Angazny</option><option value="msweq">مسوق Msweq</option></select></label>
      <label className="grid gap-1 text-xs font-bold">بحث عن منتج<input name="q" defaultValue={query} maxLength={180} placeholder="اسم المنتج أو كلمة من وصفه" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-sm"/></label>
      <button className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-5 text-sm font-bold text-white">بحث في المورد</button>
    </form>

    {providerId !== "safka" && providerId !== "msweq" ? <div className="rounded-2xl border border-dashed border-[var(--line)] bg-white p-8 text-center"><h2 className="font-black">{provider.name}</h2><p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-[var(--muted)]">لا توجد بيانات اتصال رسمية مؤكدة لهذا المورد بعد. أضف وثائق API وبيانات وصول معتمدة قبل تفعيل الاستيراد؛ لن نعرض منتجات تجريبية أو حالة اتصال وهمية.</p></div> : errorText ? <p role="alert" className="rounded-2xl border border-orange-200 bg-orange-50 p-5 text-sm leading-7">{errorText}</p> : <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-black">نتائج صفقة</h2><p className="text-xs text-[var(--muted)]">{total.toLocaleString("ar-EG")} منتج · الصفحة {pageNumber} من {pages}</p></div>
      {detailUnavailableCount ? <p role="status" className="rounded-xl bg-orange-50 p-3 text-xs leading-5">تعذر جلب التفاصيل المباشرة لـ{detailUnavailableCount} منتج. أعد تحميل الصفحة؛ لم تُعرض لها كمية تقديرية.</p> : null}
      {products.length ? <form action={providerId === "msweq" ? syncMsweqCatalog : importSafkaProducts} className="grid gap-3">
        <input type="hidden" name="q" value={query}/>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{products.map(({ product, detailUnavailable }) => {
          const imageUrl = product.images[0];
          const matchedCategoryId = matchLocalCategoryId(product.category_name, categories);
          const variantStockText = product.variants
            .filter((variant) => variant.stock_quantity !== null)
            .slice(0, 4)
            .map((variant) => `${variant.key}: ${variant.stock_quantity}`)
            .join(" · ");
          const quantityText = product.manual_stock_quantity !== null
            ? product.manual_stock_quantity.toLocaleString("ar-EG")
            : variantStockText || (detailUnavailable ? "تعذر جلب التفاصيل" : "غير معلنة من المورد");
          return <div key={product.external_product_id} className="grid content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 shadow-[0_8px_24px_rgba(36,39,43,.04)] transition hover:border-[var(--brand-orange)] has-[:checked]:border-[var(--brand-orange)] has-[:checked]:ring-2 has-[:checked]:ring-orange-100 sm:p-4">
            <div className="grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[1.25rem_7rem_minmax(0,1fr)]"><input type="checkbox" name="external_product_id" value={product.external_product_id} aria-label={`استيراد ${text(product.name.ar)}`} className="mt-1 size-4 accent-[var(--brand-orange)]"/><div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--surface)]">{imageUrl ? <Image src={imageUrl} alt="" fill sizes="(max-width:640px) 88px, 112px" unoptimized className="object-contain"/> : <div className="grid h-full place-items-center text-xs text-[var(--muted)]">بلا صورة</div>}</div><div className="min-w-0"><h3 className="line-clamp-2 text-sm font-black">{text(product.name.ar)}</h3><p className="mt-1 text-[10px] text-[var(--muted)]">معرف المورد: <span dir="ltr">{product.external_product_id}</span></p>{product.category_name ? <p className="mt-1 inline-flex rounded-full bg-[var(--surface)] px-2 py-1 text-[10px] font-bold">تصنيف المصدر: {product.category_name}</p> : <p className="mt-1 text-[10px] text-[var(--muted)]">تصنيف المورد غير متاح</p>}</div></div>
            <label className="grid gap-1 text-[10px] font-bold">تصنيف Matjark {matchedCategoryId ? "· مطابق تلقائياً" : "· مطلوب يدوياً"}
              <select name={`category_id_${product.external_product_id}`} defaultValue={matchedCategoryId ?? ""} aria-required={!matchedCategoryId} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs">
                <option value="">اتركه للمراجعة بعد الاستيراد</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category.name, category.slug)}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--surface)] p-3 text-[10px]">
              <p>سعر المورد المعلن<strong className="mt-1 block text-xs">{product.source_price === null ? "غير معلن" : `${product.source_price.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`}</strong></p>
              <p>تكلفة المورد من API<strong className="mt-1 block text-xs">{product.supplier_cost_egp === null ? "غير معلنة" : `${product.supplier_cost_egp.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م · تحتاج مراجعة`}</strong></p>
              <p>كمية المورد<strong className="mt-1 block text-xs">{quantityText}</strong></p>
              <p className="col-span-2 border-t border-[var(--line)] pt-2 leading-5 text-[var(--muted)]">بعد اعتماد التكلفة ومزامنة شحن المحافظة، يعرض الكتالوج سعر العميل والربح المحسوبين. يبقى سعر البيع النهائي حسب هامش التاجر.</p>
            </div>
            {product.variants.some((variant) => variant.sale_price !== null) ? <p className="text-[10px] text-[var(--muted)]">أسعار الخيارات المعلنة من المورد: {product.variants.filter((variant) => variant.sale_price !== null).slice(0, 8).map((variant) => `${variant.key}: ${Number(variant.sale_price).toLocaleString("ar-EG")} ج.م`).join(" · ")}</p> : null}
            <p className="line-clamp-3 text-xs leading-6 text-[var(--muted)]">{text(product.description.ar) || "لا يوجد وصف معلن."}</p>
            <div className="flex flex-wrap gap-2 text-[10px]"><span className="rounded-full bg-[var(--surface)] px-2 py-1">{product.variants.length} خيار</span><span className={`rounded-full px-2 py-1 ${product.provider_available ? "bg-[#eef5df] text-[#526d27]" : "bg-orange-50 text-orange-800"}`}>{product.provider_available ? "متاح لدى المورد" : "غير متاح حاليًا"}</span></div>
          </div>;
        })}</div>
        <button className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-5 text-sm font-bold text-white">{providerId === "msweq" ? "مزامنة المخزون والمنتجات إلى كتالوج المراجعة" : "استيراد المنتجات المحددة ومراجعتها"}</button>
      </form> : <p className="rounded-xl border border-dashed border-[var(--line)] bg-white p-8 text-center text-sm text-[var(--muted)]">لا توجد نتائج في هذه الصفحة.</p>}
      <div className="flex justify-between"><Link aria-disabled={pageNumber <= 1} href={`/admin/local-dropshipping/import?provider=${providerId}&page=${Math.max(1, pageNumber - 1)}&q=${encodeURIComponent(query)}`} className={`rounded-lg border border-[var(--line)] px-4 py-2 text-xs font-bold ${pageNumber <= 1 ? "pointer-events-none opacity-40" : ""}`}>السابق</Link><Link aria-disabled={pageNumber >= pages} href={`/admin/local-dropshipping/import?provider=${providerId}&page=${Math.min(pages, pageNumber + 1)}&q=${encodeURIComponent(query)}`} className={`rounded-lg border border-[var(--line)] px-4 py-2 text-xs font-bold ${pageNumber >= pages ? "pointer-events-none opacity-40" : ""}`}>التالي</Link></div>
    </section>}
  </section>;
}
