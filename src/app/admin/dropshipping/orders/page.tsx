import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import { requireAdminPermission, getMyStaffPermissions } from "@/lib/auth";
import { GlobalFinancialEntryForm, GlobalPurchaseReviewForm, GlobalTrackingForm, ManualGlobalPurchaseForm } from "@/components/admin/dropshipping-forms";

export const dynamic = "force-dynamic";

const labels: Record<string, string> = {
  awaiting_purchase: "بانتظار اعتماد شراء يدوي", purchase_approved: "معتمد للشراء اليدوي", purchased: "تم الشراء يدويًا",
  processing: "قيد المعالجة لدى المورد", shipped: "تم الشحن الدولي", in_transit: "في الطريق دوليًا", delivered: "تم التسليم",
  cancelled: "ملغي", return_requested: "طلب إرجاع", returned: "تم الإرجاع", failed: "متعثر",
};

export default async function GlobalDropshippingOrdersPage() {
  const { db, profile } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const permissions = await getMyStaffPermissions(db);
  const canManageMoney = profile.role === "super_admin" || permissions.includes("payments.manage");
  const { data, error } = await db.from("global_fulfillments")
    .select("id,order_id,supplier_id,provider_id,status,idempotency_key,items_snapshot,product_cost_snapshot,shipping_cost_snapshot,currency_snapshot,fx_rate_snapshot,origin_country_snapshot,expected_delivery_from,expected_delivery_to,external_purchase_reference,tracking_number,tracking_url,purchase_approved_at,purchased_at,delivered_at,created_at,order:orders!global_fulfillments_order_id_fkey(order_number,status,total_amount,delivery_fee,customer_id),supplier:global_dropship_suppliers!global_fulfillments_supplier_id_fkey(display_name,source_country)")
    .order("created_at", { ascending: false }).limit(100);
  const fulfillmentIds = (data ?? []).map(row=>row.id);
  const [financialResult, eventResult, providerOrdersResult] = await Promise.all([
    canManageMoney && fulfillmentIds.length
      ? db.from("global_financial_entries").select("id,fulfillment_id,entry_type,entry_state,amount,currency,base_amount,fx_rate,reference,created_at").in("fulfillment_id", fulfillmentIds).order("created_at", { ascending: false }).limit(300)
      : Promise.resolve({ data: [], error: null }),
    fulfillmentIds.length
      ? db.from("global_shipment_events").select("id,fulfillment_id,status,description,occurred_at,source").in("fulfillment_id", fulfillmentIds).order("occurred_at", { ascending: false }).limit(500)
      : Promise.resolve({ data: [], error: null }),
    fulfillmentIds.length
      ? db.from("global_supplier_order_submissions").select("fulfillment_id,external_order_id").in("fulfillment_id", fulfillmentIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const providerOrderReferences = new Map((providerOrdersResult.data ?? []).map(row=>[row.fulfillment_id,row.external_order_id]));
  const rows = (data ?? []).map(row=>({...row,provider_order_reference:providerOrderReferences.get(row.id) ?? null}));
  return <section dir="rtl" className="grid w-full min-w-0 gap-5 pb-2">
    <header><Link href="/admin/dropshipping" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>مركز الدروب شيبنج</Link><h1 className="mt-2 text-2xl font-black">طلبات التوريد والشحن الدولي</h1><p className="mt-1 text-sm leading-6 text-[var(--muted)]">كل مورد يحصل على سجل تنفيذ مستقل تحت طلب العميل نفسه. لا يدخل المسار في تعيين سائقي Matjark المحليين.</p></header>
    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل سجلات التوريد. تحقق من تطبيق Migration 0108 و0121 والصلاحيات.</p> : null}
    {eventResult.error ? <p role="status" className="rounded-xl bg-orange-50 p-3 text-xs text-orange-900">تعذر تحميل بعض أحداث الشحن. بيانات الطلبات وحالة التوريد ما زالت ظاهرة.</p> : null}
    {providerOrdersResult.error ? <p role="status" className="rounded-xl bg-orange-50 p-3 text-xs text-orange-900">تعذر قراءة أرقام طلبات CJ؛ تحقق من تطبيق Migration 0123. ما زالت سجلات التوريد معروضة، لكن إعادة الإرسال الآلي معطلة.</p> : null}
    {(rows).length ? <div className="grid gap-4">{rows.map(row=>{const order=Array.isArray(row.order)?row.order[0]:row.order;const supplier=Array.isArray(row.supplier)?row.supplier[0]:row.supplier;const finance=(financialResult.data??[]).filter(entry=>entry.fulfillment_id===row.id);const events=(eventResult.data??[]).filter(event=>event.fulfillment_id===row.id);const itemNames=Array.isArray(row.items_snapshot)?row.items_snapshot.map(item=>String((item as Record<string,unknown>).product_name&&typeof (item as Record<string,unknown>).product_name==="object"?((item as Record<string,Record<string,unknown>>).product_name.ar??""):"منتج عالمي")):[];const purchaseLabel=row.status==="purchase_approved"&&row.provider_id==="cj"?(row.provider_order_reference?"طلب CJ غير مدفوع · بانتظار الدفع":"معتمد · بانتظار إعادة إرسال CJ"):labels[row.status]??row.status;return <article key={row.id} className="grid gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold text-[#749a37]">طلب العميل {order?.order_number || row.order_id}</p><h2 className="mt-1 text-lg font-black">{supplier?.display_name || "مورد عالمي"} · {row.provider_id}</h2><p className="mt-1 text-xs text-[var(--muted)]">بلد المنشأ: {row.origin_country_snapshot || supplier?.source_country || "غير محدد"} · حالة التوريد: {purchaseLabel} · طلب Matjark: {order?.status}</p></div><span className="rounded-full bg-[#eef5df] px-3 py-1.5 text-xs font-bold">مستحق المورد المتوقع: {Number(row.product_cost_snapshot).toFixed(2)} + {Number(row.shipping_cost_snapshot).toFixed(2)} {row.currency_snapshot}</span></div>
      <div className="grid gap-2 rounded-xl bg-[var(--surface)] p-3 text-xs sm:grid-cols-2"><p>المنتجات: {itemNames.join("، ") || "—"}</p><p>شحن المورد المتوقع مشمول في المستحق أعلاه</p><p>رسوم الشحن الدولية على العميل: {Number(order?.delivery_fee ?? 0).toFixed(2)} EGP</p><p>سعر التحويل المثبت: {Number(row.fx_rate_snapshot).toFixed(6)}</p><p>الإيصال المتوقع: {row.expected_delivery_from || "—"} إلى {row.expected_delivery_to || "—"}</p></div>
      {row.status === "awaiting_purchase" || (row.status === "purchase_approved" && row.provider_id === "cj" && !row.provider_order_reference && !providerOrdersResult.error) ? <section className="rounded-xl border border-orange-100 p-3"><p className="mb-2 text-sm font-bold">{row.status==="awaiting_purchase"?"مراجعة شراء المورد":"إعادة محاولة إرسال CJ"}</p><p className="mb-3 text-xs leading-5 text-[var(--muted)]">{row.status!=="awaiting_purchase"?"لم يتم تسجيل طلب لدى CJ حتى الآن. إعادة المحاولة تستخدم رقمًا ثابتًا لمنع التكرار.":row.provider_id==="cj"?"بعد الاعتماد يُنشأ طلب CJ غير مدفوع باستخدام بيانات العنوان المحفوظة؛ لا يُخصم رصيد CJ.":"لا يوجد API شراء رسمي متصل لهذه المنصة؛ الاعتماد يتيح للمسؤول الشراء خارج النظام وتسجيل المرجع يدويًا."}</p><GlobalPurchaseReviewForm fulfillmentId={row.id} providerId={row.provider_id} retry={row.status!=="awaiting_purchase"}/></section> : null}
      {row.status === "purchase_approved" && row.provider_id === "cj" && !row.provider_order_reference && providerOrdersResult.error ? <p role="status" className="rounded-xl bg-orange-50 p-3 text-xs text-orange-900">إعادة الإرسال متوقفة حتى تطبيق Migration 0123 وتأكيد سجل طلب المورد.</p> : null}
      {row.status === "purchase_approved" && row.provider_id === "cj" && row.provider_order_reference ? <ManualGlobalPurchaseForm fulfillmentId={row.id} providerOrderReference={row.provider_order_reference}/> : null}
      {row.status === "purchase_approved" && row.provider_id !== "cj" ? <ManualGlobalPurchaseForm fulfillmentId={row.id}/> : null}
      {!["awaiting_purchase","cancelled","delivered","returned"].includes(row.status) ? <section className="rounded-xl border border-[var(--line)] p-3"><h3 className="mb-2 text-sm font-bold">حالة الناقل والتتبع</h3>{row.tracking_url ? <a href={row.tracking_url} target="_blank" rel="noreferrer" className="mb-2 inline-flex items-center gap-1 text-xs font-bold text-[var(--brand-orange)]">فتح صفحة الناقل<ExternalLink size={13}/></a> : null}<GlobalTrackingForm fulfillmentId={row.id} currentStatus={row.status}/></section> : null}
      {events.length ? <details className="rounded-xl border border-[var(--line)] p-3"><summary className="cursor-pointer text-sm font-bold">سجل أحداث الشحن ({events.length})</summary><ol className="my-3 grid gap-2">{events.map(event=><li key={event.id} className="rounded-lg bg-[var(--surface)] p-3"><p className="text-xs font-bold">{labels[event.status]??event.status} · {event.source==="manual"?"تسجيل إداري":"تحديث ناقل"}</p>{event.description ? <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{event.description}</p> : null}<time className="mt-1 block text-[11px] text-[var(--muted)]" dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString("ar-EG")}</time></li>)}</ol></details> : null}
      {canManageMoney ? <details className="rounded-xl border border-[var(--line)] p-3"><summary className="cursor-pointer text-sm font-bold">دفتر التكاليف والتسويات ({finance.length})</summary>{financialResult.error ? <p role="alert" className="my-3 text-xs text-red-700">تعذر تحميل دفتر الحسابات؛ لم نعتبره فارغًا.</p> : finance.length ? <div className="my-3 grid gap-2">{finance.map(entry=><p key={entry.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[var(--surface)] p-2 text-xs"><span>{entry.entry_type} · {entry.entry_state} · {entry.reference || "بدون مرجع"}</span><b dir="ltr">{Number(entry.amount).toFixed(2)} {entry.currency} / {Number(entry.base_amount).toFixed(2)} EGP</b></p>)}</div> : <p className="my-3 text-xs text-[var(--muted)]">لا توجد تكاليف فعلية مسجلة.</p>}{!financialResult.error ? <GlobalFinancialEntryForm fulfillmentId={row.id} currency={row.currency_snapshot}/> : null}</details> : null}
    </article>})}</div> : !error ? <div className="rounded-2xl border border-dashed border-[var(--line)] p-10 text-center text-sm text-[var(--muted)]">لا توجد عمليات توريد عالمية بعد. سيُنشأ سجل عند نجاح Checkout لمنتج عالمي منشور.</div> : null}
  </section>;
}
