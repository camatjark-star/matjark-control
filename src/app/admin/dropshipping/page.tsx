import Link from "next/link";
import { ArrowLeft, Boxes, PackagePlus, Settings2, Truck } from "lucide-react";
import { requireAdminPermission, getMyStaffPermissions } from "@/lib/auth";
import { getSupabaseFetchSnapshot, logServerPerformance, monotonicNow } from "@/lib/performance-diagnostics";
import { GlobalJobRetryForm, GlobalPriceRuleForm, GlobalShippingChargeForm, GlobalSupplierForm, GlobalSupplierStatusForm, Panel, ProviderConnectionActions, ProviderCredentialsForm } from "@/components/admin/dropshipping-forms";

export const dynamic = "force-dynamic";

const providerLabels: Record<string, string> = { aliexpress: "AliExpress", cj: "CJdropshipping", alibaba: "Alibaba.com", dsers: "DSers", "1688": "1688", temu: "Temu" };
const statusLabels: Record<string, string> = { awaiting_access: "بانتظار صلاحية API", credentials_saved: "حُفظت بيانات الربط · لم يُختبر", connected: "اتصال موثق", error: "خطأ اتصال", unsupported: "المسار الرسمي المتاح مهجور" };
const queueStatusLabels: Record<string, string> = { queued: "بانتظار العامل", running: "قيد المعالجة", retry: "بانتظار إعادة المحاولة", completed: "اكتملت", blocked: "متوقفة بانتظار اعتماد API", dead: "تجاوزت حد المحاولات" };
const queueJobLabels: Record<string, string> = { provider_sync: "مزامنة المنصة", stock_sync: "مزامنة المخزون", price_sync: "مزامنة الأسعار", purchase_retry: "إعادة شراء المورد", tracking_sync: "مزامنة التتبع" };
const fulfillmentStatusLabels: Record<string, string> = { awaiting_purchase: "تنتظر الشراء", purchase_approved: "بانتظار الشراء المعتمد", purchased: "تم الشراء", processing: "قيد التجهيز", shipped: "تم الشحن", in_transit: "قيد الشحن", delivered: "وصلت", cancelled: "ملغاة", return_requested: "إرجاع مطلوب", returned: "مرتجعة", failed: "متعذرة" };
const summaryNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const formatEgp = (value: unknown) => `${new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(summaryNumber(value))} ج.م`;

export default async function GlobalDropshippingAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const pageStartedAt = monotonicNow();
  const params = await searchParams;
  const integration = typeof params.integration === "string" ? params.integration : "";
  const dbCode = typeof params.db_code === "string" ? params.db_code : "";
  const oauthCode = typeof params.oauth_code === "string" ? params.oauth_code : "";
  const integrationMessages: Record<string, string> = {
    "credentials-missing": "مفاتيح AliExpress غير جاهزة أو تعذر قراءة بيانات الربط المشفرة.",
    "state-error": "تعذر إنشاء جلسة تفويض AliExpress في قاعدة البيانات.",
    "service-unavailable": "خدمة الربط غير متاحة حاليًا؛ تحقق من إعداد service role في الخادم.",
    "token-exchange-failed": "تعذر تبادل تفويض AliExpress للحصول على التوكن.",
    "oauth-saved": "تم حفظ توكن AliExpress. لم يُختبر Product API بعد، لذلك لم يُعلن الاتصال كمتحقق.",
    "oauth-saved-audit-failed": "تم حفظ التوكن، لكن تعذر تسجيل حدث OAuth في سجل التدقيق.",
  };
  const integrationMessage = integrationMessages[integration] ?? (integration ? `نتيجة عملية التكامل: ${integration}` : "");
  const authStartedAt = monotonicNow();
  const { db, profile } = await requireAdminPermission("catalog.manage", "/admin/dropshipping");
  const permissions = await getMyStaffPermissions(db);
  const authDurationMs = monotonicNow() - authStartedAt;
  const canManageSystem = profile.role === "super_admin" || permissions.includes("system.manage");
  const canManagePricing = profile.role === "super_admin" || permissions.includes("commissions.manage");
  const canManageMoney = profile.role === "super_admin" || permissions.includes("payments.manage");
  const queryDurations: Record<string, number> = {};
  const timedQuery = async <T,>(name: string, query: () => Promise<T> | PromiseLike<T>) => {
    const startedAt = monotonicNow();
    try {
      return await query();
    } finally {
      queryDurations[name] = Number((monotonicNow() - startedAt).toFixed(1));
    }
  };
  const [providersResult, suppliersResult, jobsResult, queueResult, productCountResult, publishedCountResult, pendingCountResult, fulfillmentCountResult, shippingRateResult, operationsSummaryResult] = await Promise.all([
    timedQuery("providers", () => db.from("global_dropship_providers").select("id,display_name,integration_status,public_status_message,last_verified_at,last_error_code,capabilities").order("id")),
    timedQuery("suppliers", () => db.from("global_dropship_suppliers").select("id,provider_id,display_name,external_supplier_id,source_country,status,created_at").order("created_at", { ascending: false }).limit(50)),
    timedQuery("importJobs", () => db.from("global_import_jobs").select("id,provider_id,source_type,status,input_count,imported_count,duplicate_count,error_count,created_at").order("created_at", { ascending: false }).limit(10)),
    timedQuery("backgroundJobs", () => db.from("global_background_jobs").select("id,job_type,provider_id,status,attempts,max_attempts,last_error_code,created_at").order("created_at", { ascending: false }).limit(20)),
    timedQuery("productSources", () => db.from("global_product_sources").select("product_id", { count: "exact", head: true })),
    timedQuery("publishedSources", () => db.from("global_product_sources").select("product_id", { count: "exact", head: true }).eq("source_status", "published")),
    timedQuery("pendingSources", () => db.from("global_product_sources").select("product_id", { count: "exact", head: true }).in("source_status", ["draft", "review"])),
    timedQuery("fulfillments", () => db.from("global_fulfillments").select("id", { count: "exact", head: true })),
    timedQuery("globalShippingRate", () => db.rpc("get_global_shipping_charge_rate")),
    timedQuery("operationsSummary", () => db.rpc("get_global_operations_dashboard_summary")),
  ]);
  logServerPerformance("matjark_dropshipping_admin", () => ({
    requestId: crypto.randomUUID(),
    authDurationMs: Number(authDurationMs.toFixed(1)),
    queryDurations,
    supabaseRequests: getSupabaseFetchSnapshot(db),
    totalDataMs: Number((monotonicNow() - pageStartedAt).toFixed(1)),
  }));
  const providers = providersResult?.data ?? [];
  const suppliers = suppliersResult?.data ?? [];
  const jobs = jobsResult?.data ?? [];
  const queueJobs = queueResult?.data ?? [];
  const providerError = providersResult?.error;
  const supplierError = suppliersResult?.error;
  const jobsError = jobsResult?.error;
  const queueError = queueResult?.error;
  const productCount = productCountResult?.count ?? null;
  const publishedProductCount = publishedCountResult?.count ?? null;
  const pendingProductCount = pendingCountResult?.count ?? null;
  const fulfillmentCount = fulfillmentCountResult?.count ?? null;
  const operationsSummary = operationsSummaryResult?.data as null | {
    aliexpress_token_active?: boolean;
    products?: { total?: number; published?: number; review?: number; draft?: number; unavailable?: number; needs_sync?: number };
    fulfillments?: { total?: number; by_status?: Record<string, number>; new_orders?: number; delayed?: number; awaiting_purchase?: number };
    finance?: { available?: boolean; sales_egp?: number; collected_egp?: number; receivable_egp?: number; expected_supplier_cost_egp?: number; actual_recorded_cost_egp?: number; actual_shipping_egp?: number; actual_fees_egp?: number; refunds_egp?: number; expected_profit_egp?: number; profit_after_recorded_cost_egp?: number };
    alerts?: { provider_errors?: number; tokens_expiring_24h?: number; low_stock?: number; stale_products?: number; late_shipments?: number; purchase_approvals?: number; failed_payments?: number; failed_import_jobs?: number; failed_or_blocked_jobs?: number; collection_differences_tracked?: boolean; supplier_wallet_balances_tracked?: boolean; supplier_price_change_alerts_tracked?: boolean };
  };
  const operationsSummaryError = operationsSummaryResult?.error;
  const providerIsConnected = (provider: (typeof providers)[number]) => {
    if (provider.integration_status !== "connected") return false;
    if (provider.id !== "aliexpress") return true;
    return operationsSummary?.aliexpress_token_active === true;
  };
  const visibleProviderStatus = (provider: (typeof providers)[number]) => providerIsConnected(provider)
    ? "connected"
    : provider.id === "aliexpress" && provider.integration_status === "connected" ? "credentials_saved" : provider.integration_status;
  const aliexpressProvider = providers.find(provider => provider.id === "aliexpress");
  const staleAliExpressCredentialAlert = integration === "credentials-missing"
    && aliexpressProvider?.public_status_message?.includes("حُفظت بيانات OAuth المشفرة") === true;
  const visibleIntegrationMessage = staleAliExpressCredentialAlert ? "" : integrationMessage;

  return <section dir="rtl" className="grid min-w-0 gap-5">
    {visibleIntegrationMessage ? <p role={integration === "credentials-missing" || integration === "state-error" ? "alert" : "status"} className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm leading-6 text-orange-950">{visibleIntegrationMessage}{dbCode ? ` (رمز آمن: ${dbCode})` : ""}{oauthCode ? ` (تشخيص OAuth: ${oauthCode})` : ""}</p> : null}
    <header className="overflow-hidden rounded-2xl border border-[#34373a] bg-[#282a2d] p-5 text-white shadow-[0_14px_40px_rgba(36,39,43,.12)] sm:p-7"><div className="flex flex-wrap items-end justify-between gap-5"><div className="min-w-0"><p className="text-xs font-bold text-[#c4df8c]">كتالوج مركزي مستقل عن المتاجر اليدوية</p><h1 className="mt-2 text-2xl font-black tracking-normal sm:text-3xl">الدروب شيبنج العالمي</h1><p className="mt-2 max-w-2xl text-sm leading-7 text-white/70">إدارة المنصات والموردين والمنتجات والتوريد الدولي من مساحة تشغيل واحدة.</p></div><div className="grid w-full grid-cols-2 gap-2 sm:w-auto"><Link href="/admin/dropshipping/products" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/10 px-4 text-sm font-bold"><Boxes size={16}/>المنتجات</Link><Link href="/admin/dropshipping/orders" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white"><Truck size={16}/>التوريد</Link></div></div></header>
    <nav aria-label="إعدادات العمليات العالمية" className="grid gap-2 sm:grid-cols-2"><Link href="/admin/dropshipping/moq" className="rounded-xl border border-[var(--line)] p-4 text-sm font-bold hover:border-[var(--brand-orange)]">قواعد الحد الأدنى للطلب MOQ<span className="mt-1 block text-xs font-normal text-[var(--muted)]">تتحقق منها قاعدة البيانات قبل إتمام الطلب الدولي.</span></Link></nav>
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">مصادر مسجلة</p><b className="mt-1 block text-2xl">{operationsSummary?.products?.total ?? productCount ?? "—"}</b></div><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">منتجات منشورة</p><b className="mt-1 block text-2xl">{operationsSummary?.products?.published ?? publishedProductCount ?? "—"}</b></div><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">مراجعة / مسودات</p><b className="mt-1 block text-2xl">{operationsSummary ? `${summaryNumber(operationsSummary.products?.review)} / ${summaryNumber(operationsSummary.products?.draft)}` : pendingProductCount ?? "—"}</b></div><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">الموردون المتصلون فعليًا</p><b className="mt-1 block text-2xl">{providers?.filter(providerIsConnected).length ?? 0}</b></div><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">عمليات التوريد</p><b className="mt-1 block text-2xl">{operationsSummary?.fulfillments?.total ?? fulfillmentCount ?? "—"}</b></div><div className="rounded-2xl border border-[var(--line)] p-4"><p className="text-xs text-[var(--muted)]">عمليات الاستيراد الأخيرة</p><b className="mt-1 block text-2xl">{jobs?.length ?? "—"}</b></div></div>
    {operationsSummaryError ? <p role="alert" className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm leading-6 text-orange-950">ملخص العمليات غير متاح. طبّق Migration 0127 على قاعدة الاختبار ثم أعد تحميل اللوحة.</p> : null}
    {operationsSummary ? <>
      <Panel title="حالة الطلبات العالمية">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">{Object.entries(operationsSummary.fulfillments?.by_status ?? {}).map(([status, count]) => <div key={status} className="rounded-xl bg-[var(--surface)] p-3"><p className="text-xs text-[var(--muted)]">{fulfillmentStatusLabels[status] ?? status}</p><b className="mt-1 block text-xl">{summaryNumber(count)}</b></div>)}</div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm"><span>طلبات جديدة خلال 24 ساعة: <b>{summaryNumber(operationsSummary.fulfillments?.new_orders)}</b></span><span>تنتظر الشراء: <b>{summaryNumber(operationsSummary.fulfillments?.awaiting_purchase)}</b></span><span>متأخرة: <b>{summaryNumber(operationsSummary.fulfillments?.delayed)}</b></span></div>
      </Panel>
      {canManageMoney && operationsSummary.finance?.available ? <Panel title="الملخص المالي المسجل">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{[
          ["المبيعات المسجلة", operationsSummary.finance.sales_egp],
          ["المحصل من دفعات مؤكدة", operationsSummary.finance.collected_egp],
          ["المستحق حسب سجلات الدفع", operationsSummary.finance.receivable_egp],
          ["تكلفة المورد والشحن المتوقعة", operationsSummary.finance.expected_supplier_cost_egp],
          ["تكاليف فعلية مدونة", operationsSummary.finance.actual_recorded_cost_egp],
          ["شحن دولي فعلي مدون", operationsSummary.finance.actual_shipping_egp],
          ["رسوم فعلية مدونة", operationsSummary.finance.actual_fees_egp],
          ["استردادات مدونة", operationsSummary.finance.refunds_egp],
          ["ربح متوقع تقريبي", operationsSummary.finance.expected_profit_egp],
          ["ربح بعد القيود المسجلة", operationsSummary.finance.profit_after_recorded_cost_egp],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl bg-[var(--surface)] p-3"><p className="text-xs leading-5 text-[var(--muted)]">{label}</p><b className="mt-1 block text-sm">{formatEgp(value)}</b></div>)}</div>
        <p className="mt-3 text-xs leading-6 text-[var(--muted)]">هذه الأرقام تجميع للسجلات الحالية. لا يسجل النظام بعد أرصدة محافظ الموردين أو فروق التحصيل أو رسوم التجميع والجمرك كفئات مالية مستقلة.</p>
      </Panel> : null}
      <Panel title="تنبيهات التشغيل وحدود التتبع">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[
          ["أخطاء المنصات", operationsSummary.alerts?.provider_errors],
          ["Tokens تنتهي خلال 24 ساعة", operationsSummary.alerts?.tokens_expiring_24h],
          ["منتجات بلا مخزون", operationsSummary.alerts?.low_stock],
          ["منتجات تحتاج مزامنة", operationsSummary.alerts?.stale_products],
          ["شحنات متأخرة", operationsSummary.alerts?.late_shipments],
          ["طلبات تنتظر الشراء", operationsSummary.alerts?.purchase_approvals],
          ["دفعات فاشلة", operationsSummary.alerts?.failed_payments],
          ["استيرادات فاشلة أو جزئية", operationsSummary.alerts?.failed_import_jobs],
          ["مهام فاشلة أو محجوبة", operationsSummary.alerts?.failed_or_blocked_jobs],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl bg-[var(--surface)] p-3"><p className="text-xs leading-5 text-[var(--muted)]">{label}</p><b className="mt-1 block text-xl">{summaryNumber(value)}</b></div>)}</div>
        <p className="mt-3 text-xs leading-6 text-[var(--muted)]">فروق التحصيل، تمويل المورد، وتغيرات أسعار المورد غير متاحة للتنبيه لأن النظام لا يسجل هذه البيانات بعد.</p>
      </Panel>
    </> : null}
    {providerError || supplierError || jobsError || queueError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm text-orange-900">تعذر تحميل جزء من بيانات الدروب شيبنج. تحقق من تطبيق Migration 0108 على بيئة الاختبار.</p> : null}
    <Panel title="منصات التوريد وحالة الربط">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">{(providers ?? []).map(provider=>{const displayStatus=visibleProviderStatus(provider);const tokenUnavailable=provider.id==="aliexpress"&&provider.integration_status==="connected"&&displayStatus!=="connected";return <article key={provider.id} className="rounded-2xl border border-[var(--line)] p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-black">{provider.display_name}</h3><p className="mt-1 text-xs text-[var(--muted)]">{statusLabels[displayStatus] ?? displayStatus}</p></div><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${displayStatus === "connected" ? "bg-[#eef5df] text-[#42620f]" : "bg-orange-50 text-[#9a5811]"}`}>{displayStatus === "connected" ? "موثق" : "غير متصل"}</span></div><p className="mt-3 text-xs leading-6 text-[var(--muted)]">{tokenUnavailable ? "جلسة OAuth غير نشطة أو منتهية؛ أعد التفويض ثم اختبر Product API." : provider.public_status_message}</p>{provider.last_verified_at && displayStatus === "connected" ? <p className="mt-2 text-[11px] text-[var(--muted)]">آخر اختبار اتصال ناجح: {new Date(provider.last_verified_at).toLocaleString("ar-EG")}</p> : null}{provider.last_error_code ? <p className="mt-2 text-[11px] text-[#9a5811]" dir="ltr">رمز آخر خطأ: {provider.last_error_code}</p> : null}{canManageSystem && ["cj","aliexpress","alibaba","dsers","1688","temu"].includes(provider.id) ? <ProviderCredentialsForm providerId={provider.id} providerName={provider.display_name}/> : null}{canManageSystem && ["cj", "aliexpress"].includes(provider.id) ? <ProviderConnectionActions providerId={provider.id}/> : null}{canManageSystem && provider.id === "__legacy_aliexpress__" ? <div className="mt-3 grid gap-2"><a href="/api/integrations/aliexpress/start" className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[var(--brand-orange)] px-3 text-sm font-bold text-white">بدء تفويض AliExpress</a><div className="grid grid-cols-2 gap-2"><form action="/api/integrations/aliexpress/refresh" method="post"><button className="min-h-10 w-full rounded-xl border border-[var(--line)] px-3 text-xs font-bold" type="submit">تجديد التوكن</button></form><form action="/api/integrations/aliexpress/disconnect" method="post"><button className="min-h-10 w-full rounded-xl border border-red-200 px-3 text-xs font-bold text-red-700" type="submit">فصل الحساب</button></form></div></div> : null}</article>})}</div>
      <p className="rounded-xl bg-[#fff7ed] p-3 text-xs leading-6 text-[#8a4d0b]">يدعم CJ الاتصال الخادمي والبحث والتفاصيل والمتغيرات والمخزون وعروض الشحن بعد اختبار API فعلي، دون شراء آلي. يعمل OAuth لـ AliExpress داخل لوحة الإدارة؛ البحث والتفاصيل يتطلبان تفعيل طرق API المناسبة لحساب التطبيق. DSers منفصل وبانتظار اعتماد قناة البيع المخصصة، ولا يوقف مسار AliExpress.</p>
    </Panel>
    <Panel title="الموردون المسجلون"><GlobalSupplierForm providers={(providers ?? []).map(p=>({id:p.id,display_name:p.display_name}))}/>{(suppliers ?? []).length ? <div className="overflow-x-auto"><table className="w-full min-w-[42rem] text-right text-sm"><thead><tr className="border-b border-[var(--line)] text-xs text-[var(--muted)]"><th className="p-3">المورد</th><th className="p-3">المنصة</th><th className="p-3">المعرّف</th><th className="p-3">الدولة</th><th className="p-3">الحالة والإدارة</th></tr></thead><tbody>{suppliers?.map(s=><tr key={s.id} className="border-b border-[var(--line)] last:border-0"><td className="p-3 font-bold">{s.display_name}</td><td className="p-3">{providerLabels[s.provider_id] ?? s.provider_id}</td><td className="p-3 font-mono text-xs" dir="ltr">{s.external_supplier_id || "—"}</td><td className="p-3" dir="ltr">{s.source_country || "—"}</td><td className="min-w-48 p-3"><GlobalSupplierStatusForm supplierId={s.id} status={s.status}/></td></tr>)}</tbody></table></div> : <p className="rounded-xl bg-[var(--surface)] p-4 text-sm text-[var(--muted)]">لم يُسجل مورد حتى الآن.</p>}</Panel>
    {canManagePricing ? <Panel title="محرك الهوامش وقواعد السعر"><p className="text-xs leading-6 text-[var(--muted)]">الأولوية: الخيار ← المنتج ← المورد ← التصنيف ← المنصة ← العامة. يحفظ المنتج تكلفة التوريد وسعر الصرف والقاعدة المطبقة وقت الاستيراد.</p><GlobalPriceRuleForm providers={(providers ?? []).map(p=>({id:p.id,display_name:p.display_name}))}/></Panel> : null}
    <Panel title="رسوم شحن المنتجات العالمية"><p className="mb-3 text-xs leading-6 text-[var(--muted)]">تُحسب النسبة من مجموع شحن الموردين بعد تحويله إلى الجنيه، وتُجمع حسب بلد المنشأ. لا تُضاف إلى سعر المنتج؛ تظهر كبند شحن مستقل وتُثبت للطلب وقت الدفع. ينطبق الإعداد على جميع الموردين العالميين.</p>{shippingRateResult.error ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm text-orange-900">تعذر تحميل نسبة الشحن. تحقق من تطبيق Migration 0121.</p> : <GlobalShippingChargeForm initialRate={Number(shippingRateResult.data ?? 70)}/>}</Panel>
    <Panel title="عمليات الاستيراد الأخيرة">{(jobs ?? []).length ? <div className="grid gap-2">{jobs?.map(job=><div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-3 text-sm"><span className="font-bold">{providerLabels[job.provider_id] ?? job.provider_id} · {job.source_type}</span><span>{job.status} · {job.imported_count}/{job.input_count} · مكرر {job.duplicate_count} · أخطاء {job.error_count}</span><time className="text-xs text-[var(--muted)]">{new Date(job.created_at).toLocaleString("ar-EG")}</time></div>)}</div> : <p className="text-sm text-[var(--muted)]">لا توجد عمليات استيراد مسجلة.</p>}<Link href="/admin/dropshipping/products/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white"><PackagePlus size={16}/>استيراد منتج للمراجعة<ArrowLeft size={16}/></Link>{canManageSystem ? <p className="text-xs text-[var(--muted)]"><Settings2 size={14} className="ml-1 inline"/>مفاتيح الربط تُحفظ مشفرة خادميًا فقط ولا تظهر بعد الحفظ.</p> : null}</Panel>
    <Panel title="طابور المزامنة ومحاولات التشغيل">
      <p className="text-xs leading-6 text-[var(--muted)]">يمكن جدولة العامل عبر POST محمي إلى <code dir="ltr">/api/admin/dropshipping/jobs/dispatch</code>. بعد اعتماد المسؤول، CJ فقط ينشئ طلبًا غير مدفوع مباشرةً من سجل التوريد؛ لا يُخصم رصيد CJ. مزامنة CJ المجدولة وإعادة المحاولة عبر العامل غير موصولتين بعد، والمنصات الأخرى تبقى في مسار الشراء اليدوي حتى اعتماد API رسمي.</p>
      {queueJobs?.length ? <div className="grid gap-2">{queueJobs.map(job=><article key={job.id} className="grid gap-2 rounded-xl bg-[var(--surface)] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><p className="text-sm font-bold">{queueJobLabels[job.job_type] ?? job.job_type} · {providerLabels[job.provider_id ?? ""] ?? job.provider_id ?? "—"}</p><p className="mt-1 text-xs text-[var(--muted)]">{queueStatusLabels[job.status] ?? job.status} · المحاولة {job.attempts}/{job.max_attempts}{job.last_error_code ? ` · ${job.last_error_code}` : ""}</p></div>{["blocked", "dead", "retry"].includes(job.status) && job.attempts < job.max_attempts && !["provider_capability_not_approved", "provider_adapter_not_implemented", "job_worker_not_implemented"].includes(job.last_error_code ?? "") ? <GlobalJobRetryForm jobId={job.id}/> : null}</article>)}</div> : <p className="rounded-xl border border-dashed border-[var(--line)] p-4 text-sm text-[var(--muted)]">لا توجد مهام خلفية بعد. يظل تشغيل مزامنة المورد متوقفًا حتى تفعيل Adapter رسمي معتمد.</p>}
    </Panel>
  </section>;
}
