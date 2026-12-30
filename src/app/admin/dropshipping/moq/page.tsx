import Link from "next/link";
import { requireAdminPermission } from "@/lib/auth";
import { saveGlobalMoqRule } from "@/app/admin/dropshipping/actions";
import { displayText } from "@/lib/localization";

export const dynamic = "force-dynamic";

const scopes: Record<string, string> = {
  global: "قاعدة عامة", provider: "منصة", supplier: "مورد", category: "تصنيف", product: "منتج", variant: "خيار منتج",
};

type TargetOption = { id: string; label: string };
type RuleFormProps = {
  rule?: Record<string, unknown>;
  providers: { id: string; display_name: string }[];
  suppliers: TargetOption[];
  categories: TargetOption[];
  products: TargetOption[];
  variants: TargetOption[];
};

function RuleForm({ rule, providers, suppliers, categories, products, variants }: RuleFormProps) {
  const scope = String(rule?.scope ?? "global");
  const targetId = String(rule?.supplier_id ?? rule?.category_id ?? rule?.product_id ?? rule?.variant_id ?? "");
  const inputClass = "min-h-10 rounded-lg border border-[var(--line)] bg-white px-3 text-sm";
  return <form action={saveGlobalMoqRule} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {rule?.id ? <input type="hidden" name="rule_id" value={String(rule.id)} /> : null}
    <label className="grid gap-1 text-xs font-bold">اسم القاعدة<input name="name" required minLength={2} maxLength={120} defaultValue={String(rule?.name ?? "")} className={inputClass} placeholder="الحد العام للطلب الدولي" /></label>
    <label className="grid gap-1 text-xs font-bold">نطاق التطبيق<select name="scope" defaultValue={scope} className={inputClass}>{Object.entries(scopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="grid gap-1 text-xs font-bold">المنصة (لقاعدة المنصة)<select name="provider_id" defaultValue={String(rule?.provider_id ?? "")} className={inputClass}><option value="">اختر المنصة</option>{providers.map(row => <option key={row.id} value={row.id}>{row.display_name}</option>)}</select></label>
    <label className="grid gap-1 text-xs font-bold">المورد / التصنيف / المنتج / الخيار<select name="target_id" defaultValue={targetId} className={inputClass}><option value="">لا ينطبق أو اختر الهدف المناسب للنطاق</option><optgroup label="الموردون">{suppliers.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup><optgroup label="التصنيفات">{categories.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup><optgroup label="المنتجات العالمية">{products.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup><optgroup label="خيارات المنتجات العالمية">{variants.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</optgroup></select></label>
    <label className="grid gap-1 text-xs font-bold">الحد الأدنى لقيمة المنتجات (ج.م)<input name="minimum_order_value_egp" type="number" min="0" step="0.01" defaultValue={rule?.minimum_order_value_egp == null ? "" : String(rule.minimum_order_value_egp)} className={inputClass} /></label>
    <label className="grid gap-1 text-xs font-bold">الحد الأدنى للقطع<input name="minimum_quantity" type="number" min="1" step="1" defaultValue={rule?.minimum_quantity == null ? "" : String(rule.minimum_quantity)} className={inputClass} /></label>
    <label className="flex min-h-10 items-center gap-2 text-xs font-bold"><input type="checkbox" name="is_active" value="on" defaultChecked={rule?.is_active !== false} />القاعدة مفعّلة</label>
    <button className="min-h-10 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">{rule ? "حفظ تعديل قاعدة MOQ" : "إضافة قاعدة MOQ"}</button>
  </form>;
}

export default async function GlobalMoqPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/moq");
  const [params, rulesResult, providersResult, suppliersResult, categoriesResult, productsResult] = await Promise.all([
    searchParams,
    db.from("global_moq_rules").select("*").order("updated_at", { ascending: false }),
    db.from("global_dropship_providers").select("id,display_name").order("display_name"),
    db.from("global_dropship_suppliers").select("id,display_name").order("display_name").limit(500),
    db.from("categories").select("id,name").order("name").limit(1000),
    db.from("products").select("id,name").eq("catalog_scope", "global").order("created_at", { ascending: false }).limit(1000),
  ]);
  const suppliers = (suppliersResult.data ?? []).map(row => ({ id: row.id, label: `${row.display_name} · مورد` }));
  const categories = (categoriesResult.data ?? []).map(row => ({ id: row.id, label: `${displayText(row.name)} · تصنيف` }));
  const products = (productsResult.data ?? []).map(row => ({ id: row.id, label: `${displayText(row.name)} · منتج` }));
  const productIds = (productsResult.data ?? []).map(row => row.id);
  const variantsResult = productIds.length
    ? await db.from("product_variants").select("id,name,product_id").in("product_id", productIds).limit(2000)
    : { data: [], error: null };
  const productNames = new Map((productsResult.data ?? []).map(row => [row.id, displayText(row.name)]));
  const variants = (variantsResult.data ?? []).map(row => ({ id: row.id, label: `${displayText(row.name)} · ${productNames.get(row.product_id) ?? "منتج"}` }));
  const rules = rulesResult.data ?? [];
  const dataError = [rulesResult.error, providersResult.error, suppliersResult.error, categoriesResult.error, productsResult.error, variantsResult.error].some(Boolean);
  const scopeTarget = (rule: typeof rules[number]) => {
    if (rule.scope === "global") return "كل المنتجات العالمية";
    if (rule.scope === "provider") return providersResult.data?.find(row => row.id === rule.provider_id)?.display_name ?? rule.provider_id;
    if (rule.scope === "supplier") return suppliers.find(row => row.id === rule.supplier_id)?.label ?? rule.supplier_id;
    if (rule.scope === "category") return categories.find(row => row.id === rule.category_id)?.label ?? rule.category_id;
    if (rule.scope === "product") return products.find(row => row.id === rule.product_id)?.label ?? rule.product_id;
    if (rule.scope === "variant") return variants.find(row => row.id === rule.variant_id)?.label ?? rule.variant_id;
    return "—";
  };

  return <section dir="rtl" className="grid min-w-0 gap-5">
    <header><Link href="/admin/dropshipping" className="text-xs font-bold text-[var(--brand-orange)]">العمليات العالمية</Link><div className="mt-2 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-black">قواعد الحد الأدنى للطلب (MOQ)</h1><p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">تُفحص القاعدة الأكثر تخصيصًا لكل سطر عند إتمام الطلب: الخيار ثم المنتج ثم المورد ثم المنصة ثم التصنيف ثم القاعدة العامة. قيمة الحد تخص قيمة المنتجات قبل الضريبة والشحن.</p></div></div></header>
    {typeof params.saved === "string" ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">تم حفظ قاعدة MOQ وسُجل التغيير في سجل التدقيق.</p> : null}
    {typeof params.error === "string" ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر حفظ قاعدة MOQ. تحقق من أن الهدف يطابق النطاق وأن هناك حدًا للقيمة أو عدد القطع.</p> : null}
    {dataError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل بعض الأهداف أو القواعد. راجع تطبيق Migration 0129 وصلاحيات catalog.manage.</p> : null}
    <section className="rounded-2xl border border-[var(--line)] p-4 sm:p-5"><h2 className="text-lg font-black">قاعدة جديدة</h2><p className="mt-1 text-xs leading-6 text-[var(--muted)]">عند غياب قاعدة مطابقة لا يُفرض حد إضافي. لا تُقبل قواعد بحد قيمة صفر وعدد قطع فارغ.</p><div className="mt-4"><RuleForm providers={providersResult.data ?? []} suppliers={suppliers} categories={categories} products={products} variants={variants}/></div></section>
    <section className="grid gap-3"><h2 className="text-lg font-black">القواعد الفعالة والمحفوظة ({rules.length})</h2>{rules.map(rule => <article key={rule.id} className="rounded-2xl border border-[var(--line)] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-black">{rule.name}</h3><p className="mt-1 text-xs text-[var(--muted)]">{scopes[rule.scope] ?? rule.scope} · {scopeTarget(rule)}</p><p className="mt-1 text-xs">{rule.minimum_order_value_egp == null ? "دون حد قيمة" : `قيمة لا تقل عن ${Number(rule.minimum_order_value_egp).toFixed(2)} ج.م`} · {rule.minimum_quantity == null ? "دون حد قطع" : `${rule.minimum_quantity} قطعة على الأقل`} · {rule.is_active ? "مفعّلة" : "متوقفة"}</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${rule.is_active ? "bg-[#eef5df] text-[#506721]" : "bg-[var(--surface)] text-[var(--muted)]"}`}>{rule.is_active ? "تُفحص عند الطلب" : "متوقفة"}</span></div><details className="mt-3 border-t border-[var(--line)] pt-3"><summary className="cursor-pointer text-sm font-bold text-[var(--brand-orange)]">تعديل القاعدة</summary><div className="mt-3"><RuleForm rule={rule as unknown as Record<string, unknown>} providers={providersResult.data ?? []} suppliers={suppliers} categories={categories} products={products} variants={variants}/></div></details></article>)}{!rules.length && !rulesResult.error ? <p className="rounded-xl border border-dashed border-[var(--line)] p-6 text-sm text-[var(--muted)]">لا توجد قواعد MOQ بعد؛ الطلبات العالمية لا تخضع الآن لحد أدنى مخصص حتى تضيف قاعدة.</p> : null}</section>
  </section>;
}
