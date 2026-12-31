"use client";

import { useMemo, useState } from "react";
import { reviewLocalSupplierProduct } from "@/app/admin/local-dropshipping/actions";
import type { GlobalSupplyEditPreview } from "@/lib/dropshipping/pricing";

type ShippingRate = { externalId: string; label: string; price: number };
type SupplierVariant = { id: string; key: string; cost: number | null; quantity: number | null; available: boolean };
type PricingReference = { shippingExternalId?: string; shippingCostEgp?: number; profitPercent?: number; salePriceEgp?: number };
type CategoryOption = { id: string; name: unknown; slug: string };

function previewFor(supplierCost: string, shippingCost: string, profitPercent: string, salePrice: string, editedField: "cost" | "profit" | "sale_price" = "profit"): GlobalSupplyEditPreview | null {
  const cost = Number(supplierCost);
  const shipping = Number(shippingCost);
  const percent = Number(profitPercent);
  const enteredSale = Number(salePrice);
  if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(shipping) || shipping < 0 || !Number.isFinite(percent) || percent < 0 || percent > 9999.9999) return null;
  const sale = editedField === "sale_price"
    ? enteredSale
    : cost * (1 + percent / 100);
  if (!Number.isFinite(sale) || sale < cost) return null;
  const actualProfit = sale - cost;
  const actualPercent = cost > 0 ? actualProfit / cost * 100 : 0;
  return {
    landedCostEgp: cost.toFixed(2),
    salePriceEgp: sale.toFixed(2),
    expectedProfitEgp: actualProfit.toFixed(2),
    profitPercent: actualPercent.toFixed(4),
  };
}

function money(value: string | number) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `${amount.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م` : "—";
}

function categoryName(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? "تصنيف");
  }
  return "تصنيف";
}

export default function LocalSupplierPricingForm({
  productId,
  productName,
  productDescription,
  productImages,
  supplierCost,
  sourcePrice,
  quantity,
  status,
  customerPublished,
  variants,
  shippingRates,
  pricingReference,
  categoryId,
  categories,
  requireCategorySelection,
  returnTo,
}: {
  productId: string;
  productName?: string;
  productDescription?: string;
  productImages?: string[];
  supplierCost: number | null;
  sourcePrice: number | null;
  quantity: number | null;
  status: string;
  customerPublished: boolean;
  variants: SupplierVariant[];
  shippingRates: ShippingRate[];
  pricingReference: PricingReference;
  categoryId: string | null;
  categories: CategoryOption[];
  requireCategorySelection: boolean;
  returnTo?: string;
}) {
  const initialRate = shippingRates.find((rate) => rate.externalId === pricingReference.shippingExternalId) ?? shippingRates[0];
  const initialCost = supplierCost ?? sourcePrice;
  const initialShipping = initialRate?.price ?? pricingReference.shippingCostEgp ?? 0;
  const initialSale = pricingReference.salePriceEgp;
  const initialProfitPercent = initialSale !== undefined && initialCost !== null && initialCost > 0
    ? (initialSale - initialCost) / initialCost * 100
    : pricingReference.profitPercent ?? 0;
  const initialPreview = initialSale !== undefined
    ? previewFor(String(initialCost ?? ""), String(initialShipping), String(initialProfitPercent), String(initialSale), "sale_price")
    : previewFor(String(initialCost ?? ""), String(initialShipping), String(initialProfitPercent), "0", "profit");
  const [fields, setFields] = useState(() => {
    const profitPercent = String(initialProfitPercent);
    const salePrice = initialPreview?.salePriceEgp ?? String(initialCost ?? "");
    return {
      supplierCost: initialCost === null ? "" : String(initialCost),
      shippingId: initialRate?.externalId ?? "",
      shippingCost: String(initialShipping),
      profitPercent,
      salePrice,
      quantity: quantity === null ? "" : String(quantity),
    };
  });
  const [variantCosts, setVariantCosts] = useState(() => Object.fromEntries(
    variants.map((variant) => [variant.id, String(variant.cost ?? initialCost ?? "")]),
  ));
  const [variantStocks, setVariantStocks] = useState(() => Object.fromEntries(
    variants.map((variant) => [variant.id, variant.quantity === null ? "" : String(variant.quantity)]),
  ));
  const [preview, setPreview] = useState<GlobalSupplyEditPreview | null>(initialPreview);
  const [selectedStatus, setSelectedStatus] = useState(status);

  function updatePricing(field: "supplierCost" | "shippingCost" | "profitPercent" | "salePrice", value: string) {
    const next = { ...fields, [field]: value };
    setFields(next);
    const editedField = field === "salePrice" ? "sale_price" : field === "profitPercent" ? "profit" : "cost";
    const nextPreview = previewFor(next.supplierCost, next.shippingCost, next.profitPercent, next.salePrice, editedField);
    if (field === "shippingCost") {
      setPreview(previewFor(next.supplierCost, next.shippingCost, next.profitPercent, next.salePrice, "sale_price"));
      return;
    }
    if (!nextPreview) {
      setPreview(null);
      return;
    }
    setPreview(nextPreview);
    setFields({
      ...next,
      ...(field === "salePrice" ? { profitPercent: nextPreview.profitPercent } : { salePrice: nextPreview.salePriceEgp }),
    });
  }

  function selectShippingRate(externalId: string) {
    const rate = shippingRates.find((item) => item.externalId === externalId);
    const next = { ...fields, shippingId: externalId, shippingCost: rate ? String(rate.price) : "0" };
    setFields(next);
    const nextPreview = previewFor(next.supplierCost, next.shippingCost, next.profitPercent, next.salePrice, "sale_price");
    setPreview(nextPreview);
    setFields(next);
  }

  const variantPreview = useMemo(() => variants.map((variant) => {
    const cost = Number(variantCosts[variant.id]);
    if (!Number.isFinite(cost) || cost < 0) return { ...variant, cost, landed: null, sale: null, profit: null };
    const result = previewFor(String(cost), fields.shippingCost, fields.profitPercent, fields.salePrice, "profit");
    return { ...variant, cost, landed: result?.landedCostEgp ?? null, sale: result?.salePriceEgp ?? null, profit: result?.expectedProfitEgp ?? null };
  }), [fields.profitPercent, fields.salePrice, fields.shippingCost, variantCosts, variants]);

  return <form action={reviewLocalSupplierProduct} className="grid min-w-0 content-start gap-2 rounded-xl border border-[var(--line)] bg-white p-2.5 sm:p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2">
      <div><p className="text-[10px] font-bold text-[var(--brand-orange)]">تسعير Matjark</p><h3 className="text-xs font-black">التكلفة والبيع</h3></div>
      <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[10px] font-bold">{status === "published" ? customerPublished ? "ظاهر في كتالوج المنتجات" : "اعتماد محفوظ · غير ظاهر في المتجر" : status === "review" ? "قيد المراجعة" : status}</span>
    </div>
    <input type="hidden" name="product_id" value={productId}/>
    {returnTo ? <input type="hidden" name="return_to" value={returnTo}/> : null}
    {productName !== undefined ? <label className="grid gap-1 text-xs font-bold">اسم المنتج<input name="product_name" defaultValue={productName} maxLength={500} required className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/></label> : null}
    {productDescription !== undefined ? <label className="grid gap-1 text-xs font-bold">وصف المنتج<textarea name="product_description" defaultValue={productDescription} maxLength={10000} rows={4} className="w-full rounded-md border border-[var(--line)] px-2 py-2 text-xs leading-5"/></label> : null}
    {productImages !== undefined ? <label className="grid gap-1 text-xs font-bold">صور المنتج · رابط HTTPS لكل صورة<textarea name="product_images" defaultValue={productImages.join("\n")} maxLength={8000} rows={Math.min(6, Math.max(2, productImages.length))} dir="ltr" className="w-full rounded-md border border-[var(--line)] px-2 py-2 text-xs"/></label> : null}
    <input type="hidden" name="pricing_shipping_id" value={fields.shippingId}/>
    <input type="hidden" name="pricing_shipping_cost_egp" value={fields.shippingCost}/>
    <input type="hidden" name="pricing_profit_percent" value={fields.profitPercent}/>
    <input type="hidden" name="pricing_sale_price_egp" value={preview?.salePriceEgp ?? ""}/>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">تكلفة المنتج من المورد (ج.م)
        <input name="supplier_cost_egp" type="number" min="0" max="9999999999.99" step="0.01" value={fields.supplierCost} onChange={(event) => updatePricing("supplierCost", event.currentTarget.value)} placeholder="أدخل التكلفة" className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/>
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">شحن المورد
        {shippingRates.length ? <select value={fields.shippingId} onChange={(event) => selectShippingRate(event.currentTarget.value)} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"><option value="">اختر المحافظة</option>{shippingRates.map((rate) => <option key={rate.externalId} value={rate.externalId}>{rate.label} · {money(rate.price)}</option>)}</select> : <input name="shipping_cost_display" type="number" min="0" max="9999999999.99" step="0.01" value={fields.shippingCost} onChange={(event) => updatePricing("shippingCost", event.currentTarget.value)} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/>}
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">ربح Matjark (%)
        <input name="pricing_profit_display" type="number" min="0" max="9999.9999" step="0.0001" value={fields.profitPercent} onChange={(event) => updatePricing("profitPercent", event.currentTarget.value)} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/>
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">سعر البيع للعميل (ج.م)
        <input name="pricing_sale_display" type="number" min="0.01" max="9999999999.99" step="0.01" value={fields.salePrice} onChange={(event) => updatePricing("salePrice", event.currentTarget.value)} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/>
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">الكمية المتاحة
        <input name="manual_stock_quantity" type="number" min="0" max="1000000" step="1" value={fields.quantity} onChange={(event) => setFields({ ...fields, quantity: event.currentTarget.value })} placeholder="غير معلنة من API" className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"/>
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">الحالة
        <select name="source_status" value={selectedStatus} onChange={(event) => setSelectedStatus(event.currentTarget.value)} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"><option value="review">قيد المراجعة</option><option value="published">نشر للعملاء في متجر المنتجات المحلية</option><option value="paused">متوقف</option><option value="archived">مؤرشف</option></select>
      </label>
      <label className="grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px] font-bold">تصنيف المنتجات المحلية
        <select name="category_id" defaultValue={categoryId ?? ""} required={requireCategorySelection} className="min-h-9 w-full rounded-md border border-[var(--line)] px-2 text-xs"><option value="">اختر التصنيف</option>{categories.map((category) => <option key={category.id} value={category.id}>{categoryName(category.name)}</option>)}</select>
      </label>
    </div>

    {variants.length ? <div className="overflow-hidden rounded-lg border border-[var(--line)]">
      <div className="flex items-center justify-between gap-2 bg-[var(--surface)] px-2.5 py-2"><p className="text-[10px] font-bold">خيارات المنتج</p><span className="text-[10px] text-[var(--muted)]">{variants.length} خيار</span></div>
      {variantPreview.map((variant) => <div key={variant.id} className="grid items-center gap-2 border-t border-[var(--line)] p-2 sm:grid-cols-[minmax(6rem,1fr)_6rem_6rem_minmax(8rem,1fr)]">
        <div className="min-w-0 text-[10px] font-bold"><span className="block truncate">{variant.key}</span><span className="mt-0.5 block font-normal text-[var(--muted)]">{variant.available ? "متاح" : "غير متاح"}{variant.quantity === null ? " · كمية غير معلنة" : ` · ${variant.quantity} متاح`}</span></div>
        <label className="grid gap-1 text-[9px]">التكلفة<input name={`variant_cost_${variant.id}`} type="number" min="0" step="0.01" value={variantCosts[variant.id] ?? ""} onChange={(event) => setVariantCosts({ ...variantCosts, [variant.id]: event.currentTarget.value })} className="min-h-8 w-full rounded-md border border-[var(--line)] px-2 text-xs"/></label>
        <label className="grid gap-1 text-[9px]">الكمية<input name={`variant_stock_${variant.id}`} type="number" min="0" max="1000000" step="1" value={variantStocks[variant.id] ?? ""} onChange={(event) => setVariantStocks({ ...variantStocks, [variant.id]: event.currentTarget.value })} placeholder="غير معلنة" className="min-h-8 w-full rounded-md border border-[var(--line)] px-2 text-xs"/></label>
        <div className="col-span-2 flex flex-wrap justify-between gap-x-2 text-[10px] sm:col-span-1"><span>بيع {variant.sale === null ? "—" : money(variant.sale)}</span><span className="font-bold text-[#42620f]">ربح {variant.profit === null ? "—" : money(variant.profit)}</span></div>
      </div>)}
    </div> : null}

    <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-[var(--surface)] px-3 py-2 text-xs">
      <p className="font-bold">ربح Matjark <b className={`ms-1 ${Number(preview?.expectedProfitEgp ?? 0) < 0 ? "text-red-700" : "text-[#42620f]"}`}>{preview ? money(preview.expectedProfitEgp) : "—"}</b></p>
      <p className="text-[10px] text-[var(--muted)]">{preview ? `هامش ${preview.profitPercent}%` : "أدخل تكلفة وسعرًا صالحين"}</p>
      <p className="text-[10px] text-[var(--muted)]">الشحن منفصل عن تكلفة المنتج</p>
    </div>
    <p className="text-[10px] text-[var(--muted)]">يتحدث السعر تلقائيًا عند تغيير التكلفة أو نسبة الربح؛ وتُحدّث النسبة عند تعديل السعر. الكمية غير المعلنة لا تُقدّر.</p>
    <button className="min-h-9 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white sm:w-fit">حفظ المراجعة والتكلفة</button>
  </form>;
}
