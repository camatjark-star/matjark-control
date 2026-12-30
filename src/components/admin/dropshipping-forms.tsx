"use client";

import { useActionState, useEffect, useRef, useState, startTransition, useTransition } from "react";
import type { ReactNode } from "react";
import {
  createGlobalProduct, createGlobalSupplier, recordGlobalFinancialEntry, recordManualGlobalPurchase, saveGlobalPriceRule,
  reviewGlobalPurchase, retryGlobalSupplierOrderSubmission, saveGlobalProviderCredentials, saveGlobalShippingChargeRate, saveGlobalCodDepositPolicy, setGlobalProductStatus, updateGlobalProductPresentation,
  setGlobalCategoryStoreStatus, updateGlobalProductSupplyCosts,
  syncGlobalSupplierPrice,
  updateGlobalTracking, retryGlobalJob, setGlobalSupplierStatus, testAliExpressProviderConnection, disconnectAliExpressProvider, testPendingProviderConnection, disconnectPendingProvider,
} from "@/app/admin/dropshipping/actions";
import { createClient } from "@/lib/supabase/browser";
import { uploadImageFile } from "@/lib/media/upload-image-client";
import { copyCjProductImages, getCjShippingQuote, loadCjProductImportDetail, prepareCjVariantImportData, refreshCjVariantInventory, removeCjProviderCredentials, searchCjCatalog, testCjProviderConnection } from "@/app/admin/dropshipping/cj-actions";
import type { CjProductImportDetail } from "@/lib/integrations/suppliers/cj/normalize";
import type { CjProductSearchResult } from "@/app/admin/dropshipping/cj-actions";
import { AliExpressProductImport } from "@/components/admin/aliexpress-product-import";
import { Search, Store } from "lucide-react";
import { useCjImportJob } from "@/components/admin/global-import-job-provider";
import { toArabicProductDescription, toArabicProductName } from "@/lib/dropshipping/import-format";
import { calculateGlobalSupplyEditPreview, type GlobalSupplyEditPreview } from "@/lib/dropshipping/pricing";

type State = { ok: boolean; message: string } | null;
type FormAction = (form: FormData) => Promise<{ ok: boolean; message: string }>;

function ActionState({ state }: { state: State }) {
  if (!state) return null;
  return <p role={state.ok ? "status" : "alert"} className={`mt-3 rounded-xl p-3 text-sm ${state.ok ? "bg-[#eef5df] text-[#304313]" : "bg-orange-50 text-orange-900"}`}>{state.message}</p>;
}

function useFormAction(action: FormAction) {
  return useActionState(async (_previous: State, form: FormData) => action(form), null as State);
}

export function ProviderCredentialsForm({ providerId, providerName }: { providerId: string; providerName: string }) {
  const [state, action, pending] = useFormAction(saveGlobalProviderCredentials);
  return <form action={action} className="mt-3 grid gap-2">
    <label htmlFor={`credentials-${providerId}`} className="text-xs font-bold">{providerId === "cj" ? "مفتاح CJ API (يُحفظ مشفرًا)" : "بيانات الربط المشفرة"}</label>
    {providerId === "cj"
      ? <input id={`credentials-${providerId}`} name="cj_api_key" type="password" required minLength={8} maxLength={200} autoComplete="new-password" spellCheck={false} className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
      : providerId === "aliexpress"
      ? <div className="grid gap-2">
        <input name="aliexpress_app_key" type="text" required minLength={3} maxLength={100} placeholder="App Key: 569188" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="aliexpress_app_secret" type="password" required minLength={8} maxLength={200} autoComplete="new-password" placeholder="App Secret" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="aliexpress_callback_url" type="url" required maxLength={500} defaultValue="https://control.matjark.store/api/integrations/aliexpress/callback" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
      </div>
      : <div className="grid gap-2">
        <input name="app_key" type="text" required minLength={3} maxLength={200} placeholder="App Key / Developer ID" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        <input name="app_secret" type="password" required minLength={8} maxLength={300} autoComplete="new-password" placeholder="App Secret" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>
        {providerId === "temu" ? <input name="region" type="text" required minLength={2} maxLength={20} placeholder="Region: US / EU / Global" className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/> : null}
        {providerId !== "dsers" && providerId !== "1688" ? <input name="callback_url" type="url" required maxLength={500} defaultValue={providerId === "alibaba" ? "https://control.matjark.store/api/integrations/alibaba/callback" : "https://control.matjark.store"} className="min-h-11 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/> : null}
      </div>}
    <input type="hidden" name="provider_id" value={providerId}/>
    <button disabled={pending} className="min-h-10 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ التشفير والحفظ…" : providerId === "aliexpress" ? "حفظ بيانات AliExpress" : `حفظ ربط ${providerName}`}</button>
    <p className="text-xs leading-5 text-[var(--muted)]">يُخزن ciphertext خادميًا ولا يُعاد إلى المتصفح. لـ AliExpress أدخل App Key وApp Secret وCallback URL المسجل في Console؛ يتم استخدام البيانات المحفوظة قبل متغيرات الخادم.</p>
    <ActionState state={state}/>
  </form>;
}

export function ProviderConnectionActions({ providerId }: { providerId: string }) {
  const testActionForProvider = providerId === "aliexpress" ? testAliExpressProviderConnection : providerId === "cj" ? testCjProviderConnection : testPendingProviderConnection;
  const removeActionForProvider = providerId === "aliexpress" ? disconnectAliExpressProvider : providerId === "cj" ? removeCjProviderCredentials : disconnectPendingProvider;
  const [testState, testAction, testing] = useFormAction(testActionForProvider);
  const [removeState, removeAction, removing] = useFormAction(removeActionForProvider);
  if (providerId === "aliexpress") return <div className="mt-3 grid gap-2 sm:grid-cols-3">
    <a href="/api/integrations/aliexpress/start" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">بدء التفويض</a>
    <form action={testAction}><button disabled={testing} className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{testing ? "جارٍ الاختبار…" : "اختبار الاتصال"}</button><ActionState state={testState}/></form>
    <form action={removeAction}><button disabled={removing} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">{removing ? "جارٍ الفصل…" : "فصل الحساب"}</button><ActionState state={removeState}/></form>
  </div>;
  if (!["cj", "aliexpress"].includes(providerId)) return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <form action={testAction}><input type="hidden" name="provider_id" value={providerId}/><button disabled={testing} className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">اختبار الاتصال</button><ActionState state={testState}/></form>
    <form action={removeAction}><input type="hidden" name="provider_id" value={providerId}/><button disabled={removing} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">فصل الحساب</button><ActionState state={removeState}/></form>
  </div>;
  return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <form action={testAction}><button disabled={testing} className="min-h-10 w-full rounded-xl border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{testing ? "جارٍ اختبار الاتصال الفعلي…" : "اختبار اتصال CJ"}</button><ActionState state={testState}/></form>
    <form action={removeAction}><button disabled={removing} className="min-h-10 w-full rounded-xl border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">{removing ? "جارٍ فصل الربط…" : "حذف الربط المحلي"}</button><ActionState state={removeState}/></form>
  </div>;
}

type CjImportApply = {
  supplierId: string;
  product: CjProductImportDetail;
  selectedVariantIds: string[];
  variantNamesAr: Record<string, string>;
  imageUrls: string[];
  warehouses: Record<string, { id: string; name: string; countryCode: string; quantity: number }>;
  shippingCosts: Record<string, { costUsd: string; eta: string; method: string; proof: { originCountry: string; destinationCountry: string; variantId: string; warehouseId: string; warehouseName: string; stockQuantity: number; method: string; costUsd: string; expiresAt: number; signature: string } }>;
  fxRate: string;
  profitPerPieceUsd: string;
};

function CjProductImportPanel({ suppliers, categories, onApply }: { suppliers: { id: string; display_name: string }[]; categories: { id: string; name: string }[]; onApply: (value: CjImportApply) => void }) {
  const [supplierId, setSupplierId] = useState("");
  const [keyword, setKeyword] = useState("");
  const [rawProducts, setRawProducts] = useState<CjProductSearchResult[]>([]);
  const [selectedSearchIds, setSelectedSearchIds] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [sortBy, setSortBy] = useState("relevance");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [onlyDiscount, setOnlyDiscount] = useState(false);
  const [onlyFreeShipping, setOnlyFreeShipping] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState<CjProductImportDetail | null>(null);
  const [arabicNames, setArabicNames] = useState<Record<string, string>>({});
  const [images, setImages] = useState<string[]>([]);
  const [selectedWarehouses, setSelectedWarehouses] = useState<CjImportApply["warehouses"]>({});
  const [shippingCosts, setShippingCosts] = useState<CjImportApply["shippingCosts"]>({});
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [selectedPreviewImage, setSelectedPreviewImage] = useState("");
  const [fxRate, setFxRate] = useState("");
  const [profitPerPieceUsd, setProfitPerPieceUsd] = useState("0");
  const [message, setMessage] = useState("");
  const { job, startJob, retryFailedJob } = useCjImportJob();
  const [busy, startTransition] = useTransition();
  const minimum = minPrice === "" ? null : Number(minPrice);
  const maximum = maxPrice === "" ? null : Number(maxPrice);
  const products = [...rawProducts.filter(product => {
    const price = product.price == null ? null : Number(product.price);
    if (minimum !== null && (price === null || price < minimum)) return false;
    if (maximum !== null && (price === null || price > maximum)) return false;
    if (onlyDiscount && !(Number(product.discountPercent ?? 0) > 0)) return false;
    if (onlyFreeShipping && product.freeShipping !== true) return false;
    return true;
  })].sort((left, right) => {
    if (sortBy === "price_asc") return (Number(left.price) || Number.POSITIVE_INFINITY) - (Number(right.price) || Number.POSITIVE_INFINITY);
    if (sortBy === "price_desc") return (Number(right.price) || 0) - (Number(left.price) || 0);
    if (sortBy === "discount") return (right.discountPercent ?? 0) - (left.discountPercent ?? 0);
    if (sortBy === "best_selling") return (right.salesCount ?? 0) - (left.salesCount ?? 0);
    return 0;
  });

  const selectedVariants = detail?.variants.filter(variant => selectedVariantIds.includes(variant.id)) ?? [];
  const canApply = Boolean(detail && supplierId && Number(fxRate) > 0 && Number(profitPerPieceUsd) >= 0 && selectedVariants.length > 0 && selectedVariants.every(variant =>
    arabicNames[variant.id]?.trim() && variant.stock !== null && (variant.stock === 0 || (Boolean(selectedWarehouses[variant.id]?.id) && Boolean(shippingCosts[variant.id])))));

  async function search(nextPage = 1) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await searchCjCatalog(keyword, nextPage);
      setMessage(result.message);
      const found = result.products ?? [];
      setRawProducts(found);
      setPage(nextPage);
      setTotal(result.total ?? 0);
      setDetail(null);
      setSelectedSearchIds([]);
    })(); });
  }

  async function openDetail(product: CjProductSearchResult) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await loadCjProductImportDetail(product.id);
      setMessage(result.message);
      if (result.product) {
        const original = result.product;
        setDetail(original);
        setArabicNames({});
        setImages([]);
        const initialWarehouses: CjImportApply["warehouses"] = {};
        const initialShippingCosts: CjImportApply["shippingCosts"] = {};
        const preparation = original.variants.length
          ? await prepareCjVariantImportData(original.variants.slice(0, 12).map(variant => variant.id))
          : { ok: false, message: "لم يُرجع CJ خيارات لهذا المنتج.", variants: [] };
        const preparationById = new Map(preparation.variants.map(variant => [variant.variantId, variant]));
        const autoVariants = original.variants.slice(0, 12).map(variant => {
          const prepared = preparationById.get(variant.id);
          const warehouses = prepared?.warehouses.filter(warehouse => warehouse.id && /^[A-Z]{2}$/.test(warehouse.countryCode)) ?? [];
          const stock = warehouses.reduce((sum, warehouse) => sum + warehouse.quantity, 0);
          const warehouse = warehouses.find(item => item.id === prepared?.selectedWarehouseId)
            ?? warehouses.find(item => item.quantity > 0 && item.id)
            ?? warehouses.find(item => item.id);
          if (warehouse?.id) {
            initialWarehouses[variant.id] = { id: warehouse.id, name: warehouse.warehouse, countryCode: warehouse.countryCode, quantity: warehouse.quantity };
            if (prepared?.shipping) {
              initialShippingCosts[variant.id] = {
                costUsd: prepared.shipping.costUsd,
                eta: prepared.shipping.eta,
                method: prepared.shipping.name,
                proof: prepared.shipping.proof,
              };
            }
          }
          return { ...variant, stock, countryCodes: [...new Set(warehouses.map(item => item.countryCode))], warehouses: warehouses.map(item => ({ id: item.id, name: item.warehouse, countryCode: item.countryCode, quantity: item.quantity })) };
        });
        const nextDetail = { ...original, variants: [...autoVariants, ...original.variants.slice(12)] };
        setDetail(nextDetail);
        setArabicNames(Object.fromEntries(original.variants.map(variant => [variant.id, toArabicProductName(variant.name)])));
        setSelectedWarehouses(initialWarehouses);
        setShippingCosts(initialShippingCosts);
        setSelectedVariantIds(original.variants.map(variant => variant.id));
        setSelectedPreviewImage(original.images[0] ?? "");
        const preparationWarnings = preparation.variants.filter(variant =>
          !variant.ok || (variant.warehouses.some(warehouse => warehouse.quantity > 0) && !variant.shipping));
        let detailMessage = preparation.ok
          ? preparationWarnings.length
            ? `تم جلب التفاصيل؛ لم يكتمل التحقق من المخزون أو الشحن لـ ${preparationWarnings.length} خيارًا. ${preparationWarnings[0].message}`
            : "تم جلب تفاصيل المنتج والمخزون وتقديرات الشحن المتاحة."
          : preparation.message;
        if (original.images.length) {
          const copied = await copyCjProductImages(original.images);
          if (copied.ok && copied.urls) setImages(copied.urls);
          else detailMessage = `${detailMessage} ${copied.message}`;
        }
        setMessage(detailMessage);
      }
    })(); });
  }

  function publishSelectedCjProducts() {
    if (!selectedSearchIds.length) {
      setMessage("حدد منتجًا واحدًا على الأقل للاستيراد.");
      return;
    }
    if (!supplierId || Number(fxRate) <= 0 || Number(profitPerPieceUsd) < 0) {
      setMessage("اختر المورد وأدخل سعر الصرف ومكسب القطعة قبل الاستيراد.");
      return;
    }
    const result = startJob({
      productIds: selectedSearchIds,
      supplierId,
      categoryId,
      fxRate,
      profitPerPieceUsd,
    });
    setMessage(result.message);
  }

  async function copyImages() {
    if (!detail?.images.length) return;
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await copyCjProductImages(detail.images);
      setMessage(result.message);
      if (result.ok && result.urls) setImages(result.urls);
    })(); });
  }

  async function quoteShipping(variant: CjProductImportDetail["variants"][number]) {
    const origin = selectedWarehouses[variant.id]?.countryCode;
    if (!origin) return;
    setMessage("");
    startTransition(() => { void (async () => {
      const warehouseId = selectedWarehouses[variant.id]?.id;
      if (!warehouseId) return;
      const result = await getCjShippingQuote({ originCountry: origin, destinationCountry: "EG", variantId: variant.id, warehouseId, quantity: 1 });
      setMessage(result.message);
      const lowest = result.methods?.filter(method => method.costUsd && Number(method.costUsd) >= 0).sort((a, b) => Number(a.costUsd) - Number(b.costUsd))[0];
      const proof = lowest?.proof;
      if (result.ok && lowest?.costUsd && proof) setShippingCosts(current => ({ ...current, [variant.id]: { costUsd: lowest.costUsd!, eta: lowest.eta, method: lowest.name, proof } }));
    })(); });
  }

  async function refreshInventory(variant: CjProductImportDetail["variants"][number]) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await refreshCjVariantInventory(variant.id);
      setMessage(result.message);
      if (result.ok) {
        const warehouses = result.warehouses.flatMap(warehouse => warehouse.id && /^[A-Z]{2}$/.test(warehouse.countryCode)
          ? [{ id: warehouse.id, name: warehouse.warehouse, countryCode: warehouse.countryCode, quantity: warehouse.quantity }]
          : []);
        setDetail(current => current ? ({ ...current, variants: current.variants.map(row => row.id === variant.id ? ({
          ...row,
          stock: warehouses.reduce((sum, warehouse) => sum + warehouse.quantity, 0),
          countryCodes: [...new Set(warehouses.map(warehouse => warehouse.countryCode))],
          warehouses,
        }) : row) }) : current);
        setSelectedWarehouses(current => {
          const currentSelection = current[variant.id];
          const selected = warehouses.find(warehouse => warehouse.id === currentSelection?.id) ?? warehouses.find(warehouse => warehouse.quantity > 0) ?? warehouses[0];
          const next = { ...current };
          if (selected) next[variant.id] = selected;
          else delete next[variant.id];
          return next;
        });
        setShippingCosts(current => { const next = { ...current }; delete next[variant.id]; return next; });
      }
    })(); });
  }

  return <section className="relative z-10 grid w-full min-w-0 max-w-full gap-5 overflow-x-hidden rounded-[1.5rem] border border-[#ead8c1] bg-white p-4 shadow-[0_16px_45px_rgba(74,52,30,.05)] sm:p-6">
    <div className="flex flex-col gap-3 border-b border-[var(--line)] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div><div className="flex items-center gap-2"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#fff3e5] text-[var(--brand-orange)]"><Store size={20}/></span><h2 className="text-lg font-black">بحث واستيراد CJ</h2></div><p className="mt-2 text-xs leading-6 text-[var(--muted)]">ابحث في الكتالوج، راجع المخزون والشحن والصور، ثم احفظ المنتجات للمراجعة.</p></div>
      {rawProducts.length ? <span className="rounded-full bg-[#eef5df] px-3 py-2 text-xs font-bold text-[#4f661f]">{total.toLocaleString("en-US")} نتيجة متاحة</span> : null}
    </div>
    <div className="grid min-w-0 gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 md:grid-cols-[minmax(10rem,.8fr)_minmax(18rem,1.7fr)_auto] md:items-end sm:p-4">
      <label className="grid min-w-0 gap-2 text-xs font-bold">المورد<select value={supplierId} onChange={event => setSupplierId(event.target.value)} className="min-h-12 min-w-0 rounded-xl border border-[var(--line)] bg-white px-3"><option value="">اختر مورد CJ</option>{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.display_name}</option>)}</select></label>
      <label className="grid min-w-0 gap-2 text-xs font-bold">كلمة البحث أو SKU<div className="flex min-h-12 items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-3 focus-within:border-[var(--brand-orange)]"><Search size={17} className="shrink-0 text-[var(--muted)]"/><input value={keyword} onChange={event => setKeyword(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (keyword.trim().length >= 2) void search(); } }} maxLength={200} className="min-h-11 min-w-0 flex-1 border-0 bg-transparent px-1 outline-none" dir="auto" placeholder="مثال: phone case, car organizer"/></div></label>
      <button type="button" disabled={busy || !supplierId || keyword.trim().length < 2} onClick={() => void search()} className="min-h-12 min-w-36 rounded-xl bg-[var(--brand-orange)] px-5 text-sm font-black text-white shadow-sm shadow-orange-100 disabled:cursor-not-allowed disabled:opacity-60">{busy ? "جارٍ البحث…" : "عرض المنتجات"}</button>
    </div>
    {message ? <p role="status" className="rounded-lg bg-white p-3 text-xs leading-5">{message}</p> : null}
    {rawProducts.length ? <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <label className="grid gap-1 text-[11px] font-bold">ترتيب المنتجات<select value={sortBy} onChange={event => setSortBy(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2"><option value="relevance">الأكثر صلة</option><option value="best_selling">الأكثر مبيعًا</option><option value="price_asc">الأقل سعرًا</option><option value="price_desc">الأعلى سعرًا</option><option value="discount">أعلى خصم</option></select></label>
      <label className="grid gap-1 text-[11px] font-bold">أقل سعر (USD)<input type="number" min="0" step="0.01" value={minPrice} onChange={event => setMinPrice(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
      <label className="grid gap-1 text-[11px] font-bold">أعلى سعر (USD)<input type="number" min="0" step="0.01" value={maxPrice} onChange={event => setMaxPrice(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
      <label className="flex min-h-9 items-center gap-2 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold"><input type="checkbox" checked={onlyDiscount} onChange={event => setOnlyDiscount(event.target.checked)} className="h-4 w-4 accent-[var(--brand-orange)]"/>خصومات فقط</label>
      <label className="flex min-h-9 items-center gap-2 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold"><input type="checkbox" checked={onlyFreeShipping} onChange={event => setOnlyFreeShipping(event.target.checked)} className="h-4 w-4 accent-[var(--brand-orange)]"/>الشحن المجاني فقط</label>
    </div> : null}
    {products.length ? <div className="grid gap-3 rounded-2xl border border-[#dce8c6] bg-[#fbfdf7] p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="flex min-h-10 items-center gap-2 rounded-lg border border-[var(--line)] px-3 text-xs font-bold"><input type="checkbox" checked={selectedSearchIds.length === products.length} onChange={event => setSelectedSearchIds(event.target.checked ? products.map(product => product.id) : [])} className="h-4 w-4 accent-[var(--brand-orange)]"/>تحديد جميع المنتجات المعروضة</label>
      <label className="grid gap-1 text-xs font-bold">التصنيف<select value={categoryId} onChange={event => setCategoryId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="">اختر التصنيف</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-bold">الدولار مقابل الجنيه<input value={fxRate} onChange={event => setFxRate(event.target.value)} type="number" min="0.00000001" step="0.00000001" required className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr" placeholder="مثال: 50"/></label>
      <label className="grid gap-1 text-xs font-bold">مكسب القطعة بالدولار<input value={profitPerPieceUsd} onChange={event => setProfitPerPieceUsd(event.target.value)} type="number" min="0" step="0.0001" className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr" placeholder="مثال: 0.25"/></label>
      <button type="button" disabled={job?.status === "running" || busy || !supplierId || !selectedSearchIds.length || !categoryId || Number(fxRate) <= 0} onClick={publishSelectedCjProducts} className="min-h-11 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 lg:col-span-4">{job?.status === "running" ? "الاستيراد يعمل بالخلفية…" : `استيراد ${selectedSearchIds.length} للمراجعة`}</button>
      {!supplierId ? <p role="status" className="text-xs text-[var(--muted)] sm:col-span-2 lg:col-span-4">اختر مورد CJ صراحة قبل الاستيراد؛ لا يوجد مورد افتراضي.</p> : null}
      {job?.status === "running" ? <p className="text-xs font-bold text-[#4f661f] sm:col-span-2 lg:col-span-4">الاستيراد مستمر حتى عند الانتقال إلى صفحات الإدارة الأخرى؛ تابع النسبة من بطاقة الحالة الثابتة.</p> : null}
    </div> : null}
    {products.length ? <><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{products.map(product => <article key={product.id} className="group grid min-w-0 content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 text-xs shadow-[0_8px_24px_rgba(36,39,43,.04)] transition hover:-translate-y-0.5 hover:border-[#e8cda9] hover:shadow-[0_16px_32px_rgba(36,39,43,.08)]">
      <div className="flex items-center justify-between gap-2"><label className="flex cursor-pointer items-center gap-2 font-bold"><input type="checkbox" checked={selectedSearchIds.includes(product.id)} onChange={event => setSelectedSearchIds(current => event.target.checked ? [...new Set([...current, product.id])] : current.filter(id => id !== product.id))} className="h-4 w-4 accent-[var(--brand-orange)]" aria-label={`تحديد ${product.name}`}/><span>اختيار الاستيراد</span></label><span className="rounded-full bg-[var(--surface)] px-2 py-1 text-[10px] font-bold text-[var(--muted)]">{selectedSearchIds.includes(product.id) ? "محدد" : "غير محدد"}</span></div>
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)]">
        {product.image ? <img src={product.image} alt={product.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain" onError={(event) => { event.currentTarget.hidden = true; const fallback = event.currentTarget.nextElementSibling; if (fallback) fallback.className = "grid h-full w-full place-items-center text-[10px] font-bold text-[var(--muted)]"; }} /> : null}
        <span className={product.image ? "hidden" : "grid h-full w-full place-items-center text-[10px] font-bold text-[var(--muted)]"}>لا توجد صورة</span>
      </div>
      <div className="min-w-0"><p className="break-words font-bold leading-5">{product.name}</p><p className="mt-1 break-words text-[var(--muted)]" dir="ltr">{product.id} · {product.sku || "بدون SKU"} · {product.price ? `${product.price} USD` : "السعر غير متاح"}</p><p className="mt-1 text-[var(--muted)]">{product.category || "دون تصنيف مصدر"}{product.deliveryDays ? ` · دورة تجهيز المصدر: ${product.deliveryDays} يوم` : ""}</p></div>
      <button type="button" disabled={busy} onClick={() => void openDetail(product)} className="min-h-10 rounded-xl border border-[var(--line)] bg-white px-3 font-black text-[var(--foreground)] transition hover:border-[var(--brand-orange)] hover:text-[var(--brand-orange)] disabled:opacity-50">فتح تفاصيل المنتج ومراجعتها</button>
    </article>)}</div><div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>الصفحة {page} · {total} نتيجة من CJ</span><div className="flex gap-2"><button type="button" disabled={busy || page <= 1} onClick={() => void search(page - 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3 font-bold disabled:opacity-50">السابق</button><button type="button" disabled={busy || products.length < 20 || page >= 1000 || page * 20 >= total} onClick={() => void search(page + 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3 font-bold disabled:opacity-50">التالي</button></div></div></> : null}
    {detail ? <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-bold">{detail.name}</p><p className="mt-1 text-[11px] text-[var(--muted)]" dir="ltr">{detail.id} · {detail.sku} · السعر المصدر {detail.price ?? "غير متاح"} USD</p><p className="mt-1 text-[11px] text-[var(--muted)]">{detail.category || "دون تصنيف مصدر"} · {detail.variants.length} خيارًا</p></div><button type="button" disabled={busy || !detail.images.length} onClick={() => void copyImages()} className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">{images.length ? `نُسخت ${images.length} صورة` : "نسخ صور CJ إلى التخزين"}</button></div>
      {detail.images.length ? <div className="grid gap-3 lg:grid-cols-[minmax(14rem,22rem)_minmax(0,1fr)]"><div className="grid aspect-square max-h-[22rem] place-items-center overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]"><img src={selectedPreviewImage || detail.images[0]} alt={detail.name} referrerPolicy="no-referrer" className="h-full w-full object-contain" /></div><div className="grid content-start gap-3"><p className="text-xs font-bold text-[var(--muted)]">اختر الصورة المعروضة أو أزلها من الاستيراد</p><div className="grid grid-cols-4 gap-2 sm:grid-cols-6">{detail.images.slice(0, 12).map((image, index) => <button key={`${image}-${index}`} type="button" onClick={() => setSelectedPreviewImage(image)} className={`relative aspect-square overflow-hidden rounded-lg border bg-[var(--surface)] ${selectedPreviewImage === image ? "border-[var(--brand-orange)] ring-2 ring-orange-100" : "border-[var(--line)]"}`}><img src={image} alt={`${detail.name} · صورة ${index + 1}`} referrerPolicy="no-referrer" className="h-full w-full object-contain" /></button>)}</div><p className="text-[11px] text-[var(--muted)]">يتم نسخ الصور المختارة عبر الخادم عند الطلب، من نطاق CJ المسموح فقط.</p></div></div> : <div className="grid aspect-[2/1] max-h-64 place-items-center rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] text-xs text-[var(--muted)]">لا توجد صور متاحة لهذا المنتج</div>}
      {detail.description ? <p className="max-h-24 overflow-auto rounded-lg bg-[var(--surface)] p-2 text-xs leading-5" dir="auto">{detail.description}</p> : <p className="text-xs text-[var(--muted)]">وصف المصدر غير متاح.</p>}
      {detail.variants.length ? <div className="grid gap-2"><div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3"><p className="text-xs font-bold">الخيارات المختارة للاستيراد: {selectedVariantIds.length} من {detail.variants.length}</p><div className="flex gap-2"><button type="button" onClick={() => setSelectedVariantIds(detail.variants.map(variant => variant.id))} className="min-h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs font-bold">تحديد الكل</button><button type="button" onClick={() => setSelectedVariantIds([])} className="min-h-9 rounded-lg border border-[var(--line)] bg-white px-3 text-xs font-bold">إلغاء الكل</button></div></div><div className="grid max-h-80 gap-2 overflow-auto">{detail.variants.map(variant => {
        const selected = selectedWarehouses[variant.id];
        const selectedVariant = selectedVariantIds.includes(variant.id);
        return <div key={variant.id} className={`grid gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(10rem,auto)] sm:items-end ${selectedVariant ? "border-[#b7d778] bg-[#fbfdf7]" : "border-[var(--line)] bg-white"}`}>
          <label className="flex min-h-9 items-start gap-2 text-[11px] font-bold"><input type="checkbox" checked={selectedVariant} onChange={event => setSelectedVariantIds(current => event.target.checked ? [...new Set([...current, variant.id])] : current.filter(id => id !== variant.id))} className="mt-0.5 h-4 w-4 accent-[var(--brand-orange)]"/><span>استيراد هذا الخيار فقط</span></label>
          <div className="min-w-0 text-[11px]"><p className="font-bold" dir="auto">{variant.name}</p><p className="mt-1 text-[var(--muted)]" dir="ltr">{variant.id} · {variant.sku} · {variant.price ?? "—"} USD · مخزون المصدر: {variant.stock ?? "غير متاح"}</p><p className="mt-1 text-[var(--muted)]">المستودع المختار: {selected ? `${selected.name} (${selected.countryCode}) · ${selected.quantity}` : "حدّث المخزون لاختيار مستودع"}</p>{shippingCosts[variant.id] ? <p className="mt-1 font-bold text-[#42620f]">{shippingCosts[variant.id].method || "شحن CJ"}: {shippingCosts[variant.id].costUsd} USD · {shippingCosts[variant.id].eta || "موعد غير محدد"}</p> : null}</div>
          <div className="grid gap-2"><label className="grid gap-1 text-[11px] font-bold">اسم الخيار بالعربية<input value={arabicNames[variant.id] ?? ""} onChange={event => setArabicNames(current => ({ ...current, [variant.id]: event.target.value.slice(0, 120) }))} className="min-h-9 rounded-lg border border-[var(--line)] px-2"/></label><label className="grid gap-1 text-[11px] font-bold">مستودع المصدر<select value={selected?.id ?? ""} onChange={event => { const warehouse = variant.warehouses.find(row => row.id === event.target.value); if (warehouse?.id) { const selectedWarehouse = { ...warehouse, id: warehouse.id }; setSelectedWarehouses(current => ({ ...current, [variant.id]: selectedWarehouse })); setShippingCosts(current => { const next = { ...current }; delete next[variant.id]; return next; }); } }} className="min-h-9 rounded-lg border border-[var(--line)] px-2"><option value="">حدّث المخزون أولًا</option>{variant.warehouses.filter(warehouse => warehouse.id).map(warehouse => <option key={warehouse.id} value={warehouse.id!}>{warehouse.name} · {warehouse.countryCode} · {warehouse.quantity}</option>)}</select></label></div>
          <div className="grid gap-1"><button type="button" disabled={busy} onClick={() => void refreshInventory(variant)} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold disabled:opacity-50">تحديث المخزون</button><button type="button" disabled={busy || !selected?.id} onClick={() => void quoteShipping(variant)} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold disabled:opacity-50">تقدير الشحن المبسط إلى مصر</button></div>
        </div>;
      })}</div></div> : <p className="text-xs text-[var(--muted)]">لم تُرجع CJ خيارات للمنتج. لا تُنشئ خيارًا افتراضيًا وهميًا.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-[11px] font-bold">الدولار الواحد يساوي كم جنيهًا؟<input value={fxRate} onChange={event => setFxRate(event.target.value)} type="number" min="0.00000001" step="0.00000001" required className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr" placeholder="مثال: 50"/></label>
        <label className="grid gap-1 text-[11px] font-bold">مكسب إضافي لكل قطعة بالدولار<input value={profitPerPieceUsd} onChange={event => setProfitPerPieceUsd(event.target.value)} type="number" min="0" step="0.0001" className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr" placeholder="مثال: 0.25"/></label>
      </div>
      <p className="text-[11px] leading-5 text-[var(--muted)]">يلزم تحديث مخزون API وترجمة كل خيار، مع تقدير شحن مبسط من CJ لكل خيار متاح، قبل نقل بيانات المنتج. خيار المخزون الصفري لا يحتاج عرض شحن. التكلفة النهائية قد تختلف عند تأكيد الشحنة.</p>
      <button type="button" disabled={!canApply || busy} onClick={() => detail && onApply({ supplierId, product: detail, selectedVariantIds, variantNamesAr: arabicNames, imageUrls: images, warehouses: selectedWarehouses, shippingCosts, fxRate, profitPerPieceUsd })} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">{canApply ? "نقل ونشر بيانات المنتج" : "أكمل المخزون والترجمة وعروض الشحن والسعر المطلوبة"}</button>
    </div> : null}
  </section>;
}

export function GlobalSupplierForm({ providers }: { providers: { id: string; display_name: string }[] }) {
  const [state, action, pending] = useFormAction(createGlobalSupplier);
  return <form action={action} className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1 text-sm font-bold">المنصة<select name="provider_id" required className="min-h-11 rounded-xl border border-[var(--line)] px-3">{providers.map(p=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>
    <label className="grid gap-1 text-sm font-bold">اسم المورد<input name="display_name" required minLength={2} maxLength={160} className="min-h-11 rounded-xl border border-[var(--line)] px-3"/></label>
    <label className="grid gap-1 text-sm font-bold">معرّف المورد من المصدر<input name="external_supplier_id" maxLength={200} className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
    <label className="grid gap-1 text-sm font-bold">الدولة (ISO-2)<input name="source_country" maxLength={2} placeholder="CN" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
    <label className="grid gap-1 text-sm font-bold sm:col-span-2">رابط الملف العام<input name="public_profile_url" type="url" maxLength={500} placeholder="https://…" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-left" dir="ltr"/></label>
    <button disabled={pending} className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ الحفظ…" : "إضافة المورد"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalSupplierStatusForm({ supplierId, status }: { supplierId: string; status: string }) {
  const [state, action, pending] = useFormAction(setGlobalSupplierStatus);
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="supplier_id" value={supplierId}/>
    <select name="status" defaultValue={status} aria-label="حالة المورد" className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-xs"><option value="active">نشط</option><option value="paused">موقوف مؤقتًا</option><option value="blocked">محظور</option></select>
    <button disabled={pending} className="min-h-9 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white disabled:opacity-60">حفظ</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalCategoryStoreStatusForm({ storeId, status }: { storeId: string; status: string }) {
  const [state, action, pending] = useFormAction(setGlobalCategoryStoreStatus);
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="store_id" value={storeId}/>
    <select name="status" defaultValue={status} aria-label="حالة متجر المنتجات العالمية" className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-xs">
      <option value="active">نشط</option><option value="paused">موقوف مؤقتًا</option><option value="archived">مؤرشف</option>
    </select>
    <button disabled={pending} className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-50">حفظ الحالة</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalPriceRuleForm({ providers }: { providers: { id: string; display_name: string }[] }) {
  const [state, action, pending] = useFormAction(saveGlobalPriceRule);
  return <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    <label className="grid gap-1 text-sm font-bold">النطاق<select name="scope" className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="global">قاعدة عامة</option><option value="provider">منصة محددة</option><option value="supplier">مورد محدد</option><option value="category">تصنيف محدد</option><option value="product">منتج عالمي</option><option value="variant">خيار منتج عالمي</option></select></label>
    <label className="grid gap-1 text-sm font-bold">المنصة (عند النطاق الخاص)<select name="provider_id" className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="">—</option>{providers.map(provider=><option key={provider.id} value={provider.id}>{provider.display_name}</option>)}</select></label>
    <label className="grid gap-1 text-sm font-bold">معرّف المورد أو التصنيف أو المنتج<input name="target_id" maxLength={40} placeholder="UUID عند الحاجة" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-left text-xs" dir="ltr"/></label>
    <label className="grid gap-1 text-sm font-bold">طريقة التسعير<select name="method" className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="percentage">نسبة من التكلفة الواصلة</option><option value="fixed">ربح ثابت</option><option value="minimum_profit">حد أدنى للربح</option><option value="manual">سعر بيع يدوي موحد</option></select></label>
    <label className="grid gap-1 text-sm font-bold">القيمة<input name="value" type="number" min="0" step="0.0001" required className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
    <label className="flex items-center gap-2 text-sm"><input name="allow_loss" type="checkbox"/>السماح بالخسارة ضمن هذا النطاق</label>
    <button disabled={pending} className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60 sm:col-span-2 lg:col-span-3">{pending ? "جارٍ حفظ قاعدة السعر…" : "حفظ قاعدة التسعير"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalShippingChargeForm({ initialRate }: { initialRate: number }) {
  const [state, action, pending] = useFormAction(saveGlobalShippingChargeRate);
  return <form action={action} className="grid gap-3 sm:grid-cols-[minmax(10rem,16rem)_auto] sm:items-end">
    <label className="grid gap-1 text-sm font-bold">النسبة التي يدفعها العميل من شحن المورد<input name="rate_percent" type="number" min="0" max="100" step="0.01" required defaultValue={initialRate} className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
    <button disabled={pending} className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ حفظ النسبة…" : "حفظ نسبة الشحن"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalCodDepositForm({ initialRate, initialMethod, availableMethods }: { initialRate: number; initialMethod: string | null; availableMethods: string[] }) {
  const [state, action, pending] = useFormAction(saveGlobalCodDepositPolicy);
  const selectedMethod = availableMethods.includes(initialMethod ?? "") ? initialMethod! : availableMethods[0] ?? "";
  return <form action={action} className="grid gap-3 sm:grid-cols-[minmax(10rem,14rem)_minmax(10rem,1fr)_auto] sm:items-end">
    <label className="grid gap-1 text-sm font-bold">نسبة العربون من رسوم الشحن<input name="deposit_rate_percent" type="number" min="0" max="100" step="0.01" required defaultValue={initialRate} className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
    <label className="grid gap-1 text-sm font-bold">وسيلة دفع العربون<select name="deposit_method" defaultValue={selectedMethod} disabled={!availableMethods.length} className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="">اختر وسيلة مفعلة</option>{availableMethods.map(method=><option key={method} value={method}>{method === "instapay" ? "إنستاباي" : "فودافون كاش"}</option>)}</select></label>
    <button disabled={pending || (initialRate > 0 && availableMethods.length === 0)} className="min-h-11 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ حفظ السياسة…" : "حفظ سياسة العربون"}</button>
    {!availableMethods.length ? <p className="text-xs text-orange-900 sm:col-span-3">فعّل إنستاباي أو فودافون كاش من إعدادات الدفع قبل تفعيل عربون الطلبات العالمية.</p> : null}
    <ActionState state={state}/>
  </form>;
}

export function GlobalProductForm({ suppliers, categories, lists, initialListId = "", initialProductId = "" }: { suppliers: { id: string; provider_id: string; display_name: string; status: string }[]; categories: { id: string; name: string }[]; lists: { id: string; name: string; product_count: number }[]; initialListId?: string; initialProductId?: string }) {
  const [state, action, pending] = useFormAction(createGlobalProduct);
  const formRef = useRef<HTMLFormElement>(null);
  const [uploading, setUploading] = useState(false);
  const [clientError, setClientError] = useState("");
  const uploadPaths = useRef<string[]>([]);
  const cjSuppliers = suppliers.filter(supplier => supplier.provider_id === "cj" && supplier.status !== "blocked");
  const aliexpressSuppliers = suppliers.filter(supplier => supplier.provider_id === "aliexpress");

  function applyCjImport(value: CjImportApply) {
    const form = formRef.current;
    if (!form) return;
    const setValue = (name: string, nextValue: string) => {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) field.value = nextValue;
    };
    const product = value.product;
    const baseCost = product.price ?? product.variants.find(variant => variant.price)?.price ?? "";
    const variants = product.variants.filter(variant => value.selectedVariantIds.includes(variant.id)).map(variant => {
      const warehouse = value.warehouses[variant.id];
      return {
        sourceVariantId: variant.id,
        nameAr: value.variantNamesAr[variant.id]?.trim() ?? "",
        nameEn: variant.name,
        sku: variant.sku,
        supplierCost: variant.price ?? baseCost,
        stockQuantity: warehouse?.quantity ?? variant.stock ?? 0,
        isAvailable: warehouse ? warehouse.quantity > 0 : variant.stock !== null && variant.stock > 0,
        sourceWarehouseId: warehouse?.id ?? "",
        sourceWarehouseName: warehouse?.name ?? "",
        sourceWarehouseCountry: warehouse?.countryCode ?? "",
        shippingQuoteVerified: Boolean(value.shippingCosts[variant.id]),
        shippingQuoteMethod: value.shippingCosts[variant.id]?.method ?? "",
        shippingQuoteProof: value.shippingCosts[variant.id]?.proof ?? null,
        ...(value.shippingCosts[variant.id] ? { shippingCost: value.shippingCosts[variant.id].costUsd } : {}),
      };
    });
    setValue("supplier_id", value.supplierId);
    setValue("external_product_id", product.id);
    setValue("name_en", product.name);
    const arabicNameField = form.elements.namedItem("name_ar");
    if (arabicNameField instanceof HTMLInputElement && !arabicNameField.value.trim()) {
      arabicNameField.value = toArabicProductName(product.name);
    }
    setValue("description_en", product.description);
    const arabicDescriptionField = form.elements.namedItem("description_ar");
    if (arabicDescriptionField instanceof HTMLTextAreaElement && !arabicDescriptionField.value.trim()) {
      arabicDescriptionField.value = toArabicProductDescription(product.description);
    }
    setValue("supplier_currency", "USD");
    setValue("fx_rate", value.fxRate);
    setValue("profit_per_piece_usd", value.profitPerPieceUsd);
    setValue("supplier_cost", baseCost);
    setValue("stock_quantity", variants.length && variants.every(variant => variant.stockQuantity >= 0) ? String(variants.reduce((sum, variant) => sum + variant.stockQuantity, 0)) : "0");
    setValue("images", value.imageUrls.join("\n"));
    setValue("variants_json", JSON.stringify(variants, null, 2));
    setValue("original_payload_json", JSON.stringify({ provider: "cj", import_method: "cj_api", product: { pid: product.id } }));
    setClientError("");
  }
  useEffect(() => {
    if (!state) return;
    const paths = uploadPaths.current;
    if (state.ok) uploadPaths.current = [];
    else if (paths.length) {
      uploadPaths.current = [];
      void createClient().storage.from("product-media").remove(paths).then(({ error }) => {
        if (error) console.error("Could not clean up rejected global product images", { count: paths.length, errorName: error.name });
      }).catch((error: unknown) => console.error("Could not clean up rejected global product images", { count: paths.length, errorName: error instanceof Error ? error.name : "unknown" }));
    }
  }, [state]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setClientError("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const imageInput = data.get("images");
    const imageUrls = String(imageInput ?? "").split(/\r?\n|,/).map((value) => value.trim()).filter(Boolean);
    const files = data.getAll("image_files").filter((value): value is File => value instanceof File && value.size > 0);
    if (imageUrls.length + files.length > 12) {
      setClientError("الحد الأقصى 12 صورة. احذف بعض الصور ثم أعد المحاولة.");
      return;
    }
    setUploading(true);
    try {
      for (const file of files) {
        if (file.size > 8 * 1024 * 1024) throw new Error("image_size");
        const uploaded = await uploadImageFile(file, "admin-product");
        uploadPaths.current.push(uploaded.path);
        imageUrls.push(uploaded.url);
      }
      data.delete("image_files");
      data.set("images", imageUrls.join("\n"));
      startTransition(() => action(data));
    } catch (error) {
      if (uploadPaths.current.length) {
        const paths = [...uploadPaths.current];
        uploadPaths.current = [];
        await createClient().storage.from("product-media").remove(paths).catch(() => undefined);
      }
      setClientError(error instanceof Error && error.message === "image_size" ? "حجم الصورة يجب ألا يتجاوز 8 ميغابايت." : "تعذر رفع الصور. تحقق من اتصالك وصلاحية إدارة الكتالوج.");
    } finally {
      setUploading(false);
    }
  }

  return <form ref={formRef} onSubmit={submit} className="flex w-full min-w-0 max-w-full flex-col gap-4 overflow-x-hidden">
    {cjSuppliers.length ? <CjProductImportPanel suppliers={cjSuppliers} categories={categories} onApply={applyCjImport}/> : null}
    {aliexpressSuppliers.length ? <AliExpressProductImport suppliers={aliexpressSuppliers} categories={categories} lists={lists} initialListId={initialListId} initialProductId={initialProductId}/> : null}
    {clientError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm text-orange-900">{clientError}</p> : null}
    {/* Import flows save supplier data for review; publication remains a separate admin action. */}
    <ActionState state={state}/>
  </form>;
}

export function GlobalProductStatusForm({ productId, currentStatus }: { productId: string; currentStatus: string }) {
  const [state, action, pending] = useFormAction(setGlobalProductStatus);
  const transitions: Record<string, { status: string; label: string }[]> = {
    review: [{ status: "approved", label: "اعتماد المنتج" }, { status: "rejected", label: "رفض المنتج" }],
    approved: [{ status: "published", label: "نشر في المتجر" }, { status: "rejected", label: "رفض المنتج" }],
    published: [{ status: "paused", label: "إلغاء النشر والإيقاف" }, { status: "archived", label: "أرشفة" }],
    paused: [{ status: "published", label: "إعادة النشر" }, { status: "archived", label: "أرشفة" }],
    rejected: [{ status: "review", label: "إعادة للمراجعة" }],
    archived: [{ status: "review", label: "إعادة للمراجعة" }],
  };
  const buttons = transitions[currentStatus] ?? [];
  return <div className="grid gap-2">{buttons.map(button=><form key={button.status} action={action}><input type="hidden" name="product_id" value={productId}/><input type="hidden" name="status" value={button.status}/><button disabled={pending} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-50">{button.label}</button></form>)}<ActionState state={state}/></div>;
}

function localizedField(value: unknown, language: "ar" | "en") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const fieldValue = (value as Record<string, unknown>)[language];
  return typeof fieldValue === "string" ? fieldValue : "";
}

export function SyncGlobalSupplierPriceForm({
  productId,
  providerId,
}: {
  productId: string;
  providerId: string;
}) {
  const [state, action, pending] = useFormAction(syncGlobalSupplierPrice);
  return <form action={action} className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-3">
    <input type="hidden" name="product_id" value={productId}/>
    <div>
      <p className="text-xs font-black">مزامنة سعر المورد</p>
      <p className="mt-1 text-[11px] text-[var(--muted)]">تحديث أسعار المورد وإعادة حساب سعر البيع مع الحفاظ على نسبة الربح المضافة.</p>
    </div>
    <button disabled={pending || providerId !== "cj"} className="min-h-10 rounded-lg border border-[var(--brand-orange)] px-3 text-xs font-bold text-[var(--brand-orange)] disabled:cursor-not-allowed disabled:opacity-50">
      {pending ? "جارٍ المزامنة…" : providerId === "cj" ? "مزامنة السعر الآن" : "المزامنة غير متاحة للمورد"}
    </button>
    <div className="w-full"><ActionState state={state}/></div>
  </form>;
}

export function GlobalProductSupplyCostForm({
  productId,
  supplierCost,
  shippingCost,
  fxRate,
  knownFees,
  salePrice,
  landedCost,
  currency,
}: {
  productId: string;
  supplierCost: string | number;
  shippingCost: string | number;
  fxRate: string | number;
  knownFees: string | number;
  salePrice: string | number;
  landedCost: string | number;
  currency: string;
}) {
  const [state, action, pending] = useFormAction(updateGlobalProductSupplyCosts);
  const startingSale = Number(salePrice);
  const startingLanded = Number(landedCost);
  const startingProfitPercent = startingLanded > 0
    ? ((startingSale - startingLanded) / startingLanded * 100).toFixed(4)
    : "0.0000";
  const [fields, setFields] = useState({
    shippingCost: String(shippingCost),
    fxRate: String(fxRate),
    profitPercent: startingProfitPercent,
    salePrice: startingSale.toFixed(2),
  });
  const [priceMode, setPriceMode] = useState<"margin" | "sale_price">("margin");
  const [preview, setPreview] = useState<GlobalSupplyEditPreview | null>({
    landedCostEgp: startingLanded.toFixed(2),
    salePriceEgp: startingSale.toFixed(2),
    expectedProfitEgp: (startingSale - startingLanded).toFixed(2),
    profitPercent: startingProfitPercent,
  });

  function updateFields(
    field: keyof typeof fields,
    value: string,
    editedField: "cost" | "profit" | "sale_price",
  ) {
    const next = { ...fields, [field]: value };
    setFields(next);
    setPriceMode(editedField === "sale_price" ? "sale_price" : "margin");
    try {
      const nextPreview = calculateGlobalSupplyEditPreview({
        supplierProductCost: String(supplierCost),
        internationalShipping: next.shippingCost,
        exchangeRateToEgp: next.fxRate,
        otherCostsEgp: String(knownFees),
        profitPercent: next.profitPercent,
        salePriceEgp: next.salePrice,
        editedField,
      });
      setPreview(nextPreview);
      setFields({
        ...next,
        ...(editedField === "sale_price"
          ? { profitPercent: nextPreview.profitPercent }
          : { salePrice: nextPreview.salePriceEgp }),
      });
    } catch {
      setPreview(null);
    }
  }

  return <form action={action} className="mt-4 grid gap-3 rounded-xl border border-[var(--line)] p-3">
    <input type="hidden" name="product_id" value={productId}/>
    <input type="hidden" name="price_mode" value={priceMode}/>
    <h3 className="font-black">تعديل تكاليف التوريد</h3>
    <p className="text-[11px] leading-5 text-[var(--muted)]">تُحسب التكلفة الواصلة من سعر المورد والشحن وسعر الصرف والرسوم. تغيير التكلفة أو نسبة الربح يحدّث سعر البيع فورًا؛ وتغيير سعر البيع يعيد حساب نسبة الربح. ينطبق ذلك على جميع الخيارات، ولا يُقبل البيع بخسارة دون اعتماد مسجل.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-xs font-bold">تكلفة المنتج من المورد ({currency})<input value={String(supplierCost)} readOnly className="min-h-10 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">الشحن الدولي ({currency})<input name="international_shipping_cost" type="number" min="0" max="9999999999.9999" step="0.0001" value={fields.shippingCost} onChange={event=>updateFields("shippingCost",event.currentTarget.value,"cost")} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">سعر الصرف إلى EGP<input name="fx_rate" type="number" min="0.00000001" max="9999999999.99999999" step="0.00000001" value={fields.fxRate} onChange={event=>updateFields("fxRate",event.currentTarget.value,"cost")} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">نسبة الربح على التكلفة (%)<input name="profit_percent" type="number" min="-99.9999" max="9999.9999" step="0.0001" value={fields.profitPercent} onChange={event=>updateFields("profitPercent",event.currentTarget.value,"profit")} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">سعر البيع للعميل (EGP)<input name="sale_price" type="number" min="0.01" max="9999999999.99" step="0.01" value={fields.salePrice} onChange={event=>updateFields("salePrice",event.currentTarget.value,"sale_price")} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">رسوم أخرى (EGP)<input value={String(knownFees)} readOnly className="min-h-10 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3" dir="ltr"/></label>
    </div>
    <div className="grid gap-2 rounded-lg bg-[var(--surface)] p-3 text-xs sm:grid-cols-3"><p>التكلفة الواصلة الآن<b className="mt-1 block">{preview ? `${Number(preview.landedCostEgp).toFixed(2)} EGP` : "أكمل قيمًا صحيحة"}</b></p><p>الربح المتوقع<b className={`mt-1 block ${Number(preview?.expectedProfitEgp ?? 0) < 0 ? "text-red-700" : "text-[#42620f]"}`}>{preview ? `${Number(preview.expectedProfitEgp).toFixed(2)} EGP` : "—"}</b></p><p>نسبة الربح الحالية<b className="mt-1 block">{preview ? `${preview.profitPercent}%` : "—"}</b></p></div>
    <button disabled={pending || !preview} className="min-h-10 w-fit rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">{pending ? "جارٍ حفظ السعر والتكاليف…" : "حفظ السعر والربح وتكاليف التوريد"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalProductEditForm({
  product,
  categories,
  variants,
  localizedPayload: rawLocalizedPayload,
}: {
  product: {
    id: string;
    name: unknown;
    description: unknown;
    category_id: string | null;
    images: unknown;
    price: number;
    discount_price: number | null;
    global_eta_days_min: number | null;
    global_eta_days_max: number | null;
    global_return_policy: unknown;
  };
  categories: { id: string; name: string }[];
  variants: { id: string; name: unknown }[];
  localizedPayload: unknown;
}) {
  const [state, action, pending] = useFormAction(updateGlobalProductPresentation);
  const [variantNames, setVariantNames] = useState(() => variants.map(variant => ({
    id: variant.id,
    ar: localizedField(variant.name, "ar"),
    en: localizedField(variant.name, "en"),
  })));
  const [specifications, setSpecifications] = useState(() => {
    const payload = rawLocalizedPayload && typeof rawLocalizedPayload === "object" && !Array.isArray(rawLocalizedPayload)
      ? rawLocalizedPayload as Record<string, unknown> : {};
    const rows = Array.isArray(payload.specifications) ? payload.specifications : [];
    return rows.flatMap(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const row = item as Record<string, unknown>;
      const sourceName = String(row.source_name ?? row.name ?? "");
      const sourceValue = String(row.source_value ?? row.value ?? "");
      return sourceName || sourceValue ? [{
        source_name: sourceName,
        source_value: sourceValue,
        name_ar: String(row.name_ar ?? ""),
        value_ar: String(row.value_ar ?? ""),
      }] : [];
    });
  });
  const images = Array.isArray(product.images) ? product.images.filter((image): image is string => typeof image === "string") : [];
  const localizedPayload = rawLocalizedPayload && typeof rawLocalizedPayload === "object" && !Array.isArray(rawLocalizedPayload)
    ? rawLocalizedPayload as Record<string, unknown> : {};
  return <form action={action} className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-4">
    <input type="hidden" name="product_id" value={product.id}/>
    <input type="hidden" name="variant_names_json" value={JSON.stringify(variantNames.map(({ id, ar, en }) => ({ id, name: { ar, en } })))}/>
    <input type="hidden" name="localized_payload_json" value={JSON.stringify({ ...localizedPayload, specifications })}/>
    <h2 className="font-black">تعديل بيانات العرض</h2>
    <p className="text-xs text-[var(--muted)]">سعر المورد محفوظ كما هو. سعر البيع أدناه هو ما يعرضه المتجر، وتُحفظ نسخة تاريخية عند التعديل.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-xs font-bold">الاسم بالعربية<input name="name_ar" defaultValue={localizedField(product.name, "ar")} required maxLength={160} className="min-h-10 rounded-lg border border-[var(--line)] px-3"/></label>
      <label className="grid gap-1 text-xs font-bold">الاسم بالإنجليزية<input name="name_en" defaultValue={localizedField(product.name, "en")} required maxLength={160} className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="auto"/></label>
      <label className="grid gap-1 text-xs font-bold sm:col-span-2">الوصف بالعربية<textarea name="description_ar" defaultValue={localizedField(product.description, "ar")} maxLength={12000} rows={5} className="rounded-lg border border-[var(--line)] p-3"/></label>
      <label className="grid gap-1 text-xs font-bold sm:col-span-2">الوصف بالإنجليزية<textarea name="description_en" defaultValue={localizedField(product.description, "en")} maxLength={12000} rows={5} className="rounded-lg border border-[var(--line)] p-3" dir="auto"/></label>
      <label className="grid gap-1 text-xs font-bold">التصنيف<select name="category_id" defaultValue={product.category_id ?? ""} required className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="">اختر التصنيف</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-bold">سعر البيع (EGP)<input name="sale_price" type="number" min="0.01" step="0.01" defaultValue={product.price} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">سعر الخصم (اختياري)<input name="discount_price" type="number" min="0.01" step="0.01" defaultValue={product.discount_price && product.discount_price > 0 ? product.discount_price : ""} className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold sm:col-span-2">صور العرض، رابط في كل سطر<textarea name="images" defaultValue={images.join("\n")} required rows={4} className="rounded-lg border border-[var(--line)] p-3 text-left text-xs" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">أقل مدة توصيل (يوم)<input name="eta_days_min" type="number" min="0" defaultValue={product.global_eta_days_min ?? 7} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold">أقصى مدة توصيل (يوم)<input name="eta_days_max" type="number" min="0" defaultValue={product.global_eta_days_max ?? 30} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-xs font-bold sm:col-span-2">سياسة الإرجاع بالعربية<textarea name="return_policy_ar" defaultValue={localizedField(product.global_return_policy, "ar")} maxLength={1000} rows={2} className="rounded-lg border border-[var(--line)] p-3"/></label>
      <label className="grid gap-1 text-xs font-bold sm:col-span-2">سياسة الإرجاع بالإنجليزية<textarea name="return_policy_en" defaultValue={localizedField(product.global_return_policy, "en")} maxLength={1000} rows={2} className="rounded-lg border border-[var(--line)] p-3" dir="auto"/></label>
    </div>
    {variantNames.length ? <section className="grid gap-2 rounded-xl bg-[var(--surface)] p-3"><h3 className="text-sm font-black">أسماء خيارات العرض</h3><p className="text-[11px] leading-5 text-[var(--muted)]">تعديل هذه الأسماء يحدّث العرض فقط. معرّفات المورد وSKU والمخزون والأسعار تبقى كما هي.</p>{variantNames.map((variant, index) => <div key={variant.id} className="grid gap-2 rounded-lg bg-white p-2 sm:grid-cols-2"><label className="grid gap-1 text-xs font-bold">الخيار بالعربية<input value={variant.ar} maxLength={120} onChange={event => setVariantNames(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, ar: event.target.value } : item))} className="min-h-9 rounded-lg border border-[var(--line)] px-2"/></label><label className="grid gap-1 text-xs font-bold">الخيار بالإنجليزية<input value={variant.en} maxLength={120} onChange={event => setVariantNames(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, en: event.target.value } : item))} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="auto"/></label></div>)}</section> : null}
    {specifications.length ? <section className="grid gap-2 rounded-xl bg-[var(--surface)] p-3"><h3 className="text-sm font-black">المواصفات وبيانات العرض</h3>{specifications.map((specification, index) => <div key={index} className="grid gap-2 rounded-lg bg-white p-2 sm:grid-cols-2"><div className="text-xs" dir="auto"><b>{specification.source_name || "المواصفة الأصلية"}</b><p>{specification.source_value || "—"}</p></div><div className="grid gap-1"><label className="grid gap-1 text-[10px] font-bold">اسم المواصفة بالعربية<input value={specification.name_ar} onChange={event => setSpecifications(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, name_ar: event.target.value.slice(0, 300) } : item))} maxLength={300} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-xs"/></label><label className="grid gap-1 text-[10px] font-bold">قيمة المواصفة بالعربية<input value={specification.value_ar} onChange={event => setSpecifications(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, value_ar: event.target.value.slice(0, 2000) } : item))} maxLength={2000} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-xs"/></label></div></div>)}</section> : null}
    <button disabled={pending || variantNames.some(variant => !variant.ar.trim() || !variant.en.trim()) || specifications.some(specification => !specification.name_ar.trim() || !specification.value_ar.trim())} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">{pending ? "جارٍ حفظ التعديلات…" : "حفظ بيانات العرض"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalPurchaseReviewForm({ fulfillmentId, providerId, retry = false }: { fulfillmentId: string; providerId: string; retry?: boolean }) {
  const selectedAction = retry ? retryGlobalSupplierOrderSubmission : reviewGlobalPurchase;
  const [state, action, pending] = useFormAction(selectedAction);
  if (retry) {
    return <div className="grid gap-2"><p className="text-xs leading-5 text-[var(--muted)]">لم يُسجل رقم طلب لدى CJ بعد. إعادة المحاولة تستخدم رقم طلب ثابتًا لمنع إنشاء طلب مكرر إذا انتهت مهلة الاتصال.</p><form action={action}><input type="hidden" name="fulfillment_id" value={fulfillmentId}/><button disabled={pending} className="min-h-10 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">{pending ? "جارٍ الإرسال إلى CJ…" : "إعادة إرسال طلب CJ غير المدفوع"}</button></form><ActionState state={state}/></div>;
  }
  return <div className="grid gap-2"><form action={action}><input type="hidden" name="fulfillment_id" value={fulfillmentId}/><input type="hidden" name="decision" value="approve"/><label className="sr-only" htmlFor={`purchase-note-${fulfillmentId}`}>ملاحظة اعتماد الشراء</label><input id={`purchase-note-${fulfillmentId}`} name="note" maxLength={500} placeholder="مرجع موافقة الإدارة" className="mb-2 min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs"/><button disabled={pending} className="min-h-10 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">{providerId === "cj" ? "اعتماد وإنشاء طلب CJ غير مدفوع" : "اعتماد الشراء اليدوي"}</button></form><form action={action}><input type="hidden" name="fulfillment_id" value={fulfillmentId}/><input type="hidden" name="decision" value="cancel"/><input type="hidden" name="note" value="تم إلغاء مسار التوريد يدويًا"/><button disabled={pending} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700">إلغاء التوريد</button></form><ActionState state={state}/></div>;
}

export function ManualGlobalPurchaseForm({ fulfillmentId, providerOrderReference }: { fulfillmentId: string; providerOrderReference?: string | null }) {
  const [state, action, pending] = useFormAction(recordManualGlobalPurchase);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("purchase_document");
    data.delete("purchase_document");
    if (file instanceof File && file.size > 0) {
      if (file.size > 20 * 1024 * 1024) {
        setUploadError("حجم مستند الشراء يجب ألا يتجاوز 20 ميغابايت.");
        return;
      }
      setUploading(true);
      const safeName = `${crypto.randomUUID()}-${file.name.replace(/[^a-z0-9.-]/gi, "_").slice(-120)}`;
      const path = `global-purchase-documents/${fulfillmentId}/${safeName}`;
      const { error } = await createClient().storage.from("global-purchase-documents").upload(path, file, { upsert: false, contentType: file.type });
      setUploading(false);
      if (error) {
        setUploadError("تعذر رفع المستند. تحقق من صلاحيات إدارة التوريد وصلاحية الحاوية.");
        return;
      }
      data.set("document_path", path);
    }
    startTransition(() => action(data));
  }

  return <form ref={formRef} onSubmit={submit} className="grid gap-2 rounded-xl border border-[var(--line)] p-3 sm:grid-cols-2">
    <input type="hidden" name="fulfillment_id" value={fulfillmentId}/>
    <input type="hidden" name="document_path" value=""/>
    <div className="sm:col-span-2"><h3 className="font-black">{providerOrderReference ? "تسجيل دفع طلب CJ والشحنة" : "تسجيل الشراء اليدوي"}</h3>{providerOrderReference ? <p className="mt-1 text-xs text-[var(--muted)]">رقم طلب CJ غير المدفوع: <b dir="ltr">{providerOrderReference}</b>. بعد الدفع في حساب CJ سجّل مرجع الشراء الفعلي أدناه.</p> : null}</div>
    <label className="grid gap-1 text-xs font-bold">رقم طلب المورد<input name="external_purchase_reference" required maxLength={180} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">التكلفة الفعلية للمنتج<input name="actual_cost" type="number" min="0" step="0.01" required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">العملة<input name="currency" defaultValue="USD" maxLength={3} required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left uppercase" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">تاريخ الشراء<input name="purchased_at" type="datetime-local" required className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <label className="grid gap-1 text-xs font-bold sm:col-span-2">مستند الشراء / الفاتورة<input name="purchase_document" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="min-h-10 rounded-lg border border-[var(--line)] p-1"/></label>
    <label className="grid gap-1 text-xs font-bold sm:col-span-2">ملاحظة<input name="note" maxLength={1000} className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <label className="grid gap-1 text-xs font-bold">رقم التتبع<input name="tracking_number" maxLength={180} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">رابط التتبع<input name="tracking_url" type="url" maxLength={1500} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">شركة الشحن<input name="carrier_name" maxLength={120} className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <label className="grid gap-1 text-xs font-bold">موعد التسليم التقديري<input name="estimated_delivery_at" type="datetime-local" className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <label className="grid gap-1 text-xs font-bold">بلد الإرسال (ISO-2)<input name="origin_country" maxLength={2} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left uppercase" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">بلد الوصول (ISO-2)<input name="destination_country" maxLength={2} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left uppercase" dir="ltr"/></label>
    <button disabled={pending || uploading} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white sm:col-span-2">{uploading ? "جارٍ رفع المستند…" : "تسجيل الشراء والشحنة"}</button>
    {uploadError ? <p role="alert" className="text-xs text-red-700 sm:col-span-2">{uploadError}</p> : null}
    <ActionState state={state}/>
  </form>;
}

export function GlobalTrackingForm({ fulfillmentId, currentStatus }: { fulfillmentId: string; currentStatus: string }) {
  const [state, action, pending] = useFormAction(updateGlobalTracking);
  const statusTransitions: Record<string, string[]> = {
    purchase_approved: ["purchased", "failed"], purchased: ["processing", "shipped", "failed"],
    processing: ["shipped", "failed"], shipped: ["in_transit", "delivered", "return_requested", "failed"],
    in_transit: ["delivered", "return_requested", "failed"], delivered: ["return_requested"],
    return_requested: ["returned", "failed"],
  };
  const statusOptions = statusTransitions[currentStatus] ?? [];
  if (!statusOptions.length) return <p className="rounded-lg bg-[var(--surface)] p-3 text-xs text-[var(--muted)]">لا توجد خطوة تالية متاحة لهذه الحالة.</p>;
  return <form action={action} className="grid gap-2 sm:grid-cols-2">
    <input type="hidden" name="fulfillment_id" value={fulfillmentId}/>
    <label className="grid gap-1 text-xs font-bold">الحالة<select name="status" className="min-h-10 rounded-lg border border-[var(--line)] px-2">{statusOptions.map(status=><option key={status} value={status}>{status}</option>)}</select></label>
    <label className="grid gap-1 text-xs font-bold">رقم التتبع<input name="tracking_number" maxLength={180} defaultValue="" className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">رابط الناقل<input name="tracking_url" type="url" maxLength={1500} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">ملاحظة الحدث<input name="description" maxLength={500} className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <button disabled={pending} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white sm:col-span-2">{pending ? "جارٍ الحفظ…" : "حفظ حدث الشحنة الدولية"}</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalFinancialEntryForm({ fulfillmentId, currency = "USD" }: { fulfillmentId: string; currency?: string }) {
  const [state, action, pending] = useFormAction(recordGlobalFinancialEntry);
  const formRef = useRef<HTMLFormElement>(null);
  const idempotencyRef = useRef("");
  useEffect(() => {
    if (state?.ok) idempotencyRef.current = "";
    if (!idempotencyRef.current) idempotencyRef.current = crypto.randomUUID();
    const input = formRef.current?.elements.namedItem("idempotency_key");
    if (input instanceof HTMLInputElement) input.value = idempotencyRef.current;
  }, [state]);
  return <form ref={formRef} action={action} onSubmit={(event) => {
    if (!idempotencyRef.current) idempotencyRef.current = crypto.randomUUID();
    const input = event.currentTarget.elements.namedItem("idempotency_key");
    if (input instanceof HTMLInputElement) input.value = idempotencyRef.current;
  }} className="grid gap-2 sm:grid-cols-3">
    <input type="hidden" name="fulfillment_id" value={fulfillmentId}/>
    <input type="hidden" name="idempotency_key" defaultValue=""/>
    <label className="grid gap-1 text-xs font-bold">نوع القيد<select name="entry_type" className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="supplier_cost">تكلفة المورد</option><option value="international_shipping">الشحن الدولي</option><option value="actual_fee">رسوم فعلية</option><option value="refund">استرداد</option></select></label>
    <label className="grid gap-1 text-xs font-bold">المبلغ<input name="amount" type="number" min="0.0001" step="0.0001" required className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">العملة<input name="currency" defaultValue={currency} maxLength={3} required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-left uppercase" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">سعر الصرف إلى EGP<input name="fx_rate" type="number" min="0.00000001" step="0.00000001" required className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
    <label className="grid gap-1 text-xs font-bold">مرجع المستند<input name="reference" maxLength={160} className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <label className="grid gap-1 text-xs font-bold">ملاحظة<input name="notes" maxLength={500} className="min-h-10 rounded-lg border border-[var(--line)] px-2"/></label>
    <button disabled={pending} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold sm:col-span-3">تسجيل قيد فعلي</button>
    <ActionState state={state}/>
  </form>;
}

export function GlobalJobRetryForm({ jobId }: { jobId: string }) {
  const [state, action, pending] = useFormAction(retryGlobalJob);
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="job_id" value={jobId}/>
    <button disabled={pending} className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{pending ? "جارٍ إعادة المهمة…" : "إعادة المهمة"}</button>
    <ActionState state={state}/>
  </form>;
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="grid min-w-0 gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[0_8px_30px_rgba(36,39,43,.04)] sm:p-5"><h2 className="text-base font-black sm:text-lg">{title}</h2><div className="min-w-0">{children}</div></section>;
}
