"use client";

import { useState } from "react";

type VariantPrice = {
  key: string;
  supplierCost: number;
};

function parseCents(value: string): number | null {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole = "0", fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function toInputValue(cents: number) {
  return (cents / 100).toFixed(2);
}

function formatMoney(cents: number) {
  return `${(cents / 100).toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
}

export default function LocalSupplierPriceFields({
  supplierCost,
  variants = [],
}: {
  supplierCost: number;
  variants?: VariantPrice[];
}) {
  const costCents = Math.max(0, Math.round((Number.isFinite(supplierCost) ? supplierCost : 0) * 100));
  const [markupValue, setMarkupValue] = useState("50.00");
  const [saleValue, setSaleValue] = useState(() => toInputValue(costCents + 5_000));
  const markupCents = parseCents(markupValue);
  const saleCents = parseCents(saleValue);
  const profitCents = saleCents === null ? null : saleCents - costCents;

  function updateMarkup(value: string) {
    setMarkupValue(value);
    const nextMarkup = parseCents(value);
    if (nextMarkup !== null) setSaleValue(toInputValue(costCents + nextMarkup));
  }

  function updateSale(value: string) {
    setSaleValue(value);
    const nextSale = parseCents(value);
    if (nextSale !== null && nextSale >= costCents) setMarkupValue(toInputValue(nextSale - costCents));
  }

  const availableVariants = variants.filter((variant) => Number.isFinite(variant.supplierCost) && variant.supplierCost >= 0);

  return <>
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-[10px] font-bold">هامش الربح (ج.م)
        <input name="markup_egp" type="number" min="0" step="0.01" value={markupValue} onChange={(event) => updateMarkup(event.target.value)} required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-sm"/>
      </label>
      <label className="grid gap-1 text-[10px] font-bold">سعر بيع العميل (ج.م)
        <input name="sale_price" type="number" min={costCents / 100} step="0.01" value={saleValue} onChange={(event) => updateSale(event.target.value)} required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-sm"/>
      </label>
    </div>

    <div aria-live="polite" className="col-span-2 grid grid-cols-3 gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2 text-[10px]">
      <p>تكلفة المورد<strong className="mt-1 block text-xs">{formatMoney(costCents)}</strong></p>
      <p>سعر العميل<strong className="mt-1 block text-xs">{saleCents === null ? "—" : formatMoney(saleCents)}</strong></p>
      <p>الربح المتوقع<strong className={`mt-1 block text-xs ${profitCents !== null && profitCents < 0 ? "text-red-700" : "text-[#526d27]"}`}>{profitCents === null ? "—" : formatMoney(profitCents)}</strong></p>
    </div>

    {availableVariants.length ? <div className="col-span-2 grid gap-1 rounded-lg border border-[var(--line)] p-2 text-[10px]">
      <p className="font-bold">أسعار الخيارات حسب تكلفة المورد</p>
      {availableVariants.slice(0, 8).map((variant, index) => {
        const variantCostCents = Math.round(variant.supplierCost * 100);
        const variantSaleCents = saleCents === null ? null : saleCents + variantCostCents - costCents;
        const variantProfitCents = variantSaleCents === null ? null : variantSaleCents - variantCostCents;
        return <p key={`${variant.key}-${index}`} className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-[var(--muted)]">
          <span className="font-bold text-[var(--foreground)]">{variant.key}</span>
          <span>التكلفة {formatMoney(variantCostCents)}</span>
          <span>البيع {variantSaleCents === null ? "—" : formatMoney(variantSaleCents)}</span>
          <span>الربح {variantProfitCents === null ? "—" : formatMoney(variantProfitCents)}</span>
        </p>;
      })}
    </div> : null}
    {markupCents !== null && saleCents !== null && saleCents - costCents !== markupCents ? <p className="col-span-2 text-[10px] text-orange-800">سعر البيع يجب أن يساوي تكلفة المورد مع هامش الربح.</p> : null}
  </>;
}
