import Link from "next/link";
import { getMyStaffPermissions, requireAdminPermission } from "@/lib/auth";
import { confirmManualLocalSupplierOrder, recordLocalSupplierSettlement, syncSafkaShippingPrices } from "@/app/admin/local-dropshipping/actions";
import { LocalSupplierOrderDispatchForm } from "@/components/admin/local-supplier-order-dispatch-form";

export const dynamic = "force-dynamic";

const statusText: Record<string, string> = {
  awaiting_dispatch: "بانتظار الإرسال",
  sending: "قيد الإرسال",
  accepted: "مقبول لدى المورد",
  preparing: "قيد التجهيز",
  shipped: "تم الشحن",
  delivered: "تم التسليم",
  cancelled: "ملغى",
  returned: "مرتجع",
  failed: "رفض صريح · يمكن المراجعة وإعادة المحاولة",
  manual_review: "نتيجة غير مؤكدة · تحقق يدويًا قبل أي إعادة إرسال",
};

const settlementNames: Record<string, string> = {
  supplier_payable: "مستحق للمورد",
  supplier_paid: "دفع للمورد",
  cod_collected: "تحصيل COD",
  refund: "استرداد",
  platform_commission: "عمولة المنصة",
};

export default async function LocalDropshippingOrdersPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const [{ db, profile }, params] = await Promise.all([requireAdminPermission("orders.manage", "/admin/local-dropshipping/orders"), searchParams]);
  const permissions = await getMyStaffPermissions(db);
  const canManagePayments = profile.role === "super_admin" || permissions.includes("payments.manage");
  const [{ data: orders, error }, { data: shippingPrices }] = await Promise.all([
    db.from("local_dropship_orders").select("id,order_id,vendor_id,local_store_id,provider_id,status,external_order_id,external_serial_number,tracking_number,tracking_url,attempt_count,last_error_code,created_at").order("created_at", { ascending: false }).limit(100),
    db.from("local_dropship_shipping_prices").select("provider_id,external_id,governorate_name,governorate_name_ar,price,cities").in("provider_id", ["safka", "msweq"]).eq("is_active", true).order("governorate_name_ar"),
  ]);
  const orderIds = [...new Set((orders ?? []).map((item) => item.order_id))];
  const supplierOrderIds = (orders ?? []).map((item) => item.id);
  const [{ data: matjarkOrders }, { data: vendors }, { data: lines }, { data: settlements }] = await Promise.all([
    orderIds.length ? db.from("orders").select("id,order_number,status").in("id", orderIds) : Promise.resolve({ data: [] }),
    [...new Set((orders ?? []).flatMap((item) => item.vendor_id ? [item.vendor_id] : []))].length ? db.from("vendors").select("id,business_name").in("id", [...new Set((orders ?? []).flatMap((item) => item.vendor_id ? [item.vendor_id] : []))]) : Promise.resolve({ data: [] }),
    canManagePayments && supplierOrderIds.length ? db.from("local_dropship_order_items").select("supplier_order_id,external_product_id,external_variant_id,quantity,supplier_unit_cost,customer_unit_price").in("supplier_order_id", supplierOrderIds) : Promise.resolve({ data: [] }),
    canManagePayments && supplierOrderIds.length ? db.from("local_dropship_settlements").select("supplier_order_id,settlement_type,amount,currency,reference,effective_at").in("supplier_order_id", supplierOrderIds).order("effective_at", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);
  const localStoreIds = [...new Set((orders ?? []).flatMap((item) => item.local_store_id ? [item.local_store_id] : []))];
  const { data: localStores } = localStoreIds.length
    ? await db.from("local_category_stores").select("id,name").in("id", localStoreIds)
    : { data: [] };
  const financeRows = canManagePayments && supplierOrderIds.length
    ? (await db.from("local_dropship_orders").select("id,supplier_cost_total,customer_sales_total,provider_total,provider_commission").in("id", supplierOrderIds)).data ?? []
    : [];
  const financeByOrder = new Map(financeRows.map((row) => [row.id, row]));
  const localStoreById = new Map((localStores ?? []).map((store) => [store.id, store]));  const orderById = new Map((matjarkOrders ?? []).map((item) => [item.id, item]));
  const vendorById = new Map((vendors ?? []).map((item) => [item.id, item]));
  const linesByOrder = new Map<string, typeof lines>();
  for (const line of lines ?? []) linesByOrder.set(line.supplier_order_id, [...(linesByOrder.get(line.supplier_order_id) ?? []), line]);
  const settlementsByOrder = new Map<string, typeof settlements>();
  for (const row of settlements ?? []) settlementsByOrder.set(row.supplier_order_id, [...(settlementsByOrder.get(row.supplier_order_id) ?? []), row]);
  const resultText: Record<string, string> = {
    "shipping-prices-failed": "تعذرت مزامنة مناطق وأسعار شحن Safka.",
    "supplier-order-accepted": "أُرسل الطلب وقبله Safka. لن يظهر له خيار إعادة إرسال.",
    "duplicate-send-blocked": "مُنعت محاولة الإرسال لأن الطلب سبق قبوله أو لم تُحسم نتيجته.",
    "supplier-order-cancelled": "لم يُرسل الطلب لأن طلب العميل ملغي أو مسترد.",
    "supplier-order-payment-reversed": "لم يُرسل الطلب لأن الدفع فاشل أو مسترد.",
    "supplier-order-payment-not-confirmed": "لم يُرسل الطلب قبل تأكيد الدفع.",
    "supplier-cod-not-supported": "لم يُرسل الطلب نقداً عند الاستلام لأن المورد لا يدعم هذه الطريقة.",
    "supplier-dispatch-manual-review": "انقطع الاتصال أو لم يصل رد مؤكد. تحقق من لوحة Safka يدويًا قبل أي إجراء.",
    "supplier-dispatch-rejected": "رفض Safka الطلب صراحةً. صحح البيانات قبل إعادة المحاولة.",
    "supplier-variant-unavailable": "لم يعد خيار المنتج متاحًا لدى Safka؛ لم يُرسل الطلب.",
    "supplier-preflight-failed": "تعذر التحقق من المنتجات قبل الإرسال؛ لم يُرسل طلب الشراء.",
    "shipping-prices-ok": "تم تحديث قائمة مناطق الشحن.",
    "settlement-saved": "تم تسجيل القيد المالي مرة واحدة.",
    "manual-confirmation-saved": "تم ربط معرف الطلب الذي تحققتم من قبوله لدى Safka.",
    "manual-confirmation-failed": "تعذر حفظ تأكيد الطلب الخارجي.",
    "supplier-stock-unavailable": "نفد مخزون SKU لدى Msweq؛ لم يُرسل الطلب.",
    "msweq-connection-failed": "تعذر اختبار اتصال Msweq.",
  };
  const result = params.result ?? "";

  return <section dir="rtl" className="grid gap-4">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><Link href="/admin/local-dropshipping" className="text-xs font-bold text-[var(--brand-orange)]">الموردون المحليون</Link><h1 className="mt-1 text-2xl font-black">طلبات الموردين والتسويات</h1><p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">طلبات Matjark تُلتقط تلقائيًا من عناصر المنتجات المرتبطة بمورد. إرسال Safka يتطلب مراجعة وجهة الشحن والإجمالي والعمولة، ونتيجة الشبكة غير المؤكدة لا تُعاد تلقائيًا.</p></div><form action={syncSafkaShippingPrices}><button className="min-h-11 rounded-xl border border-[var(--line)] px-4 text-sm font-bold">مزامنة مناطق وأسعار Safka</button></form></header>
    {resultText[result] ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">{resultText[result]}</p> : null}
    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل طلبات الموردين؛ تحقق من صلاحية orders.manage وتطبيق Migration 0140.</p> : null}
    {orders?.length ? <div className="grid gap-3">{orders.map((supplierOrder) => {
      const linkedOrder = orderById.get(supplierOrder.order_id);
      const vendor = supplierOrder.vendor_id ? vendorById.get(supplierOrder.vendor_id) : undefined;
      const localStore = supplierOrder.local_store_id ? localStoreById.get(supplierOrder.local_store_id) : undefined;
      const storeName = vendor?.business_name || localStore?.name?.ar || localStore?.name?.en || 'منتجات محلية';
      const finance = financeByOrder.get(supplierOrder.id);
      const itemLines = linesByOrder.get(supplierOrder.id) ?? [];
      const financialRows = settlementsByOrder.get(supplierOrder.id) ?? [];
      return <article key={supplierOrder.id} className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-black">{linkedOrder?.order_number ?? supplierOrder.order_id.slice(0, 8)} · {storeName}</h2><p className="mt-1 text-xs text-[var(--muted)]">{supplierOrder.provider_id} · {statusText[supplierOrder.status] ?? supplierOrder.status} · المحاولة {supplierOrder.attempt_count}</p><p className="mt-1 text-[10px] text-[var(--muted)]">طلب Matjark: {linkedOrder?.status ?? "—"} · {new Date(supplierOrder.created_at).toLocaleString("ar-EG")}</p></div><div className="text-left text-xs">{canManagePayments ? <><p>تكلفة المورد الملتقطة: {Number(finance?.supplier_cost_total ?? 0).toLocaleString("ar-EG")} ج.م</p><p className="mt-1">مبيعات المنتجات: {Number(finance?.customer_sales_total ?? 0).toLocaleString("ar-EG")} ج.م</p><p className="mt-1">فرق المبيعات عن تكلفة المورد: {(Number(finance?.customer_sales_total ?? 0) - Number(finance?.supplier_cost_total ?? 0)).toLocaleString("ar-EG")} ج.م</p>{finance?.provider_total !== null && finance?.provider_total !== undefined ? <p className="mt-1">إجمالي فاتورة المورد: {Number(finance.provider_total).toLocaleString("ar-EG")} ج.م</p> : null}{finance?.provider_commission !== null && finance?.provider_commission !== undefined ? <p className="mt-1">عمولة مقدم الخدمة: {Number(finance.provider_commission).toLocaleString("ar-EG")} ج.م</p> : null}</> : null}{supplierOrder.external_order_id ? <p className="mt-1 font-bold text-[#64852e]">معرف المورد: <span dir="ltr">{supplierOrder.external_order_id}</span>{supplierOrder.external_serial_number ? ` · ${supplierOrder.external_serial_number}` : ""}</p> : null}{supplierOrder.tracking_number ? <p className="mt-1">التتبع: {supplierOrder.tracking_url ? <a href={supplierOrder.tracking_url} target="_blank" rel="noreferrer" className="font-bold underline">{supplierOrder.tracking_number}</a> : <span dir="ltr">{supplierOrder.tracking_number}</span>}</p> : null}{supplierOrder.last_error_code ? <p className="mt-1 text-orange-700">{supplierOrder.last_error_code}</p> : null}</div></div>
        <div className="grid gap-1 rounded-xl bg-[var(--surface)] p-3 text-xs">{itemLines.map((line, index) => <p key={`${line.external_product_id}-${index}`}>منتج {line.external_product_id} · خيار {line.external_variant_id ?? "بدون خيار مورد"} · كمية {line.quantity}{canManagePayments ? <> · تكلفة {Number(line.supplier_unit_cost).toLocaleString("ar-EG")} ج.م</> : null}</p>)}</div>
        {["safka", "msweq"].includes(supplierOrder.provider_id) && ["awaiting_dispatch", "failed"].includes(supplierOrder.status) && !supplierOrder.external_order_id ? <LocalSupplierOrderDispatchForm supplierOrderId={supplierOrder.id} providerId={supplierOrder.provider_id as "safka" | "msweq"} shippingPrices={(shippingPrices ?? []).filter((row) => row.provider_id === supplierOrder.provider_id).map((row) => ({ ...row, price: Number(row.price), cities: Array.isArray(row.cities) ? row.cities as Array<{ id: string; city_name_ar: string; city_name_en: string }> : [] }))}/> : supplierOrder.status === "manual_review" ? <div className="grid gap-2 rounded-xl bg-orange-50 p-3"><p className="text-xs leading-6">تحقق في حساب المورد من نتيجة المحاولة. إذا وجدت الطلب، اربط معرفه هنا. لا تستخدم هذا النموذج إلا بعد تأكيد القبول، وإعادة الإرسال غير متاحة لتجنب التكرار.</p><form action={confirmManualLocalSupplierOrder} className="grid gap-2 sm:grid-cols-3"><input type="hidden" name="supplier_order_id" value={supplierOrder.id}/><label className="grid gap-1 text-[10px] font-bold">معرف الطلب في المورد<input name="external_order_id" maxLength={180} required className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"/></label><label className="grid gap-1 text-[10px] font-bold">رقم المسلسل (اختياري)<input name="external_serial_number" maxLength={180} className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2 text-xs"/></label><button className="mt-auto min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">تأكيد القبول يدويًا</button></form></div> : !["safka", "msweq"].includes(supplierOrder.provider_id) ? <p className="rounded-xl bg-[var(--surface)] p-3 text-xs text-[var(--muted)]">هذا المورد لا يملك Adapter API موثقًا؛ الطلب محفوظ للمراجعة اليدوية فقط.</p> : null}
        {canManagePayments ? <details className="rounded-xl border border-[var(--line)] p-3"><summary className="cursor-pointer text-xs font-bold">تسجيل تسوية مؤكدة</summary><form action={recordLocalSupplierSettlement} className="mt-3 grid gap-2 sm:grid-cols-4"><input type="hidden" name="supplier_order_id" value={supplierOrder.id}/><label className="grid gap-1 text-[10px] font-bold">نوع القيد<select name="settlement_type" className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-xs">{Object.entries(settlementNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label className="grid gap-1 text-[10px] font-bold">المبلغ<input name="amount" type="number" min="0.01" step="0.01" required className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-xs"/></label><label className="grid gap-1 text-[10px] font-bold">مرجع الدفع<input name="reference" maxLength={100} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-xs"/></label><label className="grid gap-1 text-[10px] font-bold">ملاحظة<input name="note" maxLength={500} className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-xs"/></label><button className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white sm:col-span-4">تسجيل القيد بعد التحقق</button></form>{financialRows.length ? <div className="mt-3 grid gap-1 text-[10px]">{financialRows.map((row,index)=><p key={`${row.supplier_order_id}-${index}`}>{settlementNames[row.settlement_type] ?? row.settlement_type}: {Number(row.amount).toLocaleString("ar-EG")} {row.currency}{row.reference ? ` · ${row.reference}` : ""} · {new Date(row.effective_at).toLocaleDateString("ar-EG")}</p>)}</div> : <p className="mt-2 text-[10px] text-[var(--muted)]">لا توجد قيود مالية مؤكدة.</p>}</details> : null}
      </article>;
    })}</div> : <p className="rounded-2xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد طلبات مرتبطة بالكتالوج المحلي حتى الآن.</p>}
  </section>;
}
