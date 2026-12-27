import Link from "next/link";
import { ArrowLeft, CheckCircle2, RefreshCw, Search, Unplug } from "lucide-react";
import { requireAdminPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const integration = typeof params.integration === "string" ? params.integration : "";
  const messages: Record<string, string> = {
    connected: "تم إكمال التفويض بنجاح؛ يلزم اختبار API حقيقي قبل إعلان جاهزية الاستيراد.",
    "api-tested": "نجح اختبار واجهة AliExpress فعليًا.",
    "api-test-failed": "فشل اختبار AliExpress؛ لم يُعلن التكامل جاهزًا.",
    "no-account": "لا يوجد حساب تفويض محفوظ بعد.",
    denied: "لا توجد صلاحية إدارة التكاملات لهذا الحساب.",
    "credentials-missing": "مفاتيح AliExpress غير مهيأة على الخادم.",
  };
  const { db, profile } = await requireAdminPermission("system.manage", "/admin/integrations");
  const { data: statusRows } = profile.role === "super_admin"
    ? await db.rpc("get_aliexpress_integration_status")
    : await db.rpc("get_aliexpress_integration_status");
  const status = Array.isArray(statusRows) ? statusRows[0] : null;

  return (
    <section dir="rtl" className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/dropshipping" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowLeft size={14}/>إدارة الدروب شيبنج</Link>
          <h1 className="mt-2 text-2xl font-black">تكاملات الموردين</h1>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">إدارة التفويض والوصول ومزامنة الموردين العالميين.</p>
        </div>
      </header>

      {integration ? <p role="status" className="rounded-xl border border-[var(--line)] bg-white p-3 text-sm leading-6">{messages[integration] ?? `نتيجة التكامل: ${integration}`}</p> : null}

      <article className="grid min-w-0 gap-4 rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[0_8px_30px_rgba(36,39,43,.04)] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[var(--brand-orange)]">AliExpress Open Platform</p>
            <h2 className="mt-1 text-lg font-black">AliExpress</h2>
            <p className="mt-1 text-xs leading-6 text-[var(--muted)]">حالة التفويض لا تُعد نجاحًا في استيراد أو شراء المنتجات حتى تمرير اختبار API رسمي واعتماد الصلاحيات.</p>
          </div>
          <span className={`inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-xs font-bold ${status?.status === "connected" ? "bg-[#eef5df] text-[#42620f]" : "bg-orange-50 text-[#9a5811]"}`}>
            <CheckCircle2 size={14}/>{status?.status === "connected" ? "متصل" : "بانتظار الاعتماد"}
          </span>
        </div>

        <dl className="grid gap-3 rounded-xl bg-[var(--surface)] p-3 text-xs sm:grid-cols-3">
          <div><dt className="text-[var(--muted)]">الحساب</dt><dd className="mt-1 font-bold">{status?.account_label ?? "غير مربوط"}</dd></div>
          <div><dt className="text-[var(--muted)]">انتهاء Access Token</dt><dd className="mt-1 font-bold" dir="ltr">{status?.expires_at ? new Date(status.expires_at).toLocaleString("ar-EG") : "غير متاح"}</dd></div>
          <div><dt className="text-[var(--muted)]">آخر تحديث</dt><dd className="mt-1 font-bold" dir="ltr">{status?.updated_at ? new Date(status.updated_at).toLocaleString("ar-EG") : "غير متاح"}</dd></div>
        </dl>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <Link href="/api/integrations/aliexpress/start" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white"><RefreshCw size={16}/>بدء الربط OAuth</Link>
          <form action="/api/integrations/aliexpress/refresh" method="post"><button type="submit" className="min-h-11 w-full rounded-xl border border-[var(--line)] px-4 text-sm font-bold"><RefreshCw size={16} className="ml-1 inline"/>تجديد التوكن</button></form>
          <form action="/api/integrations/aliexpress/disconnect" method="post"><button type="submit" className="min-h-11 w-full rounded-xl border border-red-200 px-4 text-sm font-bold text-red-700"><Unplug size={16} className="ml-1 inline"/>فصل الحساب</button></form>
          <Link href="/api/integrations/aliexpress/test" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--line)] px-4 text-sm font-bold"><Search size={16}/>اختبار الاتصال</Link>
        </div>
      </article>

      <article className="rounded-2xl border border-[var(--line)] bg-white p-4 text-sm leading-7 text-[var(--muted)]">
        لا يظهر هنا اتصال حي قبل اعتماد AliExpress ووجود مفاتيح OAuth الرسمية وAPI methods المعتمدة. يمكن اختبار الوحدات الداخلية وتجهيز الربط دون ادعاء نجاح مزامنة أو شراء.
      </article>
    </section>
  );
}
