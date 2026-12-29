import Link from "next/link";
import { requireAdminPermission } from "@/lib/auth";
import { localized } from "@/lib/marketplace";
import { GlobalProductForm } from "@/components/admin/dropshipping-forms";
import { GlobalImportListsPanel } from "@/components/admin/global-import-lists-panel";

export const dynamic = "force-dynamic";

export default async function NewGlobalProductPage({ searchParams }: { searchParams: Promise<{ list?: string; external_product_id?: string }> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const params = await searchParams;
  const [{ data: suppliers, error: suppliersError }, { data: categories, error: categoriesError }, { data: listRows, error: listsError }] = await Promise.all([
    db.from("global_dropship_suppliers").select("id,provider_id,display_name,status").order("display_name"),
    db.from("categories").select("id,name").eq("is_active", true).is("parent_id", null).order("sort_order").limit(200),
    db.from("global_import_lists").select("id,name,status,items:global_import_list_products(count)").eq("status", "active").order("created_at", { ascending: false }),
  ]);
  const categoryOptions = (categories ?? []).map(category=>({id:category.id,name:localized(category.name as never)}));
  const lists = (listRows ?? []).map(row => ({
    id: row.id,
    name: row.name,
    status: row.status,
    product_count: Array.isArray(row.items) ? Number((row.items[0] as { count?: number } | undefined)?.count ?? 0) : 0,
  }));
  return <section dir="rtl" className="mx-auto grid w-full min-w-0 max-w-[112rem] gap-5 overflow-x-hidden px-0 pb-8 sm:px-1 2xl:px-0">
    {suppliersError || categoriesError || listsError ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل الموردين أو التصنيفات أو قوائم الاستيراد. تأكد من تطبيق Migration 0126.</p> : null}
    {!suppliers?.length ? <p role="status" className="rounded-xl bg-orange-50 p-4 text-sm">أضف موردًا أولًا من <Link href="/admin/dropshipping" className="font-bold underline">مركز الدروب شيبنج</Link>.</p> : null}
    <GlobalImportListsPanel lists={lists}/>
    <GlobalProductForm suppliers={suppliers ?? []} categories={categoryOptions} lists={lists} initialListId={params.list ?? ""} initialProductId={params.external_product_id ?? ""}/>
  </section>;
}
