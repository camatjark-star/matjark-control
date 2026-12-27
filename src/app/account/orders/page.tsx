import Link from "next/link";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const labels: Record<string, string> = {
  awaiting_purchase: "بانتظار التوريد", purchase_approved: "معتمد للمورد", purchased: "تم الشراء",
  processing: "قيد التجهيز", shipped: "تم الشحن", in_transit: "في الطريق", delivered: "تم التسليم",
  cancelled: "ملغي", return_requested: "طلب إرجاع", returned: "تم الإرجاع", failed: "تعذر التنفيذ",
};

export default async function AccountOrdersPage() {
  const { db, user } = await requireUser("/account/orders");
  const { data: fulfillments, error } = await db.from("global_fulfillments")
    .select("id,status,external_purchase_reference,tracking_number,tracking_url,estimated_delivery_at,order:orders!global_fulfillments_order_id_fkey(id,order_number,customer_id),shipment:global_international_shipments!global_international_shipments_fulfillment_id_fkey(carrier_name,current_status,tracking_number,tracking_url,estimated_delivery_at,last_update_at)")
    .order("created_at", { ascending: false })
    .limit(100);
  const visible = (fulfillments ?? []).filter(row => {
    const order = Array.isArray(row.order) ? row.order[0] : row.order;
    return order?.customer_id === user.id;
  });

  return <section dir="rtl" className="mx-auto grid max-w-5xl gap-5 p-4">
    <header><Link href="/account" className="text-sm font-bold text-[var(--brand-orange)]">العودة للحساب</Link><h1 className="mt-2 text-2xl font-black">تتبع الطلبات الدولية</h1></header>
    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل التتبع الدولي حاليًا.</p> : null}
    {visible.length ? <div className="grid gap-3">{visible.map(row => {
      const order = Array.isArray(row.order) ? row.order[0] : row.order;
      const shipment = Array.isArray(row.shipment) ? row.shipment[0] : row.shipment;
      const trackingNumber = shipment?.tracking_number || row.tracking_number;
      const trackingUrl = shipment?.tracking_url || row.tracking_url;
      const estimated = shipment?.estimated_delivery_at || row.estimated_delivery_at;
      return <article key={row.id} className="rounded-2xl border border-[var(--line)] bg-white p-4">
        <p className="text-xs font-bold text-[var(--muted)]">طلب Matjark: {order?.order_number || order?.id}</p>
        <h2 className="mt-1 text-lg font-black">{labels[shipment?.current_status || row.status] || shipment?.current_status || row.status}</h2>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <p>شركة الشحن: <b>{shipment?.carrier_name || "لم تُسجل بعد"}</b></p>
          <p>رقم التتبع: <b dir="ltr">{trackingNumber || "لم يُسجل بعد"}</b></p>
          <p>آخر تحديث: <b>{shipment?.last_update_at ? new Date(shipment.last_update_at).toLocaleString("ar-EG") : "غير متاح"}</b></p>
          <p>التسليم التقديري: <b>{estimated ? new Date(estimated).toLocaleString("ar-EG") : "غير متاح"}</b></p>
        </div>
        {trackingUrl ? <a href={trackingUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">فتح تتبع الشحنة</a> : null}
      </article>;
    })}</div> : !error ? <p className="rounded-2xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد طلبات دولية مرتبطة بحسابك.</p> : null}
  </section>;
}
