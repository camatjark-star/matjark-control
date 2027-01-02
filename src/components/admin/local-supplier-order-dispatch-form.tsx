"use client";

import { useState } from "react";
import { dispatchMsweqSupplierOrder, dispatchSafkaSupplierOrder } from "@/app/admin/local-dropshipping/actions";

type ShippingPrice = {
  external_id: string;
  governorate_name: string;
  governorate_name_ar: string;
  price: number;
  cities: Array<{ id: string; city_name_ar: string; city_name_en: string }>;
};

export function LocalSupplierOrderDispatchForm({ supplierOrderId, shippingPrices, providerId = "safka" }: { supplierOrderId: string; shippingPrices: ShippingPrice[]; providerId?: "safka" | "msweq" }) {
  const zones = shippingPrices.filter((item) => item.external_id && item.price >= 0);
  const activePrices = shippingPrices.filter((item) => item.cities.length > 0);
  const [governorateId, setGovernorateId] = useState(providerId === "msweq" ? zones[0]?.external_id ?? "" : activePrices[0]?.external_id ?? "");
  if (providerId === "msweq") {
    const selectedZone = zones.find((item) => item.external_id === governorateId);
    return <form action={dispatchMsweqSupplierOrder} className="grid gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
      <input type="hidden" name="supplier_order_id" value={supplierOrderId}/>
      <p className="text-xs font-bold">إرسال إلى مسوق Msweq بمخزن الشحن والمعرّف الخارجي الثابت</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-[10px] font-bold">محافظة الشحن<select name="shipping_governorate_code" required value={governorateId} onChange={(event) => setGovernorateId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"><option value="" disabled>اختر المحافظة</option>{zones.map((zone) => <option key={zone.external_id} value={zone.external_id}>{zone.governorate_name_ar || zone.governorate_name} · {zone.external_id} · شحن {zone.price} ج.م</option>)}</select></label>
        <label className="grid gap-1 text-[10px] font-bold">رسوم الشحن المرسلة إلى Msweq<input name="provider_total" type="number" min="0" step="0.01" required value={selectedZone?.price ?? 0} readOnly className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"/></label>
      </div>
      {selectedZone ? <p className="text-[10px] leading-5 text-[var(--muted)]">المبلغ يُرسل مباشرةً حسب `shipping_fee` لمسوق؛ إجمالي العمولة يظل في نتيجة المورد، ولا يُحتسب شحن إضافي للمنتجات نفسها.</p> : <p className="text-[10px] text-orange-700">زامن مناطق وأسعار Msweq أولاً.</p>}
      <button disabled={!selectedZone} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white disabled:opacity-50">تحقق من المخزون ثم أرسل مرة واحدة</button>
    </form>;
  }
  const selected = activePrices.find((item) => item.external_id === governorateId);
  return <form action={dispatchSafkaSupplierOrder} className="grid gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
    <input type="hidden" name="supplier_order_id" value={supplierOrderId}/>
    <p className="text-xs font-bold">إرسال إلى Safka بعد مراجعة الشحن والإجمالي</p>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-[10px] font-bold">المحافظة وفق قائمة Safka<select name="shipping_governorate_id" required value={governorateId} onChange={(event) => setGovernorateId(event.target.value)} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"><option value="" disabled>اختر المحافظة</option>{activePrices.map((item) => <option key={item.external_id} value={item.external_id}>{item.governorate_name_ar || item.governorate_name} · شحن {item.price} ج.م</option>)}</select></label>
      <label className="grid gap-1 text-[10px] font-bold">المدينة وفق قائمة Safka<select name="shipping_city_id" required disabled={!selected?.cities.length} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"><option value="">اختر المدينة</option>{selected?.cities.map((city) => <option key={city.id} value={city.id}>{city.city_name_ar || city.city_name_en || city.id}</option>)}</select></label>
      <label className="grid gap-1 text-[10px] font-bold">الإجمالي المرسل إلى Safka<input name="provider_total" type="number" min="0" step="0.01" required className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs" placeholder="راجع إجمالي المنتجات والشحن"/></label>
      <label className="grid gap-1 text-[10px] font-bold">العمولة المطلوبة<input name="provider_commission" type="number" min="0" step="0.01" required className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs" placeholder="القيمة المعتمدة للطلب"/></label>
    </div>
    {selected ? <p className="text-[10px] leading-5 text-[var(--muted)]">سعر الشحن الموثق لهذه المحافظة: {selected.price} ج.م. تحقق من أن الإجمالي والعمولة يطابقان سياسة Safka قبل الإرسال.</p> : <p className="text-[10px] text-orange-700">زامن قائمة أسعار الشحن أولًا لإظهار المناطق الرسمية.</p>}
    <button disabled={!selected} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white disabled:opacity-50">تحقق من المنتج ثم أرسل مرة واحدة</button>
  </form>;
}
