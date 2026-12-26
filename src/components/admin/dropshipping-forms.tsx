"use client";

import { useActionState, useEffect, useRef, useState, startTransition, useTransition } from "react";
import type { ReactNode } from "react";
import {
  createGlobalProduct, createGlobalSupplier, recordGlobalFinancialEntry, saveGlobalPriceRule,
  reviewGlobalPurchase, saveGlobalProviderCredentials, setGlobalProductStatus,
  updateGlobalTracking, retryGlobalJob, setGlobalSupplierStatus,
} from "@/app/admin/dropshipping/actions";
import { createClient } from "@/lib/supabase/browser";
import { uploadImageFile } from "@/lib/media/upload-image-client";
import { copyCjProductImages, getCjShippingQuote, loadCjProductImportDetail, refreshCjVariantInventory, removeCjProviderCredentials, searchCjCatalog, testCjProviderConnection } from "@/app/admin/dropshipping/cj-actions";
import type { CjProductImportDetail } from "@/lib/integrations/suppliers/cj/normalize";
import type { CjProductSearchResult } from "@/app/admin/dropshipping/cj-actions";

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
      : <textarea id={`credentials-${providerId}`} name="credentials_json" required minLength={2} maxLength={8000} rows={3} autoComplete="off" spellCheck={false} placeholder='{"client_id":"…","client_secret":"…"}' className="min-h-24 rounded-xl border border-[var(--line)] bg-white p-3 text-left text-xs" dir="ltr"/>}
    <input type="hidden" name="provider_id" value={providerId}/>
    <button disabled={pending} className="min-h-10 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-60">{pending ? "جارٍ التشفير والحفظ…" : `حفظ ربط ${providerName}`}</button>
    <p className="text-xs leading-5 text-[var(--muted)]">يُخزن ciphertext خادميًا ولا يُعاد إلى المتصفح. في CJ أدخل API Key من My CJ → Authorization → API؛ حالة الاتصال تتطلب اختبارًا فعليًا.</p>
    <ActionState state={state}/>
  </form>;
}

export function ProviderConnectionActions({ providerId }: { providerId: string }) {
  const [testState, testAction, testing] = useFormAction(testCjProviderConnection);
  const [removeState, removeAction, removing] = useFormAction(removeCjProviderCredentials);
  if (providerId !== "cj") return null;
  return <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <form action={testAction}><button disabled={testing} className="min-h-10 w-full rounded-xl border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-60">{testing ? "جارٍ اختبار الاتصال الفعلي…" : "اختبار اتصال CJ"}</button><ActionState state={testState}/></form>
    <form action={removeAction}><button disabled={removing} className="min-h-10 w-full rounded-xl border border-red-200 px-3 text-xs font-bold text-red-700 disabled:opacity-60">{removing ? "جارٍ فصل الربط…" : "حذف الربط المحلي"}</button><ActionState state={removeState}/></form>
  </div>;
}

type CjImportApply = {
  supplierId: string;
  product: CjProductImportDetail;
  variantNamesAr: Record<string, string>;
  imageUrls: string[];
  warehouses: Record<string, { id: string; name: string; countryCode: string; quantity: number }>;
  shippingCosts: Record<string, { costUsd: string; eta: string; method: string; proof: { originCountry: string; destinationCountry: string; variantId: string; method: string; costUsd: string; expiresAt: number; signature: string } }>;
};

function CjProductImportPanel({ suppliers, onApply }: { suppliers: { id: string; display_name: string }[]; onApply: (value: CjImportApply) => void }) {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [keyword, setKeyword] = useState("");
  const [products, setProducts] = useState<CjProductSearchResult[]>([]);
  const [detail, setDetail] = useState<CjProductImportDetail | null>(null);
  const [arabicNames, setArabicNames] = useState<Record<string, string>>({});
  const [images, setImages] = useState<string[]>([]);
  const [selectedWarehouses, setSelectedWarehouses] = useState<CjImportApply["warehouses"]>({});
  const [shippingCosts, setShippingCosts] = useState<CjImportApply["shippingCosts"]>({});
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  const canApply = Boolean(detail && supplierId && detail.variants.length > 0 && detail.variants.every(variant =>
    arabicNames[variant.id]?.trim() && variant.stock !== null && (variant.stock === 0 || (Boolean(selectedWarehouses[variant.id]?.id) && Boolean(shippingCosts[variant.id])))));

  async function search() {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await searchCjCatalog(keyword, 1);
      setMessage(result.message);
      setProducts(result.products ?? []);
      setDetail(null);
    })(); });
  }

  async function openDetail(product: CjProductSearchResult) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await loadCjProductImportDetail(product.id);
      setMessage(result.message);
      if (result.product) {
        setDetail(result.product);
        setArabicNames({});
        setImages([]);
        const initialWarehouses: CjImportApply["warehouses"] = {};
        for (const variant of result.product.variants) {
          const warehouse = variant.warehouses.find(item => item.id && item.quantity > 0) ?? variant.warehouses.find(item => item.id);
          if (warehouse?.id) initialWarehouses[variant.id] = { ...warehouse, id: warehouse.id };
        }
        setSelectedWarehouses(initialWarehouses);
        setShippingCosts({});
      }
    })(); });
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
      const result = await getCjShippingQuote({ originCountry: origin, destinationCountry: "EG", variantId: variant.id, quantity: 1 });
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

  return <section className="grid gap-3 rounded-2xl border border-[#f3d6b7] bg-[#fffaf5] p-4 sm:col-span-2">
    <div><h2 className="font-black">استيراد فعلي من CJ</h2><p className="mt-1 text-xs leading-6 text-[var(--muted)]">يجلب البحث والتفاصيل والخيارات عبر API الرسمي. راجع البيانات، وأدخل ترجمة عربية لكل خيار، ثم أرسل المنتج للمراجعة اليدوية. لا يُنشر تلقائيًا.</p></div>
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
      <label className="grid gap-1 text-xs font-bold">مورد CJ<select value={supplierId} onChange={event => setSupplierId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2">{suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.display_name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-bold">اسم المنتج أو SKU<input value={keyword} onChange={event => setKeyword(event.target.value)} maxLength={200} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-3" dir="auto"/></label>
      <button type="button" disabled={busy || !supplierId} onClick={() => void search()} className="self-end rounded-lg bg-[var(--brand-orange)] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-60">{busy ? "جارٍ الاتصال…" : "بحث في CJ"}</button>
    </div>
    {message ? <p role="status" className="rounded-lg bg-white p-3 text-xs leading-5">{message}</p> : null}
    {products.length ? <div className="grid max-h-72 gap-2 overflow-y-auto">{products.map(product => <article key={product.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-white p-3 text-xs"><div className="min-w-0"><p className="font-bold">{product.name}</p><p className="mt-1 text-[var(--muted)]" dir="ltr">{product.id} · {product.sku || "بدون SKU"} · {product.price ? `${product.price} USD` : "السعر غير متاح"}</p></div><button type="button" disabled={busy} onClick={() => void openDetail(product)} className="min-h-9 rounded-lg border border-[var(--line)] px-3 font-bold">تفاصيل واستيراد</button></article>)}</div> : null}
    {detail ? <div className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-bold">{detail.name}</p><p className="mt-1 text-[11px] text-[var(--muted)]" dir="ltr">{detail.id} · {detail.sku} · السعر المصدر {detail.price ?? "غير متاح"} USD</p><p className="mt-1 text-[11px] text-[var(--muted)]">{detail.category || "دون تصنيف مصدر"} · {detail.variants.length} خيارًا</p></div><button type="button" disabled={busy || !detail.images.length} onClick={() => void copyImages()} className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">{images.length ? `نُسخت ${images.length} صورة` : "نسخ صور CJ إلى التخزين"}</button></div>
      {detail.description ? <p className="max-h-24 overflow-auto rounded-lg bg-[var(--surface)] p-2 text-xs leading-5" dir="auto">{detail.description}</p> : <p className="text-xs text-[var(--muted)]">وصف المصدر غير متاح.</p>}
      {detail.images.length ? <p className="text-[11px] text-[var(--muted)]">صور المصدر: {detail.images.length}. تُنسخ عبر الخادم من نطاق CJ المسموح فقط.</p> : null}
      {detail.variants.length ? <div className="grid max-h-80 gap-2 overflow-auto">{detail.variants.map(variant => {
        const selected = selectedWarehouses[variant.id];
        return <div key={variant.id} className="grid gap-2 rounded-lg border border-[var(--line)] p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(10rem,auto)] sm:items-end">
          <div className="min-w-0 text-[11px]"><p className="font-bold" dir="auto">{variant.name}</p><p className="mt-1 text-[var(--muted)]" dir="ltr">{variant.id} · {variant.sku} · {variant.price ?? "—"} USD · مخزون المصدر: {variant.stock ?? "غير متاح"}</p><p className="mt-1 text-[var(--muted)]">المستودع المختار: {selected ? `${selected.name} (${selected.countryCode}) · ${selected.quantity}` : "حدّث المخزون لاختيار مستودع"}</p>{shippingCosts[variant.id] ? <p className="mt-1 font-bold text-[#42620f]">{shippingCosts[variant.id].method || "شحن CJ"}: {shippingCosts[variant.id].costUsd} USD · {shippingCosts[variant.id].eta || "موعد غير محدد"}</p> : null}</div>
          <div className="grid gap-2"><label className="grid gap-1 text-[11px] font-bold">اسم الخيار بالعربية<input value={arabicNames[variant.id] ?? ""} onChange={event => setArabicNames(current => ({ ...current, [variant.id]: event.target.value.slice(0, 120) }))} className="min-h-9 rounded-lg border border-[var(--line)] px-2"/></label><label className="grid gap-1 text-[11px] font-bold">مستودع المصدر<select value={selected?.id ?? ""} onChange={event => { const warehouse = variant.warehouses.find(row => row.id === event.target.value); if (warehouse?.id) { const selectedWarehouse = { ...warehouse, id: warehouse.id }; setSelectedWarehouses(current => ({ ...current, [variant.id]: selectedWarehouse })); setShippingCosts(current => { const next = { ...current }; delete next[variant.id]; return next; }); } }} className="min-h-9 rounded-lg border border-[var(--line)] px-2"><option value="">حدّث المخزون أولًا</option>{variant.warehouses.filter(warehouse => warehouse.id).map(warehouse => <option key={warehouse.id} value={warehouse.id!}>{warehouse.name} · {warehouse.countryCode} · {warehouse.quantity}</option>)}</select></label></div>
          <div className="grid gap-1"><button type="button" disabled={busy} onClick={() => void refreshInventory(variant)} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold disabled:opacity-50">تحديث المخزون</button><button type="button" disabled={busy || !selected?.id} onClick={() => void quoteShipping(variant)} className="min-h-9 rounded-lg border border-[var(--line)] px-2 text-[11px] font-bold disabled:opacity-50">تقدير الشحن المبسط إلى مصر</button></div>
        </div>;
      })}</div> : <p className="text-xs text-[var(--muted)]">لم تُرجع CJ خيارات للمنتج. لا تُنشئ خيارًا افتراضيًا وهميًا.</p>}
      <p className="text-[11px] leading-5 text-[var(--muted)]">يلزم تحديث مخزون API وترجمة كل خيار، مع تقدير شحن مبسط من CJ لكل خيار متاح، قبل نقل بيانات المنتج. خيار المخزون الصفري لا يحتاج عرض شحن. التكلفة النهائية قد تختلف عند تأكيد الشحنة.</p>
      <button type="button" disabled={!canApply || busy} onClick={() => detail && onApply({ supplierId, product: detail, variantNamesAr: arabicNames, imageUrls: images, warehouses: selectedWarehouses, shippingCosts })} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">{canApply ? "نقل البيانات إلى نموذج المراجعة" : "أكمل المخزون والترجمة وعروض الشحن المطلوبة"}</button>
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

export function GlobalProductForm({ suppliers, categories }: { suppliers: { id: string; provider_id: string; display_name: string; status: string }[]; categories: { id: string; name: string }[] }) {
  const [state, action, pending] = useFormAction(createGlobalProduct);
  const formRef = useRef<HTMLFormElement>(null);
  const [uploading, setUploading] = useState(false);
  const [clientError, setClientError] = useState("");
  const uploadPaths = useRef<string[]>([]);
  const cjSuppliers = suppliers.filter(supplier => supplier.provider_id === "cj" && supplier.status !== "blocked");

  function applyCjImport(value: CjImportApply) {
    const form = formRef.current;
    if (!form) return;
    const setValue = (name: string, nextValue: string) => {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) field.value = nextValue;
    };
    const product = value.product;
    const baseCost = product.price ?? product.variants.find(variant => variant.price)?.price ?? "";
    const variants = product.variants.map(variant => {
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
    setValue("description_en", product.description);
    setValue("supplier_currency", "USD");
    setValue("supplier_cost", baseCost);
    setValue("stock_quantity", variants.length && variants.every(variant => variant.stockQuantity >= 0) ? String(variants.reduce((sum, variant) => sum + variant.stockQuantity, 0)) : "0");
    setValue("images", value.imageUrls.join("\n"));
    setValue("variants_json", JSON.stringify(variants, null, 2));
    setValue("original_payload_json", JSON.stringify({ provider: "cj", import_method: "cj_api", product: { pid: product.id, name: product.name, sku: product.sku, description: product.description, price: product.price, weightGrams: product.weightGrams, category: product.category, images: product.images, properties: product.properties }, variants: product.variants }, null, 2));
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

  return <form ref={formRef} onSubmit={submit} className="grid gap-4">
    {cjSuppliers.length ? <CjProductImportPanel suppliers={cjSuppliers} onApply={applyCjImport}/> : null}
    {clientError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm text-orange-900">{clientError}</p> : null}
    <section className="grid gap-3 rounded-2xl border border-[var(--line)] p-4 sm:grid-cols-2"><h2 className="font-black sm:col-span-2">المصدر والتصنيف</h2>
      <label className="grid gap-1 text-sm font-bold">المورد<select name="supplier_id" required className="min-h-11 rounded-xl border border-[var(--line)] px-3">{suppliers.filter(s=>s.status !== "blocked").map(s=><option key={s.id} value={s.id} data-provider={s.provider_id}>{s.display_name} · {s.provider_id}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-bold">معرّف المنتج لدى المصدر<input name="external_product_id" required maxLength={200} className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-left" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">التصنيف<select name="category_id" className="min-h-11 rounded-xl border border-[var(--line)] px-3"><option value="">بدون تصنيف</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-bold">رابط المصدر<input name="source_url" type="url" maxLength={1200} placeholder="https://…" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-left" dir="ltr"/></label>
      <p className="text-xs leading-5 text-[var(--muted)] sm:col-span-2">استيراد هذه النسخة يدوي من بيانات مسموح بها. لا يجري اتصالًا بواجهة المورد ولا يثبت توافق API.</p>
    </section>
    <section className="grid gap-3 rounded-2xl border border-[var(--line)] p-4 sm:grid-cols-2"><h2 className="font-black sm:col-span-2">بيانات العرض العربية والإنجليزية</h2>
      <label className="grid gap-1 text-sm font-bold">الاسم بالعربية<input name="name_ar" required minLength={2} maxLength={160} className="min-h-11 rounded-xl border border-[var(--line)] px-3"/></label>
      <label className="grid gap-1 text-sm font-bold">الاسم بالإنجليزية<input name="name_en" maxLength={160} className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">الوصف بالعربية<textarea name="description_ar" rows={4} maxLength={4000} className="rounded-xl border border-[var(--line)] p-3"/></label>
      <label className="grid gap-1 text-sm font-bold">الوصف بالإنجليزية<textarea name="description_en" rows={4} maxLength={4000} className="rounded-xl border border-[var(--line)] p-3 text-left" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold sm:col-span-2">رفع صور المنتج<input name="image_files" type="file" accept="image/jpeg,image/png,image/webp" multiple className="min-h-12 rounded-xl border border-[var(--line)] p-2 text-sm"/><span className="text-xs font-normal leading-5 text-[var(--muted)]">حتى 12 صورة. تُفحص وتُحسن ثم تحفظ في مساحة صور المنتجات بإذن الكتالوج.</span></label>
      <label className="grid gap-1 text-sm font-bold sm:col-span-2">روابط صور موجودة في مساحة product-media<textarea name="images" rows={3} placeholder="https://…supabase.co/storage/v1/object/public/product-media/admin/products/…" className="rounded-xl border border-[var(--line)] p-3 text-left" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold sm:col-span-2">بيانات المصدر الأصلية بصيغة JSON<textarea name="original_payload_json" rows={4} placeholder="{}" className="rounded-xl border border-[var(--line)] p-3 text-left text-xs" dir="ltr"/></label>
    </section>
    <section className="grid gap-3 rounded-2xl border border-[var(--line)] p-4 sm:grid-cols-3"><h2 className="font-black sm:col-span-3">التكلفة والتسعير (جنيه مصري)</h2>
      <label className="grid gap-1 text-sm font-bold">عملة المورد<input name="supplier_currency" defaultValue="USD" required maxLength={3} pattern="[A-Za-z]{3}" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-left uppercase" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">تكلفة المنتج لدى المورد<input name="supplier_cost" type="number" min="0" step="0.0001" required className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">الشحن الدولي بعملة المورد<input name="international_shipping_cost" type="number" min="0" step="0.0001" defaultValue="0" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">سعر التحويل إلى EGP<input name="fx_rate" type="number" min="0.00000001" step="0.00000001" required className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">الرسوم المعروفة بالجنيه<input name="known_fees" type="number" min="0" step="0.0001" defaultValue="0" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">هامش الربح (%)<input name="margin_percent" type="number" min="0" step="0.01" defaultValue="0" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">سعر بيع يدوي اختياري<input name="manual_selling_price" type="number" min="0" step="0.01" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">المخزون<input name="stock_quantity" type="number" min="0" step="1" required defaultValue="0" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">خيارات وأسعار متعددة (JSON)<textarea name="variants_json" rows={3} placeholder='[{"name_ar":"مقاس كبير","stock_quantity":5}]' className="rounded-xl border border-[var(--line)] p-3 text-xs" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">أقل مدة متوقعة (يوم)<input name="eta_days_min" type="number" min="0" step="1" required defaultValue="7" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">أعلى مدة متوقعة (يوم)<input name="eta_days_max" type="number" min="0" step="1" required defaultValue="30" className="min-h-11 rounded-xl border border-[var(--line)] px-3" dir="ltr"/></label>
      <label className="grid gap-1 text-sm font-bold">سياسة الإرجاع بالعربية<textarea name="return_policy_ar" rows={2} maxLength={1000} className="rounded-xl border border-[var(--line)] p-3"/></label>
      <label className="grid gap-1 text-sm font-bold">سياسة الإرجاع بالإنجليزية<textarea name="return_policy_en" rows={2} maxLength={1000} className="rounded-xl border border-[var(--line)] p-3 text-left" dir="ltr"/></label>
      <label className="flex items-center gap-2 text-sm sm:col-span-3"><input name="allow_loss" type="checkbox"/>السماح بسعر دون التكلفة الواصلة (قرار إداري موثق)</label>
    </section>
    <ActionState state={state}/>
    {<label className="grid gap-1 text-sm font-bold sm:col-span-3">سبب توثيق السماح بالخسارة<textarea name="loss_approval_note" rows={2} maxLength={500} className="rounded-xl border border-[var(--line)] p-3 font-normal"/><span className="text-xs font-normal text-[var(--muted)]">مطلوب فقط عند تفعيل السماح بالخسارة في المنتج أو قاعدة التسعير.</span></label>}
    <button disabled={pending || uploading || suppliers.length === 0} className="min-h-12 rounded-xl bg-[var(--brand-orange)] px-5 font-extrabold text-white disabled:opacity-60">{uploading ? "جارٍ رفع صور المنتج…" : pending ? "جارٍ حفظ بيانات المصدر وحساب السعر…" : "حفظ للمراجعة"}</button>
  </form>;
}

export function GlobalProductStatusForm({ productId, currentStatus }: { productId: string; currentStatus: string }) {
  const [state, action, pending] = useFormAction(setGlobalProductStatus);
  const buttons: { status: string; label: string }[] = currentStatus === "published"
    ? [{ status: "paused", label: "إيقاف المنتج" }, { status: "archived", label: "أرشفة" }]
    : [{ status: "published", label: "اعتماد ونشر" }, { status: "review", label: "إعادته للمراجعة" }];
  return <div className="grid gap-2">{buttons.map(button=><form key={button.status} action={action}><input type="hidden" name="product_id" value={productId}/><input type="hidden" name="status" value={button.status}/><button disabled={pending} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold disabled:opacity-50">{button.label}</button></form>)}<ActionState state={state}/></div>;
}

export function GlobalPurchaseReviewForm({ fulfillmentId }: { fulfillmentId: string }) {
  const [state, action, pending] = useFormAction(reviewGlobalPurchase);
  return <div className="grid gap-2"><form action={action}><input type="hidden" name="fulfillment_id" value={fulfillmentId}/><input type="hidden" name="decision" value="approve"/><label className="sr-only" htmlFor={`purchase-note-${fulfillmentId}`}>ملاحظة اعتماد الشراء</label><input id={`purchase-note-${fulfillmentId}`} name="note" maxLength={500} placeholder="مرجع موافقة الإدارة" className="mb-2 min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs"/><button disabled={pending} className="min-h-10 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">اعتماد شراء يدوي</button></form><form action={action}><input type="hidden" name="fulfillment_id" value={fulfillmentId}/><input type="hidden" name="decision" value="cancel"/><input type="hidden" name="note" value="تم إلغاء مسار التوريد يدويًا"/><button disabled={pending} className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700">إلغاء التوريد</button></form><ActionState state={state}/></div>;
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
  return <section className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4 sm:p-5"><h2 className="text-lg font-black">{title}</h2>{children}</section>;
}
