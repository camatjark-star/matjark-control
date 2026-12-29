import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireAdminPermission } from "@/lib/auth";
import { isProductTranslationConfigured } from "@/lib/integrations/translation/deepl";
import { GlobalProductTranslationControls } from "@/components/admin/global-product-translation-controls";

export const dynamic = "force-dynamic";

const statuses = ["needs_review", "pending", "translating", "complete", "partial", "failed"] as const;
const labels: Record<(typeof statuses)[number], string> = {
  needs_review: "تحتاج مراجعة",
  pending: "بانتظار الترجمة",
  translating: "جاري الترجمة",
  complete: "مكتملة",
  partial: "جزئية",
  failed: "فشلت",
};

export default async function GlobalProductLocalizationPage() {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/localization");
  const [totalResult, ...statusResults] = await Promise.all([
    db.from("global_product_sources").select("product_id", { count: "exact", head: true }),
    ...statuses.map(status => db.from("global_product_sources").select("product_id", { count: "exact", head: true }).eq("translation_status", status)),
  ]);
  const counts = Object.fromEntries(statuses.map((status, index) => [status, statusResults[index]?.count ?? 0])) as Record<(typeof statuses)[number], number>;
  const total = totalResult.count ?? 0;
  const complete = counts.complete;
  const percent = total > 0 ? Math.round((complete / total) * 100) : 100;
  const { data: rows, error: rowsError } = await db.from("global_product_sources")
    .select("product_id,translation_status,translation_error_code,original_name,product:products!global_product_sources_product_id_fkey(name)")
    .in("translation_status", ["needs_review", "pending", "partial", "failed"])
    .order("created_at", { ascending: true }).limit(20);
  const products = (rows ?? []).map(row => ({
    product_id: row.product_id,
    translation_status: row.translation_status,
    translation_error_code: row.translation_error_code,
    original_name: row.original_name,
    product: Array.isArray(row.product) ? row.product[0] : row.product,
  }));
  const providerConfigured = await isProductTranslationConfigured();

  return <section dir="rtl" className="mx-auto grid w-full min-w-0 max-w-6xl gap-5 pb-8">
    <header><Link href="/admin/dropshipping/products" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>المنتجات العالمية</Link><h1 className="mt-2 text-2xl font-black">تعريب المنتجات العالمية</h1><p className="mt-1 text-sm text-[var(--muted)]">تُحفظ بيانات المورد الأصلية منفصلة عن النص العربي، وتُستكمل المنتجات على دفعات محفوظة التقدم.</p></header>
    {totalResult.error || statusResults.some(result => result.error) || rowsError ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر قراءة حالة الترجمة. تحقق من تطبيق Migration 0126 وصلاحية إدارة الكتالوج.</p> : <>
      <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"><article className="rounded-xl border border-[var(--line)] bg-white p-4"><p className="text-xs text-[var(--muted)]">إجمالي المنتجات العالمية</p><b className="mt-1 block text-2xl">{total}</b></article>{statuses.map(status => <article key={status} className="rounded-xl border border-[var(--line)] bg-white p-4"><p className="text-xs text-[var(--muted)]">{labels[status]}</p><b className="mt-1 block text-2xl">{counts[status]}</b></article>)}</section>
      <section className="grid gap-2 rounded-xl border border-[var(--line)] bg-white p-4"><div className="flex justify-between gap-3 text-xs"><span>نسبة اكتمال التعريب</span><b>{percent}%</b></div><div className="h-2 overflow-hidden rounded-full bg-[var(--surface)]"><div className="h-full rounded-full bg-[#749a37]" style={{ width: `${percent}%` }}/></div><p className="text-[10px] text-[var(--muted)]">{complete} من {total} منتجًا مسجلًا بحالة ترجمة مكتملة.</p></section>
      <GlobalProductTranslationControls products={products} providerConfigured={providerConfigured}/>
    </>}
  </section>;
}
