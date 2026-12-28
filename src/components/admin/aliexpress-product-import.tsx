"use client";

import { useState, useTransition } from "react";
import { createGlobalProduct } from "@/app/admin/dropshipping/actions";
import { copyAliExpressProductImages, loadAliExpressProductDetail, searchAliExpressCatalog } from "@/app/admin/dropshipping/aliexpress-actions";
import { calculateGlobalSellingPrice } from "@/lib/dropshipping/pricing";
import type { AliExpressProduct } from "@/lib/integrations/aliexpress/normalize";
import { Search, Store } from "lucide-react";

type Supplier = { id: string; display_name: string; status: string };
type Category = { id: string; name: string };

export function AliExpressProductImport({ suppliers, categories }: { suppliers: Supplier[]; categories: Category[] }) {
  const activeSuppliers = suppliers.filter(supplier => supplier.status === "active");
  const [supplierId, setSupplierId] = useState("");
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<AliExpressProduct[]>([]);
  const [detail, setDetail] = useState<AliExpressProduct | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [fxRate, setFxRate] = useState("");
  const [supplierCurrency, setSupplierCurrency] = useState("");
  const [margin, setMargin] = useState("25");
  const [shippingCost, setShippingCost] = useState("0");
  const [otherCosts, setOtherCosts] = useState("0");
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  const [page, setPage] = useState(1);

  const preview = (() => {
    if (!detail?.price || !fxRate || !Number.isFinite(Number(detail.price)) || Number(detail.price) <= 0) return null;
    try {
      return calculateGlobalSellingPrice({
        supplierProductCost: detail.price,
        internationalShipping: shippingCost,
        exchangeRateToEgp: fxRate,
        otherCostsEgp: otherCosts,
      }, { scope: "global", percentage: margin });
    } catch { return null; }
  })();

  async function search(nextPage = 1) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await searchAliExpressCatalog(keyword, nextPage);
      setMessage(result.message);
      setResults(result.products ?? []);
      setPage(nextPage);
      setDetail(null);
      setImages([]);
    })(); });
  }

  async function openDetail(product: AliExpressProduct) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await loadAliExpressProductDetail(product.id);
      setMessage(result.message);
      if (!result.product) return;
      setDetail(result.product);
      setNameAr(result.product.name);
      setDescriptionAr(result.product.description);
      setSupplierCurrency(result.product.currency);
      setImages([]);
    })(); });
  }

  async function copyImages() {
    if (!detail) return;
    const result = await copyAliExpressProductImages(detail.images);
    setMessage(result.message);
    if (result.ok) setImages(result.urls ?? []);
  }

  async function importProduct() {
    if (!detail || !supplierId || !categoryId || !images.length || !preview || !/^[A-Z]{3}$/.test(supplierCurrency)) {
      setMessage("أكمل المورد والتصنيف وسعر التحويل والصور والسعر قبل حفظ المنتج.");
      return;
    }
    const variants = detail.variants.map(variant => ({
      sourceVariantId: variant.id,
      nameAr: variant.name,
      nameEn: variant.name,
      sku: variant.sku,
      supplierCost: variant.price ?? detail.price,
      stockQuantity: variant.stock ?? 0,
      isAvailable: (variant.stock ?? 0) > 0,
    }));
    const stock = variants.length
      ? variants.reduce((sum, variant) => sum + variant.stockQuantity, 0)
      : detail.stock ?? 0;
    const data = new FormData();
    data.set("supplier_id", supplierId);
    data.set("external_product_id", detail.id);
    data.set("name_ar", nameAr.trim());
    data.set("name_en", detail.name);
    data.set("description_ar", descriptionAr.trim());
    data.set("description_en", detail.description);
    data.set("source_url", detail.url ?? "");
    data.set("supplier_currency", supplierCurrency);
    data.set("supplier_cost", detail.price ?? "");
    data.set("international_shipping_cost", shippingCost);
    data.set("fx_rate", fxRate);
    data.set("known_fees", otherCosts);
    data.set("margin_percent", margin);
    data.set("stock_quantity", String(stock));
    data.set("eta_days_min", "7");
    data.set("eta_days_max", "30");
    data.set("category_id", categoryId);
    data.set("images", images.join("\n"));
    data.set("variants_json", JSON.stringify(variants));
    data.set("original_payload_json", JSON.stringify({ provider: "aliexpress", import_method: "aliexpress_api", product: detail.raw, variants: detail.variants }));

    startTransition(() => { void (async () => {
      const result = await createGlobalProduct(data);
      setMessage(result.message);
      if (result.ok) {
        setDetail(null);
        setImages([]);
      }
    })(); });
  }

  if (!activeSuppliers.length) return <section className="grid gap-2 rounded-xl border border-[var(--line)] p-4">
    <h2 className="font-black">استيراد من AliExpress</h2>
    <p className="text-sm text-[var(--muted)]">أضف موردًا نشطًا لـ AliExpress من مركز الدروب شيبنج قبل الاستيراد.</p>
  </section>;

  return <section dir="rtl" className="grid min-w-0 gap-5 rounded-[1.5rem] border border-[#ead8c1] bg-white p-4 shadow-[0_16px_45px_rgba(74,52,30,.05)] sm:p-6">
    <header className="flex flex-col gap-3 border-b border-[var(--line)] pb-5 sm:flex-row sm:items-end sm:justify-between"><div><div className="flex items-center gap-2"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#fff3e5] text-[var(--brand-orange)]"><Store size={20}/></span><h2 className="text-lg font-black">بحث واستيراد AliExpress</h2></div><p className="mt-2 text-xs leading-5 text-[var(--muted)]">يتم جلب بيانات المورد من API الخادمي وحفظ المنتج للمراجعة دون نشره تلقائيًا.</p></div></header>
    <div className="grid min-w-0 gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 md:grid-cols-[minmax(10rem,.8fr)_minmax(18rem,1.7fr)_auto] md:items-end sm:p-4">
      <label className="grid gap-2 text-xs font-bold">مورد AliExpress<select value={supplierId} onChange={event => setSupplierId(event.target.value)} className="min-h-12 rounded-xl border border-[var(--line)] bg-white px-3"><option value="">اختر المورد</option>{activeSuppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.display_name}</option>)}</select></label>
      <label className="grid gap-2 text-xs font-bold">كلمة البحث أو SKU<div className="flex min-h-12 items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-3 focus-within:border-[var(--brand-orange)]"><Search size={17} className="shrink-0 text-[var(--muted)]"/><input value={keyword} onChange={event => setKeyword(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (keyword.trim().length >= 2) void search(); } }} maxLength={200} className="min-h-11 min-w-0 flex-1 border-0 bg-transparent px-1 outline-none" dir="auto" placeholder="مثال: laptop stand"/></div></label>
      <button type="button" disabled={busy || !supplierId || keyword.trim().length < 2} onClick={() => void search()} className="min-h-12 min-w-36 rounded-xl bg-[var(--brand-orange)] px-5 text-sm font-black text-white shadow-sm shadow-orange-100 disabled:opacity-50">{busy ? "جارٍ البحث…" : "عرض المنتجات"}</button>
    </div>
    {message ? <p role="status" className="rounded-lg bg-[var(--surface)] p-3 text-xs leading-5">{message}</p> : null}
    {results.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {results.map(product => <article key={product.id} className="group grid min-w-0 content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 text-xs shadow-[0_8px_24px_rgba(36,39,43,.04)] transition hover:-translate-y-0.5 hover:border-[#e8cda9] hover:shadow-[0_16px_32px_rgba(36,39,43,.08)]">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)]">{product.images[0] ? <img src={product.images[0]} alt={product.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain"/> : <div className="grid h-full place-items-center text-[11px] text-[var(--muted)]">لا توجد صورة</div>}</div>
        <div className="min-w-0"><p className="line-clamp-2 min-h-10 font-black leading-5">{product.name}</p><p className="mt-2 break-all text-[11px] text-[var(--muted)]" dir="ltr">{product.id} · {product.sku ?? "بدون SKU"}</p><p className="mt-2 text-sm font-black text-[var(--brand-orange)]" dir="ltr">{product.price ? `${product.currency} ${product.price}` : "السعر غير متاح"}</p></div>
        <button type="button" disabled={busy} onClick={() => void openDetail(product)} className="min-h-10 rounded-xl border border-[var(--line)] px-3 text-xs font-black transition hover:border-[var(--brand-orange)] hover:text-[var(--brand-orange)]">فتح ومراجعة التفاصيل</button>
      </article>)}
      <div className="flex flex-wrap justify-between gap-3 rounded-xl border border-[var(--line)] p-3 text-xs sm:col-span-2 lg:col-span-3 2xl:col-span-4"><span>الصفحة {page} · {results.length} نتيجة ظاهرة</span><div className="flex gap-2"><button type="button" disabled={busy || page <= 1} onClick={() => void search(page - 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3">السابق</button><button type="button" disabled={busy || results.length < 20} onClick={() => void search(page + 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3">التالي</button></div></div>
    </div> : null}
    {detail ? <div className="grid gap-3 rounded-lg border border-[var(--line)] p-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(14rem,0.75fr)]">
        <div className="grid gap-3">
          <label className="grid gap-1 text-xs font-bold">اسم العرض بالعربية<input value={nameAr} onChange={event => setNameAr(event.target.value.slice(0, 160))} maxLength={160} className="min-h-10 rounded-lg border border-[var(--line)] px-3"/></label>
          <label className="grid gap-1 text-xs font-bold">وصف العرض بالعربية<textarea value={descriptionAr} onChange={event => setDescriptionAr(event.target.value.slice(0, 4000))} maxLength={4000} rows={4} className="rounded-lg border border-[var(--line)] p-3"/></label>
          <label className="grid gap-1 text-xs font-bold">التصنيف<select value={categoryId} onChange={event => setCategoryId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="">اختر تصنيفًا</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <button type="button" disabled={busy || !detail.images.length} onClick={() => void copyImages()} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">{images.length ? `نُسخت ${images.length} صورة` : "نسخ صور المنتج إلى التخزين"}</button>
        </div>
        <div className="grid content-start gap-2 rounded-lg bg-[var(--surface)] p-3 text-xs">
          <p className="font-bold">{detail.name}</p><p>سعر المورد: <b dir="ltr">{supplierCurrency || "حدد العملة"} {detail.price ?? "غير متاح"}</b></p>
          {!detail.currency ? <label className="grid gap-1 font-bold">عملة المورد<select value={supplierCurrency} onChange={event => setSupplierCurrency(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2"><option value="">اختر العملة</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="CNY">CNY</option><option value="GBP">GBP</option></select></label> : null}
          <label className="grid gap-1 font-bold">تكلفة الشحن بعملة المورد<input type="number" min="0" step="0.0001" value={shippingCost} onChange={event => setShippingCost(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <label className="grid gap-1 font-bold">سعر الصرف إلى EGP<input type="number" min="0.00000001" step="0.00000001" value={fxRate} onChange={event => setFxRate(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <label className="grid gap-1 font-bold">تكاليف إضافية بالجنيه<input type="number" min="0" step="0.01" value={otherCosts} onChange={event => setOtherCosts(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <label className="grid gap-1 font-bold">هامش الربح %<input type="number" min="0" step="0.01" value={margin} onChange={event => setMargin(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <p className="border-t border-[var(--line)] pt-2">التكلفة الواصلة <b>{preview?.landedCostEgp ?? "—"} EGP</b><br/>سعر البيع المقترح <b>{preview?.sellingPriceEgp ?? "—"} EGP</b><br/>الربح المتوقع <b>{preview?.expectedProfitEgp ?? "—"} EGP</b></p>
          <p>الخيارات: {detail.variants.length} · مخزون المصدر المتاح: {detail.variants.length ? detail.variants.reduce((sum, row) => sum + (row.stock ?? 0), 0) : detail.stock ?? "غير متاح"}</p>
        </div>
      </div>
      {images.length ? <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">{images.map(image => <img key={image} src={image} alt="" className="aspect-square w-full rounded-md border border-[var(--line)] object-contain"/>)}</div> : null}
      <button type="button" disabled={busy || !supplierId || !preview || !nameAr.trim() || !categoryId || !images.length || !/^[A-Z]{3}$/.test(supplierCurrency)} onClick={() => void importProduct()} className="min-h-11 rounded-lg bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? "جارٍ حفظ بيانات المراجعة…" : "حفظ للمراجعة دون نشر"}</button>
      {!supplierId ? <p role="status" className="text-xs text-[var(--muted)]">اختر مورد AliExpress صراحة قبل الحفظ؛ لا يوجد مورد افتراضي.</p> : null}
    </div> : null}
  </section>;
}