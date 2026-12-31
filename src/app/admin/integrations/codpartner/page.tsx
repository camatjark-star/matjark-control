import Link from "next/link";
import { ArrowLeft, CheckCircle2, Clock3, RefreshCw, Unplug } from "lucide-react";
import { requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCodPartnerTokenExpired } from "@/lib/integrations/codpartner/auth";
import {
  deleteCodPartnerWebhook,
  disconnectCodPartner,
  registerCodPartnerWebhook,
  saveCodPartnerSettings,
  saveCodPartnerShippingMapping,
  deleteCodPartnerShippingMapping,
  setCodPartnerEnabled,
  syncCodPartnerShippingAreas,
  testCodPartnerConnection,
} from "./actions";

export const dynamic = "force-dynamic";

const messages: Record<string, string> = {
  connected: "تم اختبار المصادقة وجلب المناطق المدعومة بنجاح.",
  test_failed: "فشل الاتصال أو المصادقة. راجع إعدادات الخادم وسجل الأخطاء الآمن.",
  settings_invalid: "أدخل اسم دولة مدعومًا وعملة مكوّنة من ثلاثة أحرف.",
  country_unsupported: "الدولة غير موجودة في آخر قائمة جلبها COD Partner.",
  shipping_missing: "اختبر الاتصال وجلب قائمة الشحن قبل حفظ الدولة.",
  mapping_invalid: "أكمل دولة ومدينة Matjark ودولة ومدينة COD Partner.",
  mapping_city_unsupported: "مدينة COD Partner غير موجودة في آخر نسخة مناطق.",
  mapping_zone_unsupported: "منطقة COD Partner غير موجودة ضمن المدينة المختارة.",
  mapping_saved: "تم حفظ مطابقة المدينة.",
  mapping_deleted: "تم حذف مطابقة المدينة.",
  settings_saved: "تم حفظ إعداد الدولة والعملة.",
  configure_first: "اختبر الاتصال واختر الدولة والعملة قبل تفعيل الإرسال.",
  enabled: "تم تفعيل التكامل.",
  disabled: "تم إيقاف إرسال الطلبات.",
  disconnected: "تم فصل الاتصال محليًا وحذف Access Token المحفوظ.",
  shipping_updated: "تم تحديث قائمة الدول والمدن والمناطق.",
  shipping_failed: "تعذر تحديث قائمة الشحن.",
  webhook_config_missing: "اضبط CODPARTNER_WEBHOOK_URL وCODPARTNER_WEBHOOK_TOKEN في بيئة الخادم أولًا.",
  webhook_registered: "تم تسجيل Webhook لدى COD Partner.",
  webhook_deleted: "تم حذف Webhook بالمعرف الذي أدخلته.",
  webhook_id_invalid: "معرف Webhook يجب أن يكون رقمًا صحيحًا موجبًا كما في حساب COD Partner.",
  webhook_failed: "تعذر إكمال عملية Webhook.",
};

export default async function CodPartnerSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  await requireAdminPermission("system.manage", "/admin/integrations/codpartner");
  const admin = createAdminClient();
  if (!admin) throw new Error("CODPARTNER_STORAGE_UNAVAILABLE");
  const [{ data: connection, error: connectionError }, query, { data: mappings, error: mappingsError }] = await Promise.all([
    admin.from("codpartner_connections").select("*").eq("id", 1).maybeSingle(),
    searchParams,
    admin.from("codpartner_shipping_mappings").select("*").order("internal_country").order("internal_city"),
  ]);
  if (connectionError || mappingsError) throw new Error("CODPARTNER_SETTINGS_READ_FAILED");
  const { data: areas, error: areasError } = connection?.shipping_areas_synced_at
    ? await admin.from("codpartner_shipping_areas")
      .select("country_name,city_name,zones,fetched_at")
      .eq("fetched_at", connection.shipping_areas_synced_at)
      .order("country_name")
      .order("city_name")
    : { data: [], error: null };
  if (areasError) throw new Error("CODPARTNER_SETTINGS_READ_FAILED");

  const [sentResult, succeededResult, failedResult, attemptsResult] = await Promise.all([
    admin.from("codpartner_orders").select("id", { count: "exact", head: true }).eq("kind", "order").gt("attempt_count", 0),
    admin.from("codpartner_orders").select("id", { count: "exact", head: true }).eq("kind", "order").eq("status", "succeeded"),
    admin.from("codpartner_orders").select("id", { count: "exact", head: true }).eq("kind", "order").in("status", ["failed", "uncertain"]),
    admin.from("codpartner_orders").select("attempt_count").eq("kind", "order"),
  ]);
  if (sentResult.error || succeededResult.error || failedResult.error || attemptsResult.error) {
    throw new Error("CODPARTNER_METRICS_READ_FAILED");
  }
  const sentCount = sentResult.count;
  const succeededCount = succeededResult.count;
  const failedCount = failedResult.count;
  const attempts = attemptsResult.data;
  const areaCountries = [...new Set((areas ?? []).map((area) => area.country_name))];
  const lastAreaFetch = connection?.shipping_areas_synced_at ?? null;
  const totalAttempts = (attempts ?? []).reduce((total, row) => total + Number(row.attempt_count || 0), 0);
  const result = query.result ? messages[query.result] : null;
  const tokenExpired = isCodPartnerTokenExpired(connection?.access_token_expires_at);
  const connectionLabel = connection?.enabled
    ? tokenExpired ? "مفعّل؛ Access Token منتهٍ وسيُعاد طلبه عند الإرسال" : "متصل ومفعّل"
    : connection?.status === "connected" ? "مصادق، غير مفعّل"
      : connection?.status === "error" ? "فشل الاتصال / المصادقة" : "غير متصل";

  return (
    <section dir="rtl" className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/integrations" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowLeft size={14}/>التكاملات الخارجية</Link>
          <h1 className="mt-2 text-2xl font-black">COD Partner</h1>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">حساب بائع مركزي واحد باستخدام Password Grant. لا تُخزن بيانات الدخول في قاعدة البيانات أو المتصفح.</p>
        </div>
        <span className={`inline-flex min-h-9 items-center gap-2 rounded-full px-3 text-xs font-bold ${connection?.enabled && !tokenExpired ? "bg-[#eef5df] text-[#42620f]" : "bg-orange-50 text-[#9a5811]"}`}>
          <CheckCircle2 size={14}/>{connectionLabel}
        </span>
      </header>

      {result ? <p role="status" className="rounded-xl border border-[var(--line)] bg-white p-3 text-sm leading-6">{result}</p> : null}

      <article className="grid gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[0_8px_30px_rgba(36,39,43,.04)] sm:p-5">
        <div>
          <h2 className="text-lg font-black">إعداد الاتصال</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">Single Client يتطلب Standard client وبيانات حساب البائع. أدخلها في متغيرات بيئة الخادم فقط؛ لا تُرسلها في المتصفح.</p>
        </div>
        <dl className="grid gap-3 rounded-xl bg-[var(--surface)] p-3 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">بيانات Password Grant</dt><dd className="mt-1 font-bold">{hasPasswordGrantConfig() ? "مهيأة على الخادم" : "تحتاج CODPARTNER_CLIENT_ID / CLIENT_SECRET / USERNAME / PASSWORD"}</dd></div>
          <div><dt className="text-[var(--muted)]">OAuth scope</dt><dd className="mt-1 font-bold" dir="ltr">read write</dd></div>
          <div><dt className="text-[var(--muted)]">حالة المصادقة / Token expiry</dt><dd className="mt-1 font-bold">{!connection?.access_token_expires_at ? "غير مصادق" : tokenExpired ? "انتهى؛ سيعاد طلبه بـPassword Grant" : "صالح"}{connection?.access_token_expires_at ? ` · ${new Date(connection.access_token_expires_at).toLocaleString("ar-EG")}` : ""}</dd></div>
          <div><dt className="text-[var(--muted)]">آخر اختبار / مزامنة</dt><dd className="mt-1 font-bold">{connection?.last_tested_at ? new Date(connection.last_tested_at).toLocaleString("ar-EG") : "لم يُختبر"}{connection?.last_sync_at ? ` · ${new Date(connection.last_sync_at).toLocaleString("ar-EG")}` : ""}</dd></div>
        </dl>
        {connection?.last_error_code ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">آخر خطأ تقني: <code dir="ltr">{connection.last_error_code}</code></p> : null}
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <form action={testCodPartnerConnection}><button className="min-h-11 w-full rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white"><RefreshCw size={15} className="ml-1 inline"/>اختبار الاتصال والمناطق</button></form>
          <form action={setCodPartnerEnabled}><input type="hidden" name="enabled" value={connection?.enabled ? "false" : "true"}/><button className="min-h-11 w-full rounded-xl border border-[var(--line)] px-4 text-sm font-bold">{connection?.enabled ? "إيقاف التكامل" : "تفعيل التكامل"}</button></form>
          <form action={disconnectCodPartner}><button className="min-h-11 w-full rounded-xl border border-red-200 px-4 text-sm font-bold text-red-700"><Unplug size={15} className="ml-1 inline"/>فصل الاتصال</button></form>
          <Link href="/admin/integrations/codpartner/orders" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">متابعة الطلبات والإرسال</Link>
        </div>
      </article>

      <article className="grid gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-lg font-black">الدول والمدن والعملة</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">تُعرض الدول والمدن كما أعادها `GET /api/shipping/supported_areas`. تُطابق مدينة عنوان الطلب حرفيًا؛ المناطق الداخلية لا تُحوّل تلقائيًا إلى مناطق COD Partner.</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>{areas?.length ?? 0} مدينة مخزنة · {areaCountries.length} دولة{lastAreaFetch ? ` · آخر جلب ${new Date(lastAreaFetch).toLocaleString("ar-EG")}` : ""}</span>
          <form action={syncCodPartnerShippingAreas}><button className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold"><RefreshCw size={14} className="ml-1 inline"/>تحديث المناطق</button></form>
        </div>
        <form action={saveCodPartnerSettings} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
          <label className="grid gap-1 text-xs font-bold">دولة COD Partner
            <select name="customer_country" required defaultValue={connection?.customer_country ?? ""} className="min-h-11 rounded-xl border border-[var(--line)] bg-white px-3 text-sm">
              <option value="" disabled>اختر من القائمة المحمّلة</option>
              {areaCountries.map((country) => <option key={country} value={country}>{country}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-bold">العملة
            <input name="currency" required maxLength={3} minLength={3} pattern="[A-Za-z]{3}" defaultValue={connection?.currency ?? ""} placeholder="SAR" className="min-h-11 rounded-xl border border-[var(--line)] px-3 text-sm uppercase" dir="ltr"/>
          </label>
          <button className="self-end min-h-11 rounded-xl border border-[var(--line)] px-4 text-sm font-bold">حفظ الإعدادات</button>
        </form>
        <p className="text-xs leading-5 text-[var(--muted)]">لا توجد واجهة رسمية في llm.md للتحقق من صلاحية العملة أو جلب كتالوج المنتجات. تأكد أن العملة صالحة للدولة وأن SKU المنتجات يطابق COD Partner.</p>
        <div className="grid gap-3 border-t border-[var(--line)] pt-4">
          <div>
            <h3 className="font-bold">مطابقة المناطق المحلية</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--muted)]">إذا اختلف بلد أو اسم مدينة Matjark عن COD Partner، أضف مطابقة دقيقة. عند غيابها لا يُرسل الطلب إلا إذا كان بلد المصدر مطابقًا تمامًا للدولة المختارة والمدينة مدعومة.</p>
          </div>
          <form action={saveCodPartnerShippingMapping} className="grid gap-2 sm:grid-cols-3">
            <label className="grid gap-1 text-xs font-bold">بلد Matjark<input name="internal_country" required maxLength={80} placeholder="مثل SA أو Saudi arabia" className="min-h-10 rounded-lg border px-3 text-sm"/></label>
            <label className="grid gap-1 text-xs font-bold">مدينة Matjark<input name="internal_city" required maxLength={100} className="min-h-10 rounded-lg border px-3 text-sm"/></label>
            <label className="grid gap-1 text-xs font-bold">دولة COD Partner<select name="partner_country" required defaultValue="" className="min-h-10 rounded-lg border bg-white px-3 text-sm"><option value="" disabled>اختر دولة</option>{areaCountries.map((country) => <option key={country} value={country}>{country}</option>)}</select></label>
            <label className="grid gap-1 text-xs font-bold">مدينة COD Partner<input name="partner_city" required maxLength={100} list="codpartner-cities" className="min-h-10 rounded-lg border px-3 text-sm"/><datalist id="codpartner-cities">{(areas ?? []).map((area) => <option key={`${area.country_name}-${area.city_name}`} value={area.city_name}/>)}</datalist></label>
            <label className="grid gap-1 text-xs font-bold">منطقة COD Partner (اختياري)<input name="partner_zone" maxLength={100} placeholder="اسم مطابق تمامًا أو اتركه فارغًا" className="min-h-10 rounded-lg border px-3 text-sm"/></label>
            <button className="self-end min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">حفظ المطابقة</button>
          </form>
          {mappings?.length ? <ul className="grid gap-2">{mappings.map((mapping) => <li key={`${mapping.internal_country}:${mapping.internal_city}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface)] p-2 text-xs">
            <span>{mapping.internal_country} / {mapping.internal_city} ← {mapping.partner_country} / {mapping.partner_city}{mapping.partner_zone ? ` / ${mapping.partner_zone}` : ""}</span>
            <form action={deleteCodPartnerShippingMapping}><input type="hidden" name="internal_country" value={mapping.internal_country}/><input type="hidden" name="internal_city" value={mapping.internal_city}/><button className="font-bold text-red-700">حذف</button></form>
          </li>)}</ul> : <p className="text-xs text-[var(--muted)]">لا توجد مطابقة مضافة.</p>}
        </div>
      </article>

      <article className="grid gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 sm:p-5">
        <div className="flex items-center gap-2"><Clock3 size={17}/><h2 className="text-lg font-black">Webhook الطلبات والشحن</h2></div>
        <p className="text-sm leading-6 text-[var(--muted)]">اضبط عنوان HTTPS عامًا وWebhook token في بيئة الخادم. يُرسل COD Partner Bearer token؛ لا يذكر llm.md آلية توقيع منفصلة. تُحفظ الحالات في التكامل دون تعديل حالة الطلب الأصلية في Matjark.</p>
        <p className="text-xs">{connection?.webhook_registered_at ? `آخر تسجيل ناجح: ${new Date(connection.webhook_registered_at).toLocaleString("ar-EG")}` : "لم يُسجل Webhook بعد"} · {hasWebhookConfig() ? "إعدادات Webhook مهيأة على الخادم" : "إعدادات Webhook غير مهيأة"}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <form action={registerCodPartnerWebhook}><button className="min-h-11 w-full rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">تسجيل / تحديث Webhook</button></form>
          <form action={deleteCodPartnerWebhook} className="flex gap-2"><input name="webhook_id" required inputMode="numeric" pattern="[0-9]+" placeholder="معرف Webhook من COD Partner" className="min-w-0 flex-1 rounded-xl border border-[var(--line)] px-3 text-sm"/><button className="min-h-11 rounded-xl border border-red-200 px-4 text-sm font-bold text-red-700">حذف</button></form>
        </div>
      </article>

      <article className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4 sm:grid-cols-4 sm:p-5">
        <Metric label="طلبات أُرسلت" value={sentCount ?? 0}/>
        <Metric label="ناجحة" value={succeededCount ?? 0}/>
        <Metric label="فاشلة / غير محسومة" value={failedCount ?? 0}/>
        <Metric label="عدد المحاولات" value={totalAttempts}/>
      </article>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl bg-[var(--surface)] p-3"><p className="text-xs text-[var(--muted)]">{label}</p><p className="mt-1 text-xl font-black">{value}</p></div>;
}

function hasPasswordGrantConfig() {
  return Boolean(process.env.CODPARTNER_CLIENT_ID?.trim()
    && process.env.CODPARTNER_CLIENT_SECRET?.trim()
    && process.env.CODPARTNER_USERNAME?.trim()
    && process.env.CODPARTNER_PASSWORD);
}

function hasWebhookConfig() {
  return Boolean(process.env.CODPARTNER_WEBHOOK_URL?.trim()
    && process.env.CODPARTNER_WEBHOOK_TOKEN?.trim());
}
