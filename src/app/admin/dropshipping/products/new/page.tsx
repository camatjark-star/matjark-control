import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requireAdminPermission } from "@/lib/auth";
import { localized } from "@/lib/marketplace";
import { GlobalProductForm } from "@/components/admin/dropshipping-forms";

export const dynamic = "force-dynamic";

export default async function NewGlobalProductPage() {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const [{ data: suppliers, error: suppliersError }, { data: categories, error: categoriesError }] = await Promise.all([
    db.from("global_dropship_suppliers").select("id,provider_id,display_name,status").order("display_name"),
    db.from("categories").select("id,name").eq("is_active", true).is("parent_id", null).order("sort_order").limit(200),
  ]);
  const categoryOptions = (categories ?? []).map(category=>({id:category.id,name:localized(category.name as never)}));
  return <section dir="rtl" className="mx-auto grid w-full min-w-0 max-w-[74rem] gap-5 overflow-x-hidden px-0 sm:px-1 2xl:px-0">
    <header><Link href="/admin/dropshipping/products" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>العودة إلى المنتجات المستوردة</Link><h1 className="mt-2 text-2xl font-black">استيراد منتج عالمي</h1><p className="mt-1 text-sm leading-6 text-[var(--muted)]">اختر المورد يدويًا، راجع بيانات المنتج وسعره، ثم احفظه للمراجعة. الاعتماد والنشر منفصلان.</p></header>
    {suppliersError || categoriesError ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل الموردين أو التصنيفات.</p> : null}
    {!suppliers?.length ? <p role="status" className="rounded-xl bg-orange-50 p-4 text-sm">أضف موردًا أولًا من <Link href="/admin/dropshipping" className="font-bold underline">مركز الدروب شيبنج</Link>.</p> : null}
    <GlobalProductForm suppliers={suppliers ?? []} categories={categoryOptions}/>
  </section>;
}
