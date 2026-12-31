import Image from "next/image";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { formatPrice, localized } from "@/lib/marketplace";
import { paymentMethodLabel, paymentStatusLabel } from "@/lib/localization";
import { PaymentReceiptUpload } from "@/components/account/payment-receipt-upload";
import { InvoiceImageDownloadButton } from "@/components/account/invoice-image-download-button";
import { archiveInvoice } from "@/lib/invoice-archive";
export async function InvoiceDocument({ id, preview = false, access = "customer" }: { id: string; preview?: boolean; access?: "customer" | "merchant" | "admin" }) {
  const { db, user } = await requireUser();
  const { data: order, error: orderError } = await db.from("orders").select("id,order_number,customer_id,vendor_id,local_store_id,fulfillment_type,total_amount,subtotal,tax_amount,delivery_fee,discount_amount,coupon_code,payment_method,payment_status,created_at,customer:profiles!orders_customer_id_fkey(full_name,email,phone),vendor:vendors(business_name,email,phone,store_address,logo_url),local_store:local_category_stores!orders_local_store_id_fkey(name),items:order_items(id,product_name,quantity,unit_price,tax_amount,discount_amount,total_amount)")
    .eq("id", id).maybeSingle();
  if (!order || orderError) notFound();
  const globalFulfillment = order.fulfillment_type === "global"
    ? await db.from("global_fulfillments").select("origin_country_snapshot,customer_shipping_fee_snapshot_egp,shipping_deposit_rate_snapshot_percent,shipping_deposit_amount_snapshot_egp,cash_on_delivery_amount_snapshot_egp,transfer_collected_snapshot_egp,cash_collected_snapshot_egp,remaining_balance_snapshot_egp").eq("order_id", order.id).maybeSingle()
    : { data: null, error: null };
  if (globalFulfillment.error) throw globalFulfillment.error;
  const originCountry = globalFulfillment.data?.origin_country_snapshot;
  const isCustomer = order.customer_id === user.id;
  let canViewOrder = isCustomer;
  let canReviewPayments = isCustomer;
  if (!isCustomer && access === "merchant") {
    const { data: vendor } = await db.from("vendors").select("id").eq("owner_id", user.id).eq("status", "approved").maybeSingle();
    canViewOrder = vendor?.id === order.vendor_id;
  }
  if (!isCustomer && access === "admin") {
    const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (profile?.role === "super_admin") canViewOrder = true;
    else if (profile?.role === "admin") canViewOrder = (await db.rpc("has_staff_permission", { p_permission: "orders.manage" })).data === true;
  }
  if (!isCustomer) {
    const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (profile?.role === "super_admin") {
      canViewOrder = true;
      canReviewPayments = true;
    } else if (profile?.role === "admin") {
      const [{ data: orderPermission }, { data: paymentPermission }] = await Promise.all([
        db.rpc("has_staff_permission", { p_permission: "orders.manage" }),
        db.rpc("has_staff_permission", { p_permission: "payments.manage" }),
      ]);
      canViewOrder = orderPermission === true;
      canReviewPayments = paymentPermission === true;
    } else if (profile?.role === "vendor" && access !== "merchant") {
      const { data: vendor } = await db.from("vendors").select("id").eq("owner_id", user.id).eq("status", "approved").maybeSingle();
      canViewOrder = vendor?.id === order.vendor_id;
    }
  }
  if (!canViewOrder) notFound();
  const [{ data: invoice }, { data: payments }, { data: checkoutDetails }] = await Promise.all([
    db.from("invoices").select("id,invoice_number,created_at,pdf_storage_path").eq("order_id", order.id).maybeSingle(),
    db.from("payments").select("id,provider_reference,status,amount,currency,method,payment_component,receipt_path,receipt_submitted_at").eq("order_id", order.id).order("created_at"),
    db.rpc("get_public_checkout_details"),
  ]);
  const orderPayments = payments ?? [];
  const paymentMethods = (checkoutDetails as { methods?: { id: string; label: string; account: string; account_name: string; instructions: string; qr_url: string }[] } | null)?.methods ?? [];
  if (invoice && !invoice.pdf_storage_path) {
    try { await archiveInvoice(invoice.id); } catch { /* Invoice viewing and printing remain available during archive outages. */ }
  }
  const receipts = await Promise.all(orderPayments.map(async (row) => {
    if (!row.receipt_path || !canReviewPayments) return [row.id, null] as const;
    const { data } = await db.storage.from("payment-receipts").createSignedUrl(row.receipt_path, 300);
    return [row.id, data?.signedUrl ?? null] as const;
  }));
  const receiptUrls = new Map(receipts);
  let customer = Array.isArray(order.customer) ? order.customer[0] : order.customer;
  if (!isCustomer && access === "merchant") {
    const { data: contacts, error } = await db.rpc("get_merchant_order_customer_contacts", { p_order_ids: [order.id] });
    if (error) throw error;
    const contact = contacts?.[0];
    if (contact) customer = { full_name: contact.customer_name, email: contact.customer_email, phone: contact.customer_phone };
  } else if (!isCustomer && access === "admin") {
    const { data: contacts, error } = await db.rpc("get_admin_order_customer_contacts", { p_order_ids: [order.id] });
    if (error) throw error;
    const contact = contacts?.[0];
    if (contact) customer = { full_name: contact.customer_name, email: contact.customer_email, phone: contact.customer_phone };
  }
  const store = Array.isArray(order.vendor) ? order.vendor[0] : order.vendor;
  const localStore = Array.isArray(order.local_store) ? order.local_store[0] : order.local_store;
  const storeName = store?.business_name || (localStore ? localized(localStore.name) : order.fulfillment_type === 'global' ? 'منتجات عالمية' : 'متجر');
  const items = order.items ?? [];
  return <main dir="rtl" className={`mx-auto max-w-3xl px-4 py-8 print:max-w-none print:p-0 ${preview ? "invoice-preview" : ""}`}>
    {access === "customer" && isCustomer && invoice ? <div className="mb-4 flex justify-end print:hidden"><InvoiceImageDownloadButton targetId={`invoice-${order.id}`} invoiceNumber={invoice.invoice_number} /></div> : null}
    <article id={`invoice-${order.id}`} className="rounded-2xl border border-[var(--line)] bg-white p-6 print:rounded-none print:border-0 print:p-0 sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5"><div className="flex items-center gap-3">{store?.logo_url ? <Image src={store.logo_url} alt="شعار المتجر" width={56} height={56} unoptimized className="h-14 w-14 rounded-xl object-contain" /> : null}<div><p className="text-xs font-bold text-[var(--brand-orange)]">متجرك | فاتورة</p><h1 className="mt-1 text-2xl font-black">فاتورة الطلب</h1><p className="mt-2 text-sm text-[var(--muted)]">رقم الفاتورة: {invoice?.invoice_number ?? order.order_number}</p></div></div><div className="text-sm"><p>رقم الطلب: <b>{order.order_number}</b></p><p className="mt-1">التاريخ: {new Date(invoice?.created_at ?? order.created_at).toLocaleDateString("ar-EG")}</p></div></header>
      <section className="grid gap-4 py-5 sm:grid-cols-2"><div><h2 className="text-xs font-bold text-[var(--muted)]">بيانات العميل</h2><p className="mt-1 font-bold">{customer?.full_name || "عميل"}</p>{customer?.phone ? <p className="text-sm">رقم الهاتف: <span dir="ltr">{customer.phone}</span></p> : null}<p className="text-sm">{customer?.email || ""}</p></div><div><h2 className="text-xs font-bold text-[var(--muted)]">المتجر</h2><p className="mt-1 font-bold">{storeName}</p><p className="text-sm">{store?.phone || ""}</p><p className="text-sm">{store?.store_address || ""}</p></div></section>
      {order.fulfillment_type === "global" ? <p className="mb-2 rounded-xl bg-[#f4f7eb] p-3 text-xs font-bold text-[#42620f]">المنتجات الدولية · بلد المنشأ: {originCountry && originCountry !== "ZZ" ? originCountry : "غير محدد"}</p> : <p className="mb-2 rounded-xl bg-[var(--surface)] p-3 text-xs font-bold">المنتجات المحلية</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[32rem] text-right text-sm"><thead><tr className="border-y border-[var(--line)] text-xs text-[var(--muted)]"><th className="py-3">المنتج</th><th className="py-3">الكمية</th><th className="py-3">سعر الوحدة</th><th className="py-3">الخصم</th><th className="py-3">الإجمالي</th></tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-b border-[var(--line)]"><td className="py-3 font-bold">{localized(item.product_name as string | Record<string, string>)}</td><td className="py-3">{item.quantity}</td><td className="py-3">{formatPrice(Number(item.unit_price))}</td><td className="py-3">{formatPrice(Number(item.discount_amount))}</td><td className="py-3">{formatPrice(Number(item.total_amount))}</td></tr>)}</tbody></table></div>
      <section className="ms-auto mt-5 grid max-w-sm gap-2 text-sm"><p className="flex justify-between"><span>المنتجات قبل الخصم</span><b>{formatPrice(Number(order.subtotal))}</b></p>{Number(order.tax_amount) ? <p className="flex justify-between"><span>الضريبة</span><b>{formatPrice(Number(order.tax_amount))}</b></p> : null}{Number(order.discount_amount) ? <p className="flex justify-between text-green-800"><span>الخصم {order.coupon_code ? `(${order.coupon_code})` : ""}</span><b>−{formatPrice(Number(order.discount_amount))}</b></p> : null}{order.fulfillment_type !== "global" ? <p className="flex justify-between"><span>التوصيل المحلي</span><b>{formatPrice(Number(order.delivery_fee))}</b></p> : <><p className="flex justify-between"><span>الشحن الدولي</span><b>{formatPrice(Number(globalFulfillment.data?.customer_shipping_fee_snapshot_egp ?? order.delivery_fee))}</b></p>{Number(globalFulfillment.data?.shipping_deposit_amount_snapshot_egp) > 0 ? <p className="flex justify-between"><span>عربون الشحن المدفوع إلكترونيًا ({Number(globalFulfillment.data?.shipping_deposit_rate_snapshot_percent)}٪)</span><b>{formatPrice(Number(globalFulfillment.data?.shipping_deposit_amount_snapshot_egp))}</b></p> : null}{Number(globalFulfillment.data?.cash_on_delivery_amount_snapshot_egp) > 0 ? <p className="flex justify-between"><span>المتبقي نقدًا عند الاستلام</span><b>{formatPrice(Number(globalFulfillment.data?.cash_on_delivery_amount_snapshot_egp))}</b></p> : null}</>}<p className="flex justify-between border-t border-[var(--line)] pt-3 text-base"><span className="font-extrabold">الإجمالي النهائي</span><b>{formatPrice(Number(order.total_amount))}</b></p>{order.fulfillment_type === "global" ? <><p className="flex justify-between text-xs text-[var(--muted)]"><span>المحصّل إلكترونيًا</span><b>{formatPrice(Number(globalFulfillment.data?.transfer_collected_snapshot_egp))}</b></p><p className="flex justify-between text-xs text-[var(--muted)]"><span>المتبقي على الطلب</span><b>{formatPrice(Number(globalFulfillment.data?.remaining_balance_snapshot_egp))}</b></p></> : null}<p className="text-xs text-[var(--muted)]">طريقة الدفع: {paymentMethodLabel(order.payment_method)} · الحالة: {paymentStatusLabel(order.payment_status)}</p>{orderPayments.filter((row) => row.provider_reference).map((row) => <p key={row.id} className="text-xs text-[var(--muted)]">مرجع الدفع: {row.provider_reference}</p>)}</section>
    </article>
    {orderPayments.length ? <section className="print:hidden">
      {isCustomer ? orderPayments.filter((row) => row.method !== "cash").map((row) => {
        const details = paymentMethods.find((method) => method.id === row.method);
        const signedUrl = receiptUrls.get(row.id) ?? null;
        return <div key={row.id} className="mt-4 rounded-2xl border border-[var(--line)] bg-[#fff9ef] p-4"><h2 className="font-extrabold">{row.payment_component === "global_shipping_deposit" ? "بيانات تحويل عربون الشحن" : "بيانات التحويل"} · {formatPrice(Number(row.amount))}</h2>{details ? <><p className="mt-1 text-sm">{details.label}</p>{details.account ? <p dir="ltr" className="mt-2 text-lg font-black">{details.account}</p> : null}{details.account_name ? <p className="mt-1 text-sm text-[var(--muted)]">{details.account_name}</p> : null}{details.instructions ? <p className="mt-2 whitespace-pre-line text-sm leading-6">{details.instructions}</p> : null}{details.qr_url?.startsWith("/") ? <Image src={details.qr_url} alt="رمز الدفع" width={128} height={128} className="mt-3 rounded-xl" /> : null}</> : null}{signedUrl ? <div className="mt-4 flex items-center gap-3 rounded-xl border border-[var(--line)] bg-white p-3"><Image src={signedUrl} alt="إيصال التحويل" width={72} height={72} unoptimized className="h-18 w-18 rounded-lg object-cover"/><a href={signedUrl} target="_blank" rel="noreferrer" className="text-sm font-bold text-[var(--brand-orange)]">فتح إيصال التحويل</a></div> : null}<PaymentReceiptUpload orderId={order.id} paymentId={row.id} method={row.method} status={row.status} receiptUrl={signedUrl}/></div>;
      }) : null}
    </section> : null}
  </main>;
}
