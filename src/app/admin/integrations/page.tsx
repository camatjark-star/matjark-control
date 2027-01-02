import Link from "next/link";
import {
  ArrowUpLeft,
  Boxes,
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  ExternalLink,
  Globe2,
  KeyRound,
  PackageCheck,
  PlugZap,
  ShieldCheck,
  Store,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { getMyStaffPermissions, requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { dropshippingProviders, type DropshippingProviderCode } from "@/lib/dropshipping/providers";
import { ProviderConnectionActions, ProviderCredentialsForm } from "@/components/admin/provider-connection-forms";
import { savePendingLocalSupplierCredential, saveSafkaApiKey, saveSafkaCodPolicy, startSafkaConnection, testSafkaConnection, saveMsweqCredentials, testMsweqConnection, syncMsweqCatalog } from "@/app/admin/local-dropshipping/actions";
import { getLocalSupplierStatus } from "@/lib/integrations/local-suppliers/status";

export const dynamic = "force-dynamic";

type StatusKind = "connected" | "setup" | "approval" | "unavailable" | "error" | "paused";
type DisplayStatus = { kind: StatusKind; label: string };
type ProviderRow = {
  id: string;
  display_name: string;
  integration_status: string;
  public_status_message: string | null;
  last_verified_at: string | null;
  last_sync_at?: string | null;
  last_error_code: string | null;
  capabilities: unknown;
  customer_cod_supported?: boolean;
  customer_cod_terms?: string | null;
};

const localPlatforms = [
  { id: "safka", name: "صفقة Safqa", icon: Store, setup: "يمكن ربط الحساب أو حفظ مفتاح Public API، ثم اختبار قراءة المنتجات ومزامنة الكتالوج." },
  { id: "taager", name: "تاجر Taager", icon: Boxes, setup: "تسجيل المورد وبياناته متاح؛ الربط الآلي ينتظر واجهة API موثقة من المنصة." },
  { id: "angazny", name: "أنجزني Angazny", icon: PackageCheck, setup: "تسجيل المورد وبياناته متاح؛ الربط الآلي ينتظر واجهة API موثقة من المنصة." },
  { id: "msweq", name: "مسوق Msweq", icon: Globe2, setup: "اربط API Partner وWebhook، واختبر المخزون والمنتجات والإشعارات." },
] as const;

const globalStyles: Record<DropshippingProviderCode, { icon: LucideIcon; mark: string; accent: string }> = {
  aliexpress: { icon: Globe2, mark: "bg-orange-100 text-orange-700", accent: "border-t-orange-500" },
  cj: { icon: Boxes, mark: "bg-cyan-100 text-cyan-800", accent: "border-t-cyan-600" },
  alibaba: { icon: Store, mark: "bg-amber-100 text-amber-800", accent: "border-t-amber-500" },
  dsers: { icon: PackageCheck, mark: "bg-indigo-100 text-indigo-800", accent: "border-t-indigo-500" },
  "1688": { icon: Boxes, mark: "bg-red-100 text-red-800", accent: "border-t-red-500" },
  temu: { icon: Globe2, mark: "bg-violet-100 text-violet-800", accent: "border-t-violet-500" },
};

const capabilityLabels: Record<string, string> = {
  search_products: "بحث المنتجات",
  read_product: "تفاصيل المنتج",
  read_variants: "المتغيرات",
  read_inventory: "المخزون",
  read_shipping_quote: "عرض الشحن",
  create_supplier_order: "إرسال طلب توريد",
  read_tracking: "التتبع",
  webhooks: "Webhooks",
};

const statusStyle: Record<StatusKind, string> = {
  connected: "border-[#cce0a8] bg-[#eef5df] text-[#496720]",
  setup: "border-orange-200 bg-orange-50 text-orange-800",
  approval: "border-sky-200 bg-sky-50 text-sky-800",
  unavailable: "border-[var(--line)] bg-[var(--surface)] text-[var(--muted)]",
  error: "border-red-200 bg-red-50 text-red-800",
  paused: "border-[var(--line)] bg-[var(--surface)] text-[var(--muted)]",
};

const statusLabels: Record<string, string> = {
  awaiting_access: "بانتظار صلاحية API",
  credentials_saved: "حُفظت البيانات · يلزم الاختبار",
  connected: "اتصال موثق",
  error: "تعذر الاتصال",
  unsupported: "واجهة API غير مدعومة",
  not_connected: "غير مربوط",
  needs_configuration: "يحتاج إعدادًا",
  testing: "قيد الاختبار",
  paused: "متوقف مؤقتًا",
  access_required: "بانتظار اعتماد API",
};

function getGlobalStatus(
  code: DropshippingProviderCode,
  readiness: (typeof dropshippingProviders)[DropshippingProviderCode]["readiness"],
  row?: ProviderRow,
): DisplayStatus {
  if (readiness === "unsupported_current_api") return { kind: "unavailable", label: "واجهة التوريد غير معتمدة" };
  const state = row?.integration_status;
  if (state === "error") return { kind: "error", label: "تعذر الاتصال" };
  if (state === "paused") return { kind: "paused", label: "متوقف مؤقتًا" };
  if (state === "credentials_saved") return { kind: "setup", label: "حُفظت البيانات · يلزم الاختبار" };
  if (state === "awaiting_access") return { kind: "approval", label: "بانتظار صلاحية API" };
  if (readiness === "pending_approval") return { kind: "approval", label: "بانتظار اعتماد المنصة" };
  if (state === "connected") return { kind: "connected", label: "اتصال موثق" };
  if (code === "cj") return { kind: "setup", label: statusLabels[state ?? ""] ?? "بانتظار بيانات الربط" };
  return { kind: "setup", label: "بانتظار بيانات الربط" };
}

function getLocalStatus(id: string, state?: string): DisplayStatus {
  return getLocalSupplierStatus(id, state);
}

function StatusBadge({ status }: { status: DisplayStatus }) {
  const Icon = status.kind === "connected" ? CircleCheck : status.kind === "error" ? CircleAlert : status.kind === "approval" ? Clock3 : PlugZap;
  return <span className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-extrabold ${statusStyle[status.kind]}`}>
    <Icon aria-hidden="true" size={14} />{status.label}
  </span>;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "لم يُختبر بعد";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "غير متاح" : new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, { db, profile }] = await Promise.all([
    searchParams,
    requireAdminPermission("system.manage", "/admin/integrations"),
  ]);
  const staffPermissions = profile.role === "super_admin" ? [] : await getMyStaffPermissions(db);
  const canManageCatalog = profile.role === "super_admin" || staffPermissions.includes("catalog.manage");
  const integration = typeof params.integration === "string" ? params.integration : "";
  const localResult = typeof params.local_result === "string" ? params.local_result : "";
  const messages: Record<string, string> = {
    connected: "تم إكمال التفويض؛ اختبر API قبل اعتبار الاستيراد جاهزًا.",
    "oauth-saved": "أُكمل تفويض AliExpress وحُفظ التوكن مشفرًا. اختبر API قبل اعتبار الاتصال جاهزًا.",
    "oauth-saved-audit-failed": "حُفظ تفويض AliExpress، لكن تعذر تسجيل حدث التدقيق؛ اختبر API وراجع سجل النظام.",
    "api-tested": "نجح اختبار واجهة AliExpress فعليًا.",
    "api-test-failed": "فشل اختبار AliExpress؛ لم يُعلن التكامل جاهزًا.",
    "no-account": "لا يوجد حساب تفويض محفوظ بعد.",
    denied: "لا توجد صلاحية إدارة التكاملات لهذا الحساب.",
    "credentials-missing": "مفاتيح AliExpress غير مهيأة على الخادم.",
    refreshed: "تم تجديد تفويض AliExpress.",
    "refresh-failed": "تعذر تجديد تفويض AliExpress.",
    disconnected: "تم فصل حساب AliExpress.",
    "disconnect-failed": "تعذر فصل حساب AliExpress.",
  };
  const localMessages: Record<string, string> = {
    "safka-connected": "اكتمل ربط حساب Safka. اختبر اتصال قراءة المنتجات للتأكد من صلاحية المفتاح.",
    "credential-saved": "حُفظ مفتاح Safka مشفرًا. اختبر الاتصال للتحقق منه.",
    "connection-ok": "نجح اختبار اتصال Safka؛ لم يُرسل أي طلب شراء.",
    "connection-failed": "فشل اختبار Safka. راجع المفتاح وصلاحية Public API.",
    "provider-credential-saved": "حُفظت بيانات المورد المحلي مشفرة. الاختبار غير متاح حتى اعتماد API رسمي.",
    "credential-invalid": "مفتاح Safka قصير أو غير صالح.",
    "credential-save-failed": "تعذر حفظ بيانات المورد.",
    "provider-credential-invalid": "تحقق من المنصة ومفتاح API.",
    "provider-credential-save-failed": "تعذر حفظ بيانات الربط المشفرة.",
    "encryption-unavailable": "تعذر التشفير؛ تحقق من إعداد مفتاح التشفير الخادمي.",
    "webhook-setup-failed": "تعذر إنشاء إعدادات Webhook الآمنة.",
    "service-unavailable": "خدمة قاعدة البيانات غير متاحة.",
    "cod-terms-required": "أدخل شروط تحصيل COD المؤكدة قبل تفعيله.",
    "cod-enabled": "تم حفظ سياسة تحصيل COD بعد التحقق.",
    "cod-disabled": "تم إيقاف تحصيل COD لهذا المورد.",
    "cod-policy-save-failed": "تعذر حفظ سياسة تحصيل COD.",
    "msweq-credential-invalid": "صيغة مفتاح Msweq أو سر التوقيع غير صالحة.",
    "msweq-credentials-saved": "حُفظت مفاتيح Msweq مشفرة؛ اختبر الاتصال ثم احفظ عنوان Webhook في صفحة الربط.",
    "msweq-credential-save-failed": "تعذر حفظ مفاتيح Msweq المشفرة.",
    "msweq-connection-ok": "نجح اختبار Msweq: المخزون والمنطقة والكتالوج متاحة رسميًا.",
    "msweq-connection-failed": "فشل اختبار Msweq. راجع المفتاح ووضع الربط وحالة حساب المسوّق.",
    "msweq-sync-ok": "اكتملت مزامنة كتالوج Msweq والمخزون ومناطق الشحن.",
    "msweq-sync-failed": "تعذرت مزامنة Msweq؛ لم تُعلن المزامنة ناجحة.",
  };
  const admin = createAdminClient();
  const [globalResult, localResultQuery, aliexpressResult, codPartnerResult, localCredentialsResult] = await Promise.all([
    db.from("global_dropship_providers").select("id,display_name,integration_status,public_status_message,last_verified_at,last_error_code,capabilities").order("id"),
    db.from("local_dropship_providers").select("id,display_name,integration_status,public_status_message,last_verified_at,last_sync_at,last_error_code,capabilities,customer_cod_supported,customer_cod_terms").order("id"),
    db.rpc("get_aliexpress_integration_status"),
    admin
      ? admin.from("codpartner_connections").select("status,enabled,last_tested_at").eq("id", 1).maybeSingle()
      : Promise.resolve({ data: null, error: new Error("CODPARTNER_STORAGE_UNAVAILABLE") }),
    admin
      ? admin.from("local_dropship_credentials").select("provider_id,updated_at").in("provider_id", ["safka", "taager", "angazny", "msweq"])
      : Promise.resolve({ data: null, error: new Error("LOCAL_CREDENTIAL_STORAGE_UNAVAILABLE") }),
  ]);

  const globalRows = (globalResult.data ?? []) as ProviderRow[];
  const localRows = (localResultQuery.data ?? []) as ProviderRow[];
  const globalById = new Map(globalRows.map((row) => [row.id, row]));
  const localById = new Map(localRows.map((row) => [row.id, row]));
  const legacyAliExpress = globalRows.find((row) => row.id === "__legacy_aliexpress__");
  const localCredentialError = localCredentialsResult.error;
  const configuredLocalProviders = new Set((localCredentialsResult.data ?? []).map((credential) => credential.provider_id));
  const aliexpressRows = Array.isArray(aliexpressResult.data) ? aliexpressResult.data : [];
  const aliexpressStatus = aliexpressRows[0] as { status?: string; account_label?: string; expires_at?: string | null; updated_at?: string | null } | undefined;
  const codPartner = codPartnerResult.data;
  const codPartnerUnavailable = Boolean(codPartnerResult.error);

  const globalCards = Object.values(dropshippingProviders).map((provider) => ({
    provider,
    row: globalById.get(provider.code),
    status: getGlobalStatus(provider.code, provider.readiness, globalById.get(provider.code)),
  }));
  const localCards = localPlatforms.map((platform) => ({
    ...platform,
    row: localById.get(platform.id),
    status: canManageCatalog
      ? getLocalStatus(platform.id, localById.get(platform.id)?.integration_status)
      : { kind: "unavailable" as const, label: "تحتاج صلاحية الكتالوج" },
  }));
  const codPartnerStatus: DisplayStatus = codPartnerUnavailable
    ? { kind: "error", label: "الإعداد غير متاح" }
    : codPartner?.enabled
      ? { kind: "connected", label: "متصل ومفعّل" }
      : codPartner?.status === "connected"
        ? { kind: "setup", label: "مصادق · غير مفعّل" }
        : { kind: "setup", label: "غير مربوط" };
  const connectedCount = [...globalCards, ...localCards].filter((card) => card.status.kind === "connected").length + Number(codPartnerStatus.kind === "connected");
  const totalCount = globalCards.length + localCards.length + 1;
  const statusCount = new Intl.NumberFormat("ar-EG").format(connectedCount);
  const oauthCode = typeof params.oauth_code === "string" && /^[A-Z0-9_]{1,64}$/.test(params.oauth_code)
    ? params.oauth_code
    : null;
  const providerCode = typeof params.provider_code === "string" && /^[A-Z0-9_.:-]{1,64}$/i.test(params.provider_code)
    ? params.provider_code
    : null;
  const providerMessage = typeof params.provider_message === "string"
    ? params.provider_message.slice(0, 240)
    : null;
  const integrationMessage = integration === "token-exchange-failed"
    ? oauthCode === "ALIEXPRESS_TOKEN_INVALIDCODE"
      ? "انتهت صلاحية رمز التفويض أو استُخدم سابقًا. ابدأ التفويض من جديد؛ لا يمكن إعادة استخدام الرمز."
      : oauthCode === "ALIEXPRESS_TOKEN_HTTP_404"
        ? `لم تُعثر AliExpress على نقطة تبادل التوكن${providerCode ? ` (رمز المزود: ${providerCode})` : ""}. تحقّق من عنوان endpoint وبيئة API في Control ثم ابدأ التفويض برمز جديد.${providerMessage ? ` ${providerMessage}` : ""}`
      : `تعذر تبادل رمز AliExpress${oauthCode ? ` (${oauthCode})` : ""}${providerCode ? ` · ${providerCode}` : ""}. ${providerMessage || "تحقق من إعدادات التطبيق ثم أعد التفويض."}`
    : messages[integration] ?? `نتيجة التكامل: ${integration}`;

  return (
    <section dir="rtl" className="grid min-w-0 gap-6">
      <header className="relative isolate overflow-hidden rounded-[1.75rem] border border-[#353a40] bg-[radial-gradient(ellipse_at_top_right,rgba(247,148,29,.2),transparent_48%),linear-gradient(135deg,#1c2025,#2b3036)] p-5 text-white shadow-[0_20px_55px_rgba(25,30,35,.18)] sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -left-10 -top-16 size-52 rounded-full border border-white/10" />
        <div aria-hidden="true" className="pointer-events-none absolute -left-2 -top-8 size-36 rounded-full border border-white/10" />
        <div className="relative grid gap-6 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end">
          <div className="max-w-3xl">
            {canManageCatalog ? <Link href="/admin/dropshipping" className="inline-flex min-h-8 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 text-xs font-bold text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300">
              إدارة التوريد العالمي <ArrowUpLeft aria-hidden="true" size={14} />
            </Link> : null}
            <div className="mt-5 flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--brand-orange)] text-white shadow-lg shadow-orange-950/20"><PlugZap aria-hidden="true" size={23} /></span>
              <div>
                <p className="text-xs font-extrabold tracking-wide text-[#f7b35e]">مركز التكامل والتوريد</p>
                <h1 className="mt-1 text-2xl font-black tracking-normal sm:text-3xl">منصات الموردين</h1>
              </div>
            </div>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-white/70">تابع الموردين المحليين والعالميين وخدمات تنفيذ الطلبات من مكان واحد. حالة الاتصال هنا تعكس ما سجله النظام، ولا تعني جاهزية API قبل نجاح الاختبار المطلوب.</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:min-w-[28rem]">
            <SummaryCard icon={Boxes} label="كل المنصات" value={new Intl.NumberFormat("ar-EG").format(totalCount)} />
            <SummaryCard icon={ShieldCheck} label="اتصالات موثقة" value={statusCount} />
            <SummaryCard icon={KeyRound} label="تحتاج إجراء" value={new Intl.NumberFormat("ar-EG").format(totalCount - connectedCount)} />
          </div>
        </div>
      </header>

      {integration ? <p role={integration === "api-test-failed" || integration === "denied" || integration === "token-exchange-failed" ? "alert" : "status"} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-4 text-sm leading-6">{integrationMessage}</p> : null}
      {localResult ? <p role={localResult === "connection-failed" ? "alert" : "status"} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-4 text-sm leading-6">{localMessages[localResult] ?? "تمت معالجة طلب الاتصال المحلي."}</p> : null}
      {globalResult.error || localResultQuery.error || localCredentialError ? <p role="alert" className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-sm leading-6 text-orange-950">تعذر تحميل بعض حالات المنصات أو بيانات إعدادها من قاعدة البيانات.</p> : null}

      <section aria-labelledby="global-platforms-title" className="grid gap-4">
        <SectionHeading icon={Globe2} eyebrow="استيراد ومصادر عالمية" title="منصات التوريد العالمية" description="المنصات المعروفة في النظام، مع إمكانات كل تكامل وحالته الفعلية." count={globalCards.length} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 2xl:grid-cols-3">
          {globalCards.map(({ provider, row, status }) => {
            const style = globalStyles[provider.code];
            const Icon = style.icon;
            const capabilities = provider.supportedCapabilities;
            const providerDescription = row?.public_status_message?.trim() || provider.explanationAr;
            const description = provider.code === "aliexpress"
              ? `${aliexpressStatus?.status === "connected" ? "تفويض OAuth مرتبط؛ " : "تفويض OAuth غير مربوط؛ "}${providerDescription}`
              : providerDescription;
            return <article key={provider.code} className={`group flex min-w-0 flex-col rounded-[1.4rem] border border-[var(--line)] border-t-[3px] ${style.accent} bg-[var(--surface-raised)] p-4 shadow-[0_10px_26px_rgba(36,39,43,.045)] hover:-translate-y-0.5 hover:shadow-[0_14px_32px_rgba(36,39,43,.09)] sm:p-5`}>
              <div className="flex items-start justify-between gap-3">
                <span className={`grid size-12 shrink-0 place-items-center rounded-2xl ${style.mark}`}><Icon aria-hidden="true" size={22} /></span>
                <StatusBadge status={status} />
              </div>
              <div className="mt-4 min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-[.14em] text-[var(--muted)]">منصة توريد عالمية</p>
                <h3 className="mt-1 truncate text-lg font-black" translate="no">{row?.display_name || provider.nameAr}</h3>
                <p className="mt-2 min-h-[4.5rem] text-xs leading-6 text-[var(--muted)]">{description}</p>
              </div>
              <div className="mt-3 min-h-11 border-t border-[var(--line)] pt-3">
                {capabilities.length ? <div className="flex flex-wrap gap-1.5">{capabilities.map((capability) => <span key={capability} className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[10px] font-bold text-[var(--muted)]">{capabilityLabels[capability] ?? capability}</span>)}</div> : <p className="text-[11px] leading-5 text-[var(--muted)]">لا توجد إمكانات توريد آلية معتمدة لهذا الربط حاليًا.</p>}
              </div>
              {row?.last_error_code ? <p className="mt-3 break-all rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[10px] font-bold text-red-800" dir="ltr">{row.last_error_code}</p> : null}
              <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
                <span className="inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]"><Clock3 aria-hidden="true" size={12} />{row?.last_verified_at ? formatDate(row.last_verified_at) : "لم يُختبر بعد"}</span>
              </div>
              <details className="mt-3 border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer text-xs font-extrabold">إعداد الاتصال وإدارته</summary>
                <ProviderCredentialsForm providerId={provider.code} providerName={provider.nameAr}/>
                <ProviderConnectionActions providerId={provider.code}/>
                {canManageCatalog ? <Link href="/admin/dropshipping" className="mt-3 inline-flex min-h-9 items-center gap-2 text-xs font-bold text-[var(--muted)] hover:text-[var(--brand-orange)]">
                  فتح إدارة المنتجات والتوريد <ArrowUpLeft aria-hidden="true" size={14} />
                </Link> : null}
              </details>
            </article>;
          })}
        </div>
        {legacyAliExpress ? <article className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-raised)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-black">AliExpress · اتصال سابق</h3><StatusBadge status={getGlobalStatus("aliexpress", dropshippingProviders.aliexpress.readiness, legacyAliExpress)}/></div>
          <p className="text-xs leading-5 text-[var(--muted)]">{legacyAliExpress.public_status_message}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <a href="/api/integrations/aliexpress/start" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">بدء التفويض</a>
            <form action="/api/integrations/aliexpress/refresh" method="post"><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold" type="submit">تجديد التوكن</button></form>
            <form action="/api/integrations/aliexpress/disconnect" method="post"><button className="min-h-10 w-full rounded-lg border border-red-200 px-3 text-xs font-bold text-red-700" type="submit">فصل الحساب</button></form>
          </div>
        </article> : null}
      </section>

      <section aria-labelledby="local-platforms-title" className="grid gap-4">
        <SectionHeading icon={Store} eyebrow="السوق المحلي" title="الموردون المحليون" description="منصات التوريد المحلية، بما فيها الربط القابل للاختبار ومقدمو الخدمة بانتظار API موثق." count={localCards.length} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {localCards.map((platform) => {
            const Icon = platform.icon;
            const description = platform.row?.public_status_message?.trim()
              || (canManageCatalog ? platform.setup : "تحتاج صلاحية إدارة الكتالوج لعرض حالة الربط وإدارته.");
            return <article key={platform.id} className="flex min-w-0 flex-col rounded-[1.4rem] border border-[var(--line)] border-t-[3px] border-t-emerald-500 bg-[var(--surface-raised)] p-4 shadow-[0_10px_26px_rgba(36,39,43,.045)] hover:-translate-y-0.5 hover:shadow-[0_14px_32px_rgba(36,39,43,.09)]">
              <div className="flex items-start justify-between gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800"><Icon aria-hidden="true" size={20} /></span>
                <StatusBadge status={platform.status} />
              </div>
              <p className="mt-4 text-[10px] font-extrabold uppercase tracking-[.14em] text-[var(--muted)]">مورد محلي</p>
              <h3 className="mt-1 text-base font-black">{platform.row?.display_name || platform.name}</h3>
              <p className="mt-2 min-h-[4.5rem] text-xs leading-6 text-[var(--muted)]">{description}</p>
              {platform.row?.last_verified_at ? <p className="mt-3 inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]"><Clock3 aria-hidden="true" size={12} />آخر اختبار: {formatDate(platform.row.last_verified_at)}</p> : null}
              <details className="mt-3 border-t border-[var(--line)] pt-3">
                <summary className="cursor-pointer text-xs font-extrabold">إعداد الاتصال وإدارته</summary>
                <div className="mt-3 grid gap-2">
                <p className="text-[11px] leading-5 text-[var(--muted)]">{configuredLocalProviders.has(platform.id) ? "بيانات الربط محفوظة بتشفير الخادم ولا يمكن عرضها مرة أخرى." : platform.id === "safka" ? "اربط Safka عبر الموافقة أو أدخل مفتاح Public API صادرًا مسبقًا." : "أدخل بيانات الربط التي وفرتها المنصة؛ لا توجد واجهة اختبار رسمية معتمدة لها بعد."}</p>
                {platform.id === "safka" ? <>
                  <form action={startSafkaConnection}><input type="hidden" name="return_to" value="integrations"/><button className="min-h-10 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">ربط حساب Safka وتسجيل Webhooks</button></form>
                  <form action={saveSafkaApiKey} className="grid gap-2"><input type="hidden" name="return_to" value="integrations"/><label className="grid gap-1 text-xs font-bold">مفتاح Safka Public API<input name="api_key" type="password" autoComplete="off" spellCheck={false} dir="ltr" minLength={8} maxLength={8192} required className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono" placeholder="الصق مفتاح Safka هنا"/></label><button type="submit" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ المفتاح مشفرًا</button></form>
                  <form action={testSafkaConnection}><input type="hidden" name="return_to" value="integrations"/><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold">اختبار الاتصال</button></form>
                  <form action={saveSafkaCodPolicy} className="grid gap-2 rounded-xl bg-[var(--surface)] p-3"><input type="hidden" name="return_to" value="integrations"/><label className="flex items-start gap-2 text-xs font-bold"><input name="customer_cod_supported" type="checkbox" defaultChecked={platform.row?.customer_cod_supported === true} className="mt-0.5 size-4 accent-[var(--brand-orange)]"/><span>تم التحقق من دعم المورد لتحصيل COD</span></label><label className="grid gap-1 text-[10px] font-bold">شروط التحصيل المؤكدة<textarea name="customer_cod_terms" rows={2} defaultValue={platform.row?.customer_cod_terms ?? ""} maxLength={1000} className="rounded-lg border border-[var(--line)] bg-white p-2 text-xs" placeholder="اكتب شروط المورد التي تم التحقق منها"/></label><button className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ سياسة التحصيل</button></form>
                </> : platform.id === "msweq" ? <>
                  <form action={saveMsweqCredentials} className="grid gap-2"><input type="hidden" name="return_to" value="integrations"/>
                    <label className="grid gap-1 text-xs font-bold">Msweq API Key<input name="api_key" type="password" autoComplete="off" spellCheck={false} dir="ltr" required pattern="mpt_[0-9a-fA-F]{8}\.[A-Za-z0-9_-]+" maxLength={8192} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono" placeholder="mpt_12345678..."/></label>
                    <label className="grid gap-1 text-xs font-bold">Msweq Signing Secret<input name="signing_secret" type="password" autoComplete="off" spellCheck={false} dir="ltr" required pattern="pwh_.+" maxLength={8192} className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono" placeholder="pwh_..."/></label>
                    <button type="submit" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ المفتاح وسر التوقيع مشفرين</button>
                  </form>
                  <p className="rounded-lg bg-[var(--surface)] p-2 text-[10px] leading-5 text-[var(--muted)]" dir="ltr">Webhook URL: https://control.matjark.store/api/integrations/msweq/webhook</p>
                  <form action={testMsweqConnection}><input type="hidden" name="return_to" value="integrations"/><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold">اختبار الاتصال والمخزون</button></form>
                  <form action={syncMsweqCatalog}><input type="hidden" name="return_to" value="integrations"/><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-3 text-xs font-bold">مزامنة الكتالوج والمخزون والشحن</button></form>
                </> : <>
                  <form action={savePendingLocalSupplierCredential} className="grid gap-2"><input type="hidden" name="return_to" value="integrations"/><input type="hidden" name="provider_id" value={platform.id}/><label className="grid gap-1 text-xs font-bold">مفتاح API / رمز الوصول<input name="api_key" type="password" autoComplete="off" spellCheck={false} dir="ltr" maxLength={8192} required className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono"/></label><button type="submit" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ بيانات الربط مشفرة</button></form>
                  <p className="text-[10px] leading-5 text-[var(--muted)]">اختبار الاتصال غير متاح قبل اعتماد API موثق.</p>
                </>}
                {canManageCatalog ? <Link href="/admin/local-dropshipping" className="mt-1 inline-flex min-h-9 items-center gap-2 text-xs font-bold text-[var(--muted)] hover:text-[var(--brand-orange)]">فتح الكتالوج المحلي <ArrowUpLeft aria-hidden="true" size={14}/></Link> : null}
                </div>
              </details>
            </article>;
          })}
        </div>
      </section>

      <section aria-labelledby="fulfillment-platforms-title" className="grid gap-4">
        <SectionHeading icon={Truck} eyebrow="الشحن ومتابعة الطلب" title="منصات التنفيذ والشحن" description="خدمات تنفيذ الطلبات منفصلة عن موردي المنتجات، مع حالة الاتصال ومسار الإدارة." count={1} />
        <article className="grid gap-5 rounded-[1.5rem] border border-[var(--line)] bg-[var(--surface-raised)] p-4 shadow-[0_10px_26px_rgba(36,39,43,.045)] sm:p-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-violet-100 text-violet-800"><Truck aria-hidden="true" size={25} /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-black" translate="no">COD Partner</h3><StatusBadge status={codPartnerStatus} /></div>
            <p className="mt-2 text-xs leading-6 text-[var(--muted)]">إرسال الطلبات ومزامنة مناطق الشحن واستقبال تحديثات الحالة عبر Webhook. لا يعرض هذا الربط كتالوج موردين.</p>
            <p className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-[var(--muted)]"><Clock3 aria-hidden="true" size={12} />{codPartnerUnavailable ? "تعذر قراءة الإعداد" : `آخر اختبار: ${formatDate(codPartner?.last_tested_at)}`}</p>
            {codPartnerUnavailable ? <p className="mt-2 text-xs font-bold text-orange-800">تحقق من إعدادات الخادم وMigration 0147 في هذه البيئة.</p> : null}
          </div>
          <Link href="/admin/integrations/codpartner" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 text-xs font-extrabold text-white transition-colors hover:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2">
            إعداد الشحن ومتابعة الطلبات <ExternalLink aria-hidden="true" size={14} />
          </Link>
        </article>
      </section>

      <aside className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start sm:p-5">
        <span className="grid size-10 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]"><Check aria-hidden="true" size={19} /></span>
        <div><h2 className="font-black">حالة الربط لا تتجاوز نتيجة الاختبار</h2><p className="mt-1 text-xs leading-6 text-[var(--muted)]">تظهر كل منصة في القائمة حتى لو كانت بانتظار مفاتيح أو موافقة API. تبقى الإمكانات غير المعتمدة معطلة، ولا تُعرض كاتصال ناجح لمجرد حفظ بيانات الربط.</p></div>
      </aside>
    </section>
  );
}

function SummaryCard({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[.06] p-3.5 backdrop-blur-sm">
    <div className="flex items-center gap-2 text-white/55"><Icon aria-hidden="true" size={14} /><span className="truncate text-[10px] font-bold">{label}</span></div>
    <p className="mt-2 text-2xl font-black tabular-nums text-white">{value}</p>
  </div>;
}

function SectionHeading({ icon: Icon, eyebrow, title, description, count }: { icon: LucideIcon; eyebrow: string; title: string; description: string; count: number }) {
  return <header className="flex flex-wrap items-end justify-between gap-3">
    <div className="flex min-w-0 items-start gap-3">
      <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl border border-[var(--line)] bg-[var(--surface-raised)] text-[var(--brand-orange)]"><Icon aria-hidden="true" size={18} /></span>
      <div className="min-w-0"><p className="text-[10px] font-extrabold uppercase tracking-[.14em] text-[var(--brand-orange)]">{eyebrow}</p><h2 className="mt-1 text-lg font-black sm:text-xl">{title}</h2><p className="mt-1 text-xs leading-5 text-[var(--muted)]">{description}</p></div>
    </div>
    <span className="rounded-full border border-[var(--line)] bg-[var(--surface-raised)] px-3 py-1.5 text-[10px] font-extrabold text-[var(--muted)]">{new Intl.NumberFormat("ar-EG").format(count)} منصات</span>
  </header>;
}
