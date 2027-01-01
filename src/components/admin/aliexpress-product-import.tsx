"use client";

import { useState, useTransition } from "react";
import { createGlobalProduct, recordGlobalProductImportFailure } from "@/app/admin/dropshipping/actions";
import { copyAliExpressProductImages, loadAliExpressProductDetail, searchAliExpressCatalog, translateAliExpressProductContent } from "@/app/admin/dropshipping/aliexpress-actions";
import { calculateGlobalSellingPrice } from "@/lib/dropshipping/pricing";
import type { AliExpressProduct } from "@/lib/integrations/aliexpress/normalize";
import { ALIEXPRESS_PRODUCT_SORTS, type AliExpressProductSort } from "@/lib/integrations/aliexpress/schemas";
import { Search, Store } from "lucide-react";

type Supplier = { id: string; display_name: string; status: string };
type Category = { id: string; name: string };
type ImportList = { id: string; name: string; product_count: number };
type LocalizedSpecification = { source_name: string; source_value: string; name_ar: string; value_ar: string };
const productSortLabels: Record<AliExpressProductSort, string> = {
  "orders,desc": "الأكثر مبيعًا",
  "min_price,asc": "الأقل سعرًا",
  "min_price,desc": "الأعلى سعرًا",
  "orders,asc": "الأقل مبيعًا",
  "comments,desc": "الأكثر تعليقًا",
  "comments,asc": "الأقل تعليقًا",
};

export function AliExpressProductImport({ suppliers, categories, lists, initialListId = "", initialProductId = "" }: { suppliers: Supplier[]; categories: Category[]; lists: ImportList[]; initialListId?: string; initialProductId?: string }) {
  const activeSuppliers = suppliers.filter(supplier => supplier.status === "active");
  const [supplierId, setSupplierId] = useState("");
  const [keyword, setKeyword] = useState(initialProductId);
  const [sortBy, setSortBy] = useState<AliExpressProductSort>("orders,desc");
  const [results, setResults] = useState<AliExpressProduct[]>([]);
  const [detail, setDetail] = useState<AliExpressProduct | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [listId, setListId] = useState(() => lists.some(list => list.id === initialListId) ? initialListId : "");
  const [variantNames, setVariantNames] = useState<Array<{ id: string; sourceName: string; nameAr: string }>>([]);
  const [specifications, setSpecifications] = useState<LocalizedSpecification[]>([]);
  const [translationStatus, setTranslationStatus] = useState<"needs_review" | "complete">("needs_review");
  const [translationProvider, setTranslationProvider] = useState("");
  const [detectedLanguages, setDetectedLanguages] = useState<string[]>([]);
  const [fxRate, setFxRate] = useState("");
  const [supplierCurrency, setSupplierCurrency] = useState("");
  const [margin, setMargin] = useState("25");
  const [otherCosts, setOtherCosts] = useState("0");
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  const [page, setPage] = useState(1);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);

  const previewVariant = detail?.variants
    .filter(variant => variant.stock === null || variant.stock > 0)
    .sort((left, right) => Number(left.price ?? detail.price) - Number(right.price ?? detail.price))
    .find(variant => variant.price === detail?.price);
  const shippingCost = detail?.variants.length
    ? previewVariant?.shippingOptions?.[0]?.shippingCost ?? ""
    : detail?.shippingOptions?.[0]?.shippingCost ?? "";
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
  const hasArabicText = (value: string) => /[\u0600-\u06ff]/u.test(value);
  const translationComplete = translationStatus === "complete"
    || Boolean(detail && nameAr.trim() && hasArabicText(nameAr)
      && (!detail.description || hasArabicText(descriptionAr))
      && variantNames.every(variant => hasArabicText(variant.nameAr))
      && specifications.every(specification => hasArabicText(specification.name_ar) && hasArabicText(specification.value_ar)));

  async function search(nextPage = 1, nextSortBy = sortBy) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await searchAliExpressCatalog(keyword, nextPage, nextSortBy);
      setMessage(result.message);
      setResults(result.products ?? []);
      setSelectedProductIds([]);
      setPage(nextPage);
      setDetail(null);
      setImages([]);
      setVariantNames([]);
      setSpecifications([]);
    })(); });
  }

  async function openDetail(product: AliExpressProduct) {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await loadAliExpressProductDetail(product.id);
      setMessage(result.message);
      if (!result.product) return;
      setDetail(result.product);
      // Keep a reviewable draft even when the translation provider is unavailable.
      // The supplier text remains separately preserved and this fallback is never
      // marked complete or published by the import flow.
      setNameAr(result.product.name);
      setDescriptionAr(result.product.description);
      setSupplierCurrency(result.product.currency);
      if (result.product.currency === "EGP") setFxRate("1");
      setImages([]);
      setVariantNames(result.product.variants.map(variant => ({ id: variant.id, sourceName: variant.name, nameAr: variant.name })));
      setSpecifications(result.product.specifications.map(specification => ({ source_name: specification.name, source_value: specification.value, name_ar: specification.name, value_ar: specification.value })));
      setTranslationStatus("needs_review");
      setTranslationProvider("");
      setDetectedLanguages([]);
      const translated = await translateAliExpressProductContent(result.product);
      if (translated.ok && translated.translation) {
        setNameAr(translated.translation.title);
        setDescriptionAr(translated.translation.description);
        setVariantNames(translated.translation.variants.map(variant => ({
          id: variant.id,
          sourceName: result.product!.variants.find(source => source.id === variant.id)?.name ?? "",
          nameAr: variant.name,
        })));
        setSpecifications(translated.translation.specifications);
        const complete = Boolean(
          translated.translation.title
          && hasArabicText(translated.translation.title)
          && (!result.product.description || (translated.translation.description && hasArabicText(translated.translation.description)))
          && translated.translation.variants.every(variant => hasArabicText(variant.name))
          && translated.translation.specifications.every(specification => hasArabicText(specification.name_ar) && hasArabicText(specification.value_ar))
        );
        setTranslationStatus(complete ? "complete" : "needs_review");
        setTranslationProvider(complete ? "DeepL" : "");
        setDetectedLanguages(translated.translation.detectedLanguages);
        setMessage(translated.message);
      } else {
        setMessage(translated.message);
      }
    })(); });
  }

  async function copyImages() {
    if (!detail) return;
    const result = await copyAliExpressProductImages(detail.images);
    setMessage(result.message);
    if (result.ok) setImages(result.urls ?? []);
  }

  async function importProduct() {
    const hasShippingQuotes = detail?.variants.length
      ? detail.variants.filter(variant => (variant.stock ?? 0) > 0).every(variant => Boolean(variant.shippingOptions?.length))
      : Boolean(detail?.shippingOptions?.length);
    const hasKnownStock = detail?.variants.length
      ? detail.variants.every(variant => variant.stock !== null)
      : detail?.stock !== null;
    const hasKnownPrices = detail?.variants.length
      ? detail.variants.every(variant => variant.price !== null && Number(variant.price) > 0)
      : Boolean(detail?.price && Number(detail.price) > 0);
    if (!detail || !supplierId || !categoryId || !images.length || !preview || !hasShippingQuotes || !hasKnownStock || !hasKnownPrices || !/^[A-Z]{3}$/.test(supplierCurrency)) {
      setMessage("تعذر التحقق من سعر كل خيار أو المخزون أو عرض الشحن؛ لا يمكن حفظ المنتج قبل توفر بيانات المورد المؤكدة.");
      return;
    }
    const variants = detail.variants.map(variant => ({
      sourceVariantId: variant.id,
      nameAr: variantNames.find(item => item.id === variant.id)?.nameAr.trim() ?? "",
      nameEn: variant.name,
      sku: variant.sku,
      supplierCost: variant.price ?? detail.price,
      shippingCost: variant.shippingOptions?.[0]?.shippingCost ?? "0",
      shippingQuoteCode: variant.shippingOptions?.[0]?.code ?? "",
      stockQuantity: variant.stock ?? 0,
      isAvailable: (variant.stock ?? 0) > 0,
    }));
    const stock = variants.length
      ? variants.reduce((sum, variant) => sum + variant.stockQuantity, 0)
      : detail.stock ?? 0;
    const data = new FormData();
    data.set("supplier_id", supplierId);
    data.set("import_list_id", listId);
    data.set("external_product_id", detail.id);
    data.set("name_ar", nameAr.trim());
    data.set("name_en", detail.name);
    data.set("description_ar", descriptionAr.trim());
    data.set("description_en", detail.description);
    data.set("translation_status", translationComplete ? "complete" : "needs_review");
    data.set("localized_payload_json", JSON.stringify({
      provider: translationProvider,
      source_language: detectedLanguages.length ? detectedLanguages : "auto",
      specifications,
      translated_at: translationStatus === "complete" ? new Date().toISOString() : null,
    }));
    data.set("source_url", detail.url ?? "");
    data.set("supplier_currency", supplierCurrency);
    data.set("supplier_cost", detail.price ?? "");
    data.set("international_shipping_cost", shippingCost);
    data.set("shipping_quote_code", detail.variants.length ? previewVariant?.shippingOptions?.[0]?.code ?? "" : detail.shippingOptions?.[0]?.code ?? "");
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

  function toggleSelectedProduct(productId: string) {
    setSelectedProductIds(current => current.includes(productId)
      ? current.filter(id => id !== productId)
      : [...current, productId]);
  }

  async function importSelectedProducts() {
    const selected = results.filter(product => selectedProductIds.includes(product.id));
    if (!selected.length || !supplierId || !listId || !categoryId) {
      setMessage("اختر منتجات وموردًا وقائمة وتصنيفًا قبل بدء الدفعة.");
      return;
    }
    startTransition(() => { void (async () => {
      const startedAt = Date.now();
      const failures: string[] = [];
      const reviewNotes: string[] = [];
      const reportFailures: string[] = [];
      let imported = 0;
      let duplicates = 0;
      let needsReview = 0;
      const recordFailure = async (productId: string, code: string) => {
        const result = await recordGlobalProductImportFailure(listId, productId, code);
        if (!result.ok) reportFailures.push(`${productId}: تعذر حفظ تقرير الفشل`);
      };
      for (const searchProduct of selected) {
        try {
          const detailResult = await loadAliExpressProductDetail(searchProduct.id);
          const product = detailResult.product;
          if (!detailResult.ok || !product) {
            await recordFailure(searchProduct.id, "ALIEXPRESS_DETAIL_FAILED");
            failures.push(`${searchProduct.id}: ${detailResult.message}`);
            continue;
          }
          if ((product.variants.length && product.variants.some(variant => variant.price === null || Number(variant.price) <= 0 || variant.stock === null || (variant.stock > 0 && !variant.shippingOptions?.length)))
            || (!product.variants.length && (product.stock === null || (product.stock > 0 && !product.shippingOptions?.length)))) {
            await recordFailure(product.id, "ALIEXPRESS_PRICE_STOCK_OR_SHIPPING_UNVERIFIED");
            failures.push(`${product.id}: لم يكتمل التحقق من المخزون أو عرض الشحن؛ لم يُستورد المنتج.`);
            continue;
          }
          if (!product.currency || !product.price || Number(product.price) <= 0) {
            await recordFailure(product.id, "ALIEXPRESS_PRODUCT_PRICE_INVALID");
            failures.push(`${product.id}: سعر المورد أو العملة غير متاحين؛ افتح التفاصيل وأكملها يدويًا.`);
            continue;
          }
          const productFxRate = product.currency === "EGP" ? "1" : fxRate;
          if (!productFxRate) {
            await recordFailure(product.id, "ALIEXPRESS_EXCHANGE_RATE_MISSING");
            failures.push(`${product.id}: أدخل سعر صرف ${product.currency} إلى EGP قبل الاستيراد.`);
            continue;
          }
          let translated: Awaited<ReturnType<typeof translateAliExpressProductContent>> = { ok: false, message: "لم تتوفر ترجمة آلية." };
          let translationFailure = "";
          try { translated = await translateAliExpressProductContent(product); }
          catch (error) {
            translationFailure = error instanceof Error ? error.message : "تعذر الوصول إلى خدمة الترجمة.";
          }
          if (!translated.ok && !translationFailure) translationFailure = translated.message;
          const translation = translated.ok ? translated.translation : undefined;
          const copied = await copyAliExpressProductImages(product.images);
          const storedImages = copied.ok ? copied.urls ?? [] : [];
          if (!storedImages.length) {
            await recordFailure(product.id, "ALIEXPRESS_IMAGE_COPY_FAILED");
            failures.push(`${product.id}: تعذر نسخ أي صورة للمنتج؛ ${copied.message}`);
            continue;
          }
          const pricedVariant = product.variants
            .filter(variant => (variant.stock ?? 0) > 0)
            .sort((left, right) => Number(left.price ?? product.price) - Number(right.price ?? product.price))[0];
          const productShippingCost = product.variants.length
            ? pricedVariant?.shippingOptions?.[0]?.shippingCost
            : product.shippingOptions?.[0]?.shippingCost;
          if (product.variants.length && !pricedVariant?.shippingOptions?.length || !product.variants.length && product.stock !== 0 && !productShippingCost) {
            await recordFailure(product.id, "ALIEXPRESS_SHIPPING_QUOTE_MISSING");
            failures.push(`${product.id}: لم يتوفر عرض شحن مؤكد إلى بلد الوجهة.`);
            continue;
          }
          try {
            calculateGlobalSellingPrice({
              supplierProductCost: product.price,
              internationalShipping: productShippingCost ?? "0",
              exchangeRateToEgp: productFxRate,
              otherCostsEgp: otherCosts,
            }, { scope: "global", percentage: margin });
          } catch {
            await recordFailure(product.id, "ALIEXPRESS_PRICE_CALCULATION_FAILED");
            failures.push(`${product.id}: تكلفة المنتج أو الشحن أو سعر الصرف غير صالح.`);
            continue;
          }
          const translatedVariants = new Map((translation?.variants ?? []).map(variant => [variant.id, variant.name]));
          const translatedSpecifications = translation?.specifications ?? product.specifications.map(specification => ({
            source_name: specification.name, source_value: specification.value,
            name_ar: specification.name, value_ar: specification.value,
          }));
          const hasArabic = (value: string) => /[\u0600-\u06ff]/u.test(value);
          const complete = Boolean(translation?.title && hasArabic(translation.title)
            && (!product.description || (translation.description && hasArabic(translation.description))))
            && product.variants.every(variant => Boolean(translatedVariants.get(variant.id)))
            && product.variants.every(variant => hasArabic(translatedVariants.get(variant.id) ?? ""))
            && translatedSpecifications.every(specification => hasArabic(specification.name_ar) && hasArabic(specification.value_ar));
          const productVariants = product.variants.map(variant => ({
            sourceVariantId: variant.id,
            nameAr: translatedVariants.get(variant.id) || variant.name,
            nameEn: variant.name,
            sku: variant.sku,
            supplierCost: variant.price ?? product.price,
            shippingCost: variant.shippingOptions?.[0]?.shippingCost ?? "0",
            shippingQuoteCode: variant.shippingOptions?.[0]?.code ?? "",
            stockQuantity: variant.stock ?? 0,
            isAvailable: (variant.stock ?? 0) > 0,
          }));
          const data = new FormData();
          data.set("supplier_id", supplierId);
          data.set("import_list_id", listId);
          data.set("external_product_id", product.id);
          data.set("name_ar", translation?.title || product.name);
          data.set("name_en", product.name);
          data.set("description_ar", translation?.description || product.description);
          data.set("description_en", product.description);
          data.set("translation_status", complete ? "complete" : "needs_review");
          data.set("localized_payload_json", JSON.stringify({
            provider: translation ? "deepl" : "",
            source_language: translation?.detectedLanguages ?? [],
            specifications: translatedSpecifications,
            translated_at: translation ? new Date().toISOString() : null,
          }));
          data.set("source_url", product.url ?? "");
          data.set("supplier_currency", product.currency);
          data.set("supplier_cost", String(product.price));
          data.set("international_shipping_cost", productShippingCost ?? "0");
          data.set("shipping_quote_code", product.variants.length ? pricedVariant?.shippingOptions?.[0]?.code ?? "" : product.shippingOptions?.[0]?.code ?? "");
          data.set("fx_rate", productFxRate);
          data.set("known_fees", otherCosts);
          data.set("margin_percent", margin);
          data.set("stock_quantity", String(productVariants.length ? productVariants.reduce((sum, variant) => sum + variant.stockQuantity, 0) : product.stock ?? 0));
          data.set("eta_days_min", "7");
          data.set("eta_days_max", "30");
          data.set("category_id", categoryId);
          data.set("images", storedImages.join("\n"));
          data.set("variants_json", JSON.stringify(productVariants));
          data.set("original_payload_json", JSON.stringify({ provider: "aliexpress", import_method: "aliexpress_api", product: product.raw, variants: product.variants }));
          const result = await createGlobalProduct(data);
          if (!result.ok) {
            failures.push(`${product.id}: ${result.message}`);
            continue;
          }
          if ("duplicate" in result && result.duplicate) {
            duplicates += 1;
            continue;
          }
          imported += 1;
          if (!complete) {
            needsReview += 1;
            reviewNotes.push(`${product.id}: ${translationFailure || "الترجمة ناقصة أو تحتاج مراجعة يدوية"}`);
          }
        } catch (error) {
          await recordFailure(searchProduct.id, "ALIEXPRESS_BATCH_ITEM_FAILED");
          failures.push(`${searchProduct.id}: ${error instanceof Error ? error.message : "تعذر إتمام الاستيراد."}`);
        }
      }
      const failedIds = failures.map(item => item.slice(0, item.indexOf(":"))).filter(Boolean);
      setSelectedProductIds(failedIds);
      setMessage(`انتهت الدفعة خلال ${((Date.now() - startedAt) / 1000).toFixed(1)} ثانية. المطلوب ${selected.length}: حُفظ ${imported}، مكرر ${duplicates}، يحتاج مراجعة ${needsReview}، فشل ${failures.length}.${reviewNotes.length ? ` مراجعة الترجمة: ${reviewNotes.join(" · ")}.` : ""}${failures.length ? ` تفاصيل الفشل: ${failures.join(" · ")}` : ""}${reportFailures.length ? ` تعذر حفظ تقارير: ${reportFailures.join(" · ")}` : ""}`);
    })(); });
  }

  if (!activeSuppliers.length) return <section className="grid gap-2 rounded-xl border border-[var(--line)] p-4">
    <h2 className="font-black">استيراد من AliExpress</h2>
    <p className="text-sm text-[var(--muted)]">أضف موردًا نشطًا لـ AliExpress من مركز الدروب شيبنج قبل الاستيراد.</p>
  </section>;

  return <section dir="rtl" className="grid min-w-0 gap-5 rounded-[1.5rem] border border-[#ead8c1] bg-white p-4 shadow-[0_16px_45px_rgba(74,52,30,.05)] sm:p-6">
    <header className="flex flex-col gap-3 border-b border-[var(--line)] pb-5 sm:flex-row sm:items-end sm:justify-between"><div><div className="flex items-center gap-2"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#fff3e5] text-[var(--brand-orange)]"><Store size={20}/></span><h2 className="text-lg font-black">بحث واستيراد AliExpress</h2></div><p className="mt-2 text-xs leading-5 text-[var(--muted)]">يتم جلب بيانات المورد من API الخادمي وحفظ المنتج للمراجعة دون نشره تلقائيًا.</p></div></header>
    <div className="grid min-w-0 gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[minmax(9rem,.75fr)_minmax(9rem,.75fr)_minmax(14rem,1.4fr)_minmax(10rem,1fr)_auto_auto] 2xl:items-end sm:p-4">
      <label className="grid gap-2 text-xs font-bold">قائمة الاستيراد<select value={listId} onChange={event => setListId(event.target.value)} className="min-h-12 rounded-xl border border-[var(--line)] bg-white px-3"><option value="">اختر قائمة محفوظة</option>{lists.map(list => <option key={list.id} value={list.id}>{list.name} · {list.product_count} منتج</option>)}</select></label>
      <label className="grid gap-2 text-xs font-bold">مورد AliExpress<select value={supplierId} onChange={event => setSupplierId(event.target.value)} className="min-h-12 rounded-xl border border-[var(--line)] bg-white px-3"><option value="">اختر المورد</option>{activeSuppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.display_name}</option>)}</select></label>
      <label className="grid gap-2 text-xs font-bold">كلمة البحث أو SKU<div className="flex min-h-12 items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-3 focus-within:border-[var(--brand-orange)]"><Search size={17} className="shrink-0 text-[var(--muted)]"/><input value={keyword} onChange={event => setKeyword(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (keyword.trim().length >= 2) void search(); } }} maxLength={200} className="min-h-11 min-w-0 flex-1 border-0 bg-transparent px-1 outline-none" dir="auto" placeholder="مثال: laptop stand"/></div></label>
      <label className="grid gap-2 text-xs font-bold">ترتيب النتائج<select value={sortBy} onChange={event => {
        const selected = ALIEXPRESS_PRODUCT_SORTS.find(option => option === event.target.value);
        if (selected) {
          setSortBy(selected);
          if (keyword.trim().length >= 2 && supplierId && listId) void search(1, selected);
        }
      }} className="min-h-12 rounded-xl border border-[var(--line)] bg-white px-3">{ALIEXPRESS_PRODUCT_SORTS.map(option => <option key={option} value={option}>{productSortLabels[option]}</option>)}</select></label>
      <button type="button" disabled={busy || !supplierId || !listId || keyword.trim().length < 2} onClick={() => void search()} className="min-h-12 min-w-36 rounded-xl bg-[var(--brand-orange)] px-5 text-sm font-black text-white shadow-sm shadow-orange-100 disabled:opacity-50">{busy ? "جارٍ البحث…" : "عرض المنتجات"}</button>
      <button type="button" disabled={busy || !supplierId || !listId || keyword.trim().length < 2} onClick={() => void openDetail({ id: keyword.trim() } as AliExpressProduct)} className="min-h-12 rounded-xl border border-[var(--line)] bg-white px-3 text-xs font-bold disabled:opacity-50">فتح رقم المنتج</button>
    </div>
    {message ? <p role="status" className="rounded-lg bg-[var(--surface)] p-3 text-xs leading-5">{message}</p> : null}
    {results.length ? <>
      <section className="grid gap-3 rounded-xl border border-[var(--line)] bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1 text-xs font-bold">تصنيف الدفعة<select value={categoryId} onChange={event => setCategoryId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="">اختر تصنيفًا</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-bold">سعر الصرف إلى EGP<input type="number" min="0.00000001" step="0.00000001" value={fxRate} onChange={event => setFxRate(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
        <p className="self-center text-xs">الشحن: يُحسب من عروض AliExpress إلى الوجهة المضبوطة.</p>
        <label className="grid gap-1 text-xs font-bold">هامش الربح %<input type="number" min="0" step="0.01" value={margin} onChange={event => setMargin(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
        <label className="grid gap-1 text-xs font-bold">تكاليف أخرى EGP<input type="number" min="0" step="0.01" value={otherCosts} onChange={event => setOtherCosts(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
        <button type="button" disabled={busy || !selectedProductIds.length || !supplierId || !listId || !categoryId} onClick={() => void importSelectedProducts()} className="min-h-10 self-end rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">استيراد المحدد ({selectedProductIds.length})</button>
        <p className="self-center text-[10px] leading-5 text-[var(--muted)] lg:col-span-2">تُعالج المنتجات واحدة تلو الأخرى؛ فشل عنصر لا يوقف الدفعة. المنتجات غير المترجمة تُحفظ للمراجعة دون نشر.</p>
      </section>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {results.map(product => <article key={product.id} className="group grid min-w-0 content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-3 text-xs shadow-[0_8px_24px_rgba(36,39,43,.04)] transition hover:-translate-y-0.5 hover:border-[#e8cda9] hover:shadow-[0_16px_32px_rgba(36,39,43,.08)]">
        <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={selectedProductIds.includes(product.id)} onChange={() => toggleSelectedProduct(product.id)}/>إضافة إلى دفعة الاستيراد</label>
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)]">{product.images[0] ? <img src={product.images[0]} alt={product.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain"/> : <div className="grid h-full place-items-center text-[11px] text-[var(--muted)]">لا توجد صورة</div>}</div>
        <div className="min-w-0"><p className="line-clamp-2 min-h-10 font-black leading-5">{product.name}</p><p className="mt-2 break-all text-[11px] text-[var(--muted)]" dir="ltr">{product.id} · {product.sku ?? "بدون SKU"}</p><p className="mt-2 text-sm font-black text-[var(--brand-orange)]" dir="ltr">{product.price ? `${product.currency} ${product.price}` : "السعر غير متاح"}</p></div>
        <button type="button" disabled={busy} onClick={() => void openDetail(product)} className="min-h-10 rounded-xl border border-[var(--line)] px-3 text-xs font-black transition hover:border-[var(--brand-orange)] hover:text-[var(--brand-orange)]">فتح ومراجعة التفاصيل</button>
      </article>)}
      <div className="flex flex-wrap justify-between gap-3 rounded-xl border border-[var(--line)] p-3 text-xs sm:col-span-2 lg:col-span-3 2xl:col-span-4"><span>الصفحة {page} · {results.length} نتيجة ظاهرة</span><div className="flex gap-2"><button type="button" disabled={busy || page <= 1} onClick={() => void search(page - 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3">السابق</button><button type="button" disabled={busy || results.length < 20} onClick={() => void search(page + 1)} className="min-h-9 rounded-lg border border-[var(--line)] px-3">التالي</button></div></div>
      </div>
    </> : null}
    {detail ? <div className="grid gap-3 rounded-lg border border-[var(--line)] p-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(14rem,0.75fr)]">
        <div className="grid gap-3">
          <label className="grid gap-1 text-xs font-bold">اسم العرض بالعربية<input value={nameAr} onChange={event => setNameAr(event.target.value.slice(0, 160))} maxLength={160} className="min-h-10 rounded-lg border border-[var(--line)] px-3"/></label>
          <label className="grid gap-1 text-xs font-bold">وصف العرض بالعربية<textarea value={descriptionAr} onChange={event => setDescriptionAr(event.target.value.slice(0, 12000))} maxLength={12000} rows={5} className="rounded-lg border border-[var(--line)] p-3"/></label>
          <details className="rounded-lg border border-[var(--line)] p-3 text-xs"><summary className="cursor-pointer font-bold">مراجعة النص الأصلي من المورد</summary><p className="mt-3 font-bold" dir="auto">{detail.name}</p><p className="mt-2 whitespace-pre-wrap leading-6" dir="auto">{detail.description || "لا يوجد وصف من المورد."}</p></details>
          <label className="grid gap-1 text-xs font-bold">التصنيف<select value={categoryId} onChange={event => setCategoryId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] px-2"><option value="">اختر تصنيفًا</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <button type="button" disabled={busy || !detail.images.length} onClick={() => void copyImages()} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">{images.length ? `نُسخت ${images.length} صورة` : "نسخ صور المنتج إلى التخزين"}</button>
        </div>
        <div className="grid content-start gap-2 rounded-lg bg-[var(--surface)] p-3 text-xs">
          <p className="font-bold">{detail.name}</p><p>سعر المورد: <b dir="ltr">{supplierCurrency || "حدد العملة"} {detail.price ?? "غير متاح"}</b></p>
          {!detail.currency ? <label className="grid gap-1 font-bold">عملة المورد<select value={supplierCurrency} onChange={event => setSupplierCurrency(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2"><option value="">اختر العملة</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="CNY">CNY</option><option value="GBP">GBP</option></select></label> : null}
          <p>أرخص شحن متاح: <b dir="ltr">{shippingCost ? `${supplierCurrency} ${shippingCost}` : "لا يوجد عرض شحن مؤكد"}</b></p>
          <label className="grid gap-1 font-bold">سعر الصرف إلى EGP<input type="number" min="0.00000001" step="0.00000001" value={fxRate} onChange={event => setFxRate(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <label className="grid gap-1 font-bold">تكاليف إضافية بالجنيه<input type="number" min="0" step="0.01" value={otherCosts} onChange={event => setOtherCosts(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <label className="grid gap-1 font-bold">هامش الربح %<input type="number" min="0" step="0.01" value={margin} onChange={event => setMargin(event.target.value)} className="min-h-9 rounded-lg border border-[var(--line)] px-2" dir="ltr"/></label>
          <p className="border-t border-[var(--line)] pt-2">التكلفة الواصلة <b>{preview?.landedCostEgp ?? "—"} EGP</b><br/>سعر البيع المقترح <b>{preview?.sellingPriceEgp ?? "—"} EGP</b><br/>الربح المتوقع <b>{preview?.expectedProfitEgp ?? "—"} EGP</b></p>
          <p>الخيارات: {detail.variants.length} · مخزون المصدر المتاح: {detail.variants.length ? detail.variants.reduce((sum, row) => sum + (row.stock ?? 0), 0) : detail.stock ?? "غير متاح"}</p>
          <p>عروض الشحن المؤكدة: {detail.variants.length ? detail.variants.filter(variant => (variant.stock ?? 0) > 0 && variant.shippingOptions?.length).length : detail.shippingOptions?.length ?? 0}</p>
        </div>
      </div>
      {variantNames.length ? <section className="grid gap-2 rounded-lg border border-[var(--line)] p-3"><h3 className="text-sm font-black">ترجمة خيارات المنتج</h3>{variantNames.map((variant, index) => {
        const sourceVariant = detail.variants.find(item => item.id === variant.id);
        const freight = sourceVariant?.shippingOptions?.[0];
        return <div key={variant.id} className="grid gap-2 rounded-lg bg-[var(--surface)] p-2 sm:grid-cols-2"><div className="self-center text-xs" dir="auto"><p>{variant.sourceName}</p><p className="mt-1 text-[var(--muted)]">{sourceVariant?.price ? `${supplierCurrency} ${sourceVariant.price}` : "السعر غير متاح"} · مخزون {sourceVariant?.stock ?? "غير متاح"} · {freight ? `${freight.method}: ${freight.currency} ${freight.shippingCost}` : "لا يوجد عرض شحن"}</p></div><label className="grid gap-1 text-xs font-bold">الاسم بالعربية<input value={variant.nameAr} onChange={event => setVariantNames(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, nameAr: event.target.value.slice(0, 120) } : item))} maxLength={120} className="min-h-9 rounded-lg border border-[var(--line)] bg-white px-2"/></label></div>;
      })}</section> : null}
      {specifications.length ? <section className="grid gap-2 rounded-lg border border-[var(--line)] p-3"><h3 className="text-sm font-black">ترجمة المواصفات</h3>{specifications.map((specification, index) => <div key={`${specification.source_name}-${index}`} className="grid gap-2 rounded-lg bg-[var(--surface)] p-2 sm:grid-cols-2"><div className="text-xs" dir="auto"><b>{specification.source_name}</b><p>{specification.source_value}</p></div><div className="grid gap-1"><input aria-label={`اسم المواصفة ${index + 1} بالعربية`} value={specification.name_ar} onChange={event => setSpecifications(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, name_ar: event.target.value.slice(0, 300) } : item))} className="min-h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"/><input aria-label={`قيمة المواصفة ${index + 1} بالعربية`} value={specification.value_ar} onChange={event => setSpecifications(previous => previous.map((item, itemIndex) => itemIndex === index ? { ...item, value_ar: event.target.value.slice(0, 2000) } : item))} className="min-h-9 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"/></div></div>)}</section> : null}
      {images.length ? <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">{images.map(image => <img key={image} src={image} alt="" className="aspect-square w-full rounded-md border border-[var(--line)] object-contain"/>)}</div> : null}
      <p className={`rounded-lg p-3 text-xs ${translationComplete ? "bg-[#eef5df] text-[#304313]" : "bg-orange-50 text-orange-900"}`}>حالة الترجمة: {translationComplete ? "اكتملت؛ راجع النص قبل النشر." : "تحتاج إلى مراجعة أو إدخال يدوي قبل تجهيز المنتج للنشر."}</p>
      <button type="button" disabled={busy || !supplierId || !listId || !preview || !nameAr.trim() || !categoryId || !images.length || variantNames.some(variant => !variant.nameAr.trim()) || specifications.some(specification => !specification.name_ar.trim() || !specification.value_ar.trim()) || !/^[A-Z]{3}$/.test(supplierCurrency)} onClick={() => void importProduct()} className="min-h-11 rounded-lg bg-[var(--brand-orange)] px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? "جارٍ حفظ بيانات المراجعة…" : "حفظ للمراجعة دون نشر"}</button>
      {!supplierId ? <p role="status" className="text-xs text-[var(--muted)]">اختر مورد AliExpress صراحة قبل الحفظ؛ لا يوجد مورد افتراضي.</p> : null}
      {!listId ? <p role="status" className="text-xs text-[var(--muted)]">اختر قائمة استيراد محفوظة؛ محتويات القائمة تبقى في قاعدة البيانات بعد التنقل وتحديث الصفحة.</p> : null}
    </div> : null}
  </section>;
}
