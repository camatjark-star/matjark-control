import Link from "next/link";
import { requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteCodPartnerLead, rearmUncertainCodPartnerRecord, sendCodPartnerRecord } from "../actions";

export const dynamic = "force-dynamic";
type CustomerContact = { order_id: string; customer_name: string | null; customer_phone: string | null };

const resultMessages: Record<string, string> = {
  sent: "تم إرسال جميع السجلات المحددة.",
  failed: "تعذر إرسال سجل واحد أو أكثر؛ راجع رمز الخطأ وعدد المحاولات.",
  uncertain: "نتيجة إرسال غير محسومة. تحقّق من COD Partner قبل السماح بإعادة المحاولة لتجنب التكرار.",
  already_sent: "سبق إرسال سجل أو أن هناك محاولة قيد التنفيذ.",
  selection_invalid: "لم يتم اختيار سجلات صالحة.",
  lead_deleted: "تم حذف Lead من COD Partner.",
  lead_not_deletable: "لا يمكن حذف هذا Lead؛ قد يكون سبق حذفه أو تغيرت حالته على COD Partner.",
  retry_armed: "تمت إعادة المحاولة إلى قائمة الفشل بعد تأكيدك عدم إنشاء السجل الخارجي.",
};

export default async function CodPartnerOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string; count?: string }>;
}) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/integrations/codpartner/orders");
  const admin = createAdminClient();
  if (!admin) throw new Error("CODPARTNER_STORAGE_UNAVAILABLE");
  const [{ data: orders, error: ordersError }, query] = await Promise.all([
    db.from("orders")
      .select("id,order_number,status,total_amount,created_at,notes,address:addresses(city,country,line1,line2,latitude,longitude),items:order_items(quantity,unit_price,product:products(sku),variant:product_variants(sku))")
      .order("created_at", { ascending: false })
      .limit(60),
    searchParams,
  ]);
  if (ordersError) throw ordersError;
  const orderIds = (orders ?? []).map((order) => order.id);
  const [{ data: contacts, error: contactsError }, { data: records, error: recordsError }] = await Promise.all([
    orderIds.length ? db.rpc("get_admin_order_customer_contacts", { p_order_ids: orderIds }) : Promise.resolve({ data: [], error: null }),
    orderIds.length ? admin.from("codpartner_orders").select("*").in("order_id", orderIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (contactsError || recordsError) throw new Error("CODPARTNER_ORDERS_READ_FAILED");
  const contactById = new Map<string, CustomerContact>(
    ((contacts ?? []) as CustomerContact[]).map((contact) => [contact.order_id, contact]),
  );
  const recordByKey = new Map((records ?? []).map((record) => [`${record.order_id}:${record.kind}`, record]));
  const externalReferences = [...new Set((records ?? [])
    .map((record) => record.external_reference)
    .filter((reference): reference is string => Boolean(reference)))];
  const eventsResult = externalReferences.length
    ? await admin.from("codpartner_webhook_events")
      .select("external_reference,order_status,shipment_status,received_at,processing_error")
      .in("external_reference", externalReferences)
      .order("received_at", { ascending: false })
      .limit(500)
    : { data: [], error: null };
  if (eventsResult.error) throw new Error("CODPARTNER_WEBHOOK_HISTORY_READ_FAILED");
  const eventsByReference = new Map<string, typeof eventsResult.data>();
  for (const event of eventsResult.data ?? []) {
    const list = eventsByReference.get(event.external_reference) ?? [];
    list.push(event);
    eventsByReference.set(event.external_reference, list);
  }
  const result = query.result ? resultMessages[query.result] : null;
  const isReadyOrder = (status: string) => ["accepted", "preparing", "ready"].includes(status);

  return (
    <section dir="rtl" className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/integrations/codpartner" className="text-xs font-bold text-[var(--muted)]">COD Partner · الإعدادات</Link>
          <h1 className="mt-2 text-2xl font-black">طلبات وLeads COD Partner</h1>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">Lead غير مؤكد للمراجعة لدى COD Partner؛ Order طلب مؤكد. لا يؤدي فشل الإرسال إلى تغيير حالة طلب Matjark.</p>
        </div>
      </header>
      {result ? <p role="status" className="rounded-xl border border-[var(--line)] bg-white p-3 text-sm leading-6">{result}{query.count ? ` (${query.count})` : ""}</p> : null}

      <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="font-black">إرسال الطلبات المؤكدة المحددة</h2><p className="mt-1 text-xs text-[var(--muted)]">يُسمح بالإرسال اليدوي للطلبات Accepted / Preparing / Ready. الحد الأقصى 25 طلبًا في الدفعة.</p></div>
          <form id="codpartner-batch-send" action={sendCodPartnerRecord}>
            <input type="hidden" name="kind" value="order"/>
            <button className="min-h-10 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">إرسال المحدد</button>
          </form>
        </div>
        <div className="grid gap-3">
          {orders?.map((order) => {
            const contact = contactById.get(order.id);
            const partnerOrder = recordByKey.get(`${order.id}:order`);
            const partnerLead = recordByKey.get(`${order.id}:lead`);
            const address = Array.isArray(order.address) ? order.address[0] : order.address;
            const externalReferences = [partnerOrder?.external_reference, partnerLead?.external_reference].filter((value): value is string => Boolean(value));
            const externalEvents = [...new Map(externalReferences.flatMap((reference) =>
              (eventsByReference.get(reference) ?? []).map((event) => [`${event.received_at}:${reference}`, event] as const),
            )).values()];
            const blockedByLead = Boolean(partnerLead?.external_reference || ["sending", "uncertain"].includes(partnerLead?.status ?? ""));
            const canSendOrder = isReadyOrder(order.status) && !blockedByLead
              && (!partnerOrder || ["not_sent", "failed"].includes(partnerOrder.status));
            const canCreateLead = !["cancelled", "refunded", "delivered"].includes(order.status)
              && (!partnerLead || ["not_sent", "failed"].includes(partnerLead.status) || Boolean(partnerLead.external_reference && partnerLead.status === "succeeded"));
            return (
              <article key={order.id} className="grid gap-3 rounded-xl border border-[var(--line)] p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {canSendOrder ? <input type="checkbox" form="codpartner-batch-send" name="order_id" value={order.id} aria-label={`حدد الطلب ${order.order_number}`} className="mt-1 size-4"/> : null}
                    <div>
                      <p className="font-black"><Link href={`/admin/orders/${order.id}`} className="text-[var(--brand-orange)]">{order.order_number}</Link> · {order.status}</p>
                      <p className="mt-1 text-xs text-[var(--muted)]">{contact?.customer_name || "عميل"} · {contact?.customer_phone || "لا يوجد هاتف"} · {address?.city || "لا توجد مدينة"} · {new Date(order.created_at).toLocaleString("ar-EG")}</p>
                    </div>
                  </div>
                  <b>{Number(order.total_amount).toLocaleString("ar-EG")}</b>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-[var(--surface)] px-3 py-1">{isReadyOrder(order.status) ? "مؤهل لإرسال Order" : "غير مؤهل لـOrder المؤكد"}</span>
                  {blockedByLead ? <span className="rounded-full bg-orange-50 px-3 py-1 text-orange-800">لدى COD Partner سجل Lead سابق؛ لا توجد عملية تحويل Lead إلى Order موثقة</span> : null}
                  {partnerOrder ? <RecordStatus record={partnerOrder}/> : <span className="text-[var(--muted)]">Order: لم يُرسل</span>}
                  {partnerLead ? <RecordStatus record={partnerLead}/> : null}
                  {partnerOrder?.external_reference ? <span dir="ltr">COD ref: {partnerOrder.external_reference}</span> : null}
                  {partnerOrder?.external_id ? <span dir="ltr">COD ID: {partnerOrder.external_id}</span> : null}
                  {partnerLead?.external_reference ? <span dir="ltr">COD Lead ref: {partnerLead.external_reference}</span> : null}
                  {partnerLead?.external_id ? <span dir="ltr">COD Lead ID: {partnerLead.external_id}</span> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canSendOrder ? <span className="self-center text-xs text-[var(--muted)]">أرسل لهذا الطلب باستخدام اختيار القائمة أعلاه.</span> : null}
                  {canCreateLead ? <form action={sendCodPartnerRecord}><input type="hidden" name="kind" value="lead"/><input type="hidden" name="order_id" value={order.id}/><button className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">{partnerLead?.external_reference ? "تحديث Lead" : "إنشاء Lead"}</button></form> : null}
                  {partnerLead?.status === "succeeded" ? <form action={deleteCodPartnerLead}><input type="hidden" name="order_id" value={order.id}/><button className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700">حذف Lead</button></form> : null}
                  {partnerOrder?.status === "uncertain" && !partnerOrder.external_reference ? <ResolveRetry record={partnerOrder}/> : null}
                </div>
                {(partnerOrder?.last_error_code || partnerLead?.last_error_code) ? <p role="alert" className="rounded-lg bg-orange-50 p-2 text-xs">{errorMessage(partnerOrder?.last_error_code || partnerLead?.last_error_code || "")} <code dir="ltr">{partnerOrder?.last_error_code || partnerLead?.last_error_code}</code></p> : null}
                {(partnerOrder?.attempt_count || partnerLead?.attempt_count) ? <p className="text-xs text-[var(--muted)]">محاولات Order: {partnerOrder?.attempt_count ?? 0} · محاولات Lead: {partnerLead?.attempt_count ?? 0} · آخر محاولة: {formatDate(partnerOrder?.last_attempt_at || partnerLead?.last_attempt_at)}</p> : null}
                {externalEvents.length ? <details className="rounded-lg bg-[var(--surface)] p-2 text-xs"><summary className="cursor-pointer font-bold">سجل أحداث Webhook ({externalEvents.length})</summary><ul className="mt-2 grid gap-2">{externalEvents.map((event, index) => <li key={`${event.received_at}-${index}`}>{event.order_status} · {event.shipment_status} · {new Date(event.received_at).toLocaleString("ar-EG")}{event.processing_error ? ` · ${event.processing_error}` : ""}</li>)}</ul></details> : null}
              </article>
            );
          })}
        </div>
      </div>
      {!orders?.length ? <p className="rounded-xl border border-dashed p-8 text-center text-sm">لا توجد طلبات بعد.</p> : null}
    </section>
  );
}

function formatDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("ar-EG") : "غير متاح";
}

function RecordStatus({ record }: { record: { kind: string; status: string; sent_at: string | null; order_status: string | null; shipment_status: string | null } }) {
  const labels: Record<string, string> = {
    not_sent: "لم يُرسل",
    sending: "قيد الإرسال",
    succeeded: "ناجح",
    failed: "فشل",
    uncertain: "نتيجة غير محسومة",
    deleted: "Lead محذوف",
  };
  return <span className="rounded-full bg-[var(--surface)] px-3 py-1">{record.kind === "lead" ? "Lead" : "Order"}: {labels[record.status] ?? record.status}{record.order_status ? ` · ${record.order_status}` : ""}{record.shipment_status ? ` / ${record.shipment_status}` : ""}{record.sent_at ? ` · ${new Date(record.sent_at).toLocaleString("ar-EG")}` : ""}</span>;
}

function ResolveRetry({ record }: { record: { order_id: string; kind: string } }) {
  return <form action={rearmUncertainCodPartnerRecord} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="order_id" value={record.order_id}/>
    <input type="hidden" name="kind" value={record.kind}/>
    <button className="min-h-9 rounded-lg border border-orange-300 px-3 text-xs font-bold text-orange-800">تحقّقت خارجيًا؛ اسمح بإعادة المحاولة</button>
  </form>;
}

function errorMessage(code: string) {
  if (code === "CODPARTNER_NOT_CONNECTED") return "التكامل غير مفعّل؛ اختبر الاتصال وفعّله من إعدادات COD Partner.";
  if (code === "CODPARTNER_SETTINGS_INCOMPLETE") return "إعداد الدولة والعملة أو قائمة المناطق غير مكتمل.";
  if (code === "CODPARTNER_ORDER_NOT_ELIGIBLE") return "حالة Matjark غير مؤهلة لنوع الإرسال المختار.";
  if (code === "CODPARTNER_ORDER_NOT_FOUND") return "طلب Matjark غير موجود.";
  if (code === "CODPARTNER_LEAD_ALREADY_EXISTS") return "يوجد Lead سابق؛ لا توجد عملية تحويل Lead إلى Order موثقة.";
  if (code === "CODPARTNER_ADDRESS_INCOMPLETE") return "عنوان العميل أو المدينة غير مكتمل.";
  if (code === "CODPARTNER_ADDRESS_MAPPING_MISSING") return "بلد أو مدينة العنوان يحتاجان إلى مطابقة مع COD Partner.";
  if (code === "CODPARTNER_CUSTOMER_INCOMPLETE") return "بيانات العميل غير مكتملة.";
  if (code === "CODPARTNER_PRODUCTS_INCOMPLETE") return "SKU أو كمية أو سعر أحد المنتجات غير مكتمل.";
  if (code === "CODPARTNER_CITY_UNSUPPORTED" || code === "CODPARTNER_COUNTRY_UNSUPPORTED") return "الدولة أو المدينة غير مدعومة؛ حدّث قائمة المناطق أو صحح المطابقة.";
  if (code === "CODPARTNER_AUTH_FAILED" || code === "CODPARTNER_CREDENTIALS_MISSING") return "بيانات المصادقة غير صحيحة أو غير مهيأة.";
  if (code === "CODPARTNER_ZONE_UNSUPPORTED") return "منطقة العنوان غير مدعومة؛ صحح مطابقة COD Partner.";
  if (code === "CODPARTNER_HTTP_422") return "رفض COD Partner بيانات الطلب.";
  return "فشل الإرسال إلى COD Partner.";
}
