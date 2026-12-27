import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Store } from "lucide-react";
import { GlobalCategoryStoreStatusForm } from "@/components/admin/dropshipping-forms";
import { requireAdminPermission } from "@/lib/auth";
import { localized, safeRemoteImage } from "@/lib/marketplace";

export const dynamic = "force-dynamic";

type GlobalStoreSummary = {
  store_id: string;
  store_slug: string;
  store_name: unknown;
  image_url: string | null;
  store_description: unknown;
  store_status: string;
  created_at: string;
  category_id: string;
  category_name: unknown;
  category_slug: string;
  product_count: number;
  published_count: number;
  review_count: number;
  unavailable_count: number;
};

export default async function GlobalCategoryStoresPage() {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/stores");
  const { data, error } = await db.rpc("get_global_category_store_summaries");
  const stores = (data ?? []) as GlobalStoreSummary[];

  return <section dir="rtl" className="grid w-full min-w-0 gap-5 pb-2">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/admin/dropshipping" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>مركز الدروب شيبنج</Link>
        <h1 className="mt-2 text-2xl font-black">متاجر المنتجات العالمية</h1>
        <p className="mt-1 text-sm text-[var(--muted)]">متجر افتراضي واحد لكل تصنيف رئيسي؛ تُسند المنتجات إليه تلقائيًا حسب تصنيفها.</p>
      </div>
      <Link href="/admin/dropshipping/products" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[var(--line)] px-3 text-xs font-bold"><Store size={15}/>المنتجات المستوردة</Link>
    </header>

    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-4 text-sm text-orange-900">تعذر تحميل متاجر المنتجات العالمية. تحقق من تطبيق Migration 0117 وصلاحية إدارة الكتالوج.</p> : stores.length ? <>
      <p className="text-xs text-[var(--muted)]">{stores.length} متجر تصنيف</p>
      <div className="grid gap-3">{stores.map(store => {
        const image = store.image_url ? safeRemoteImage(store.image_url) : null;
        return <article key={store.store_id} className="grid gap-4 border-b border-[var(--line)] py-4 sm:grid-cols-[5rem_minmax(0,1fr)_auto] sm:items-center">
          <div className="relative aspect-square w-20 overflow-hidden rounded-lg bg-[var(--surface)]">{image ? <Image src={image} alt="" fill sizes="80px" className="object-cover"/> : <span className="grid h-full place-items-center text-[10px] text-[var(--muted)]">لا صورة</span>}</div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-black">{localized(store.store_name as never)}</h2><span className="rounded-md bg-[var(--surface)] px-2 py-1 text-[10px] font-bold">{store.store_status === "active" ? "نشط" : store.store_status === "paused" ? "موقوف" : "مؤرشف"}</span></div>
            <p className="mt-1 text-sm font-bold text-[var(--muted)]">التصنيف الرئيسي: {localized(store.category_name as never)}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{localized(store.store_description as never)}</p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs"><span>المنتجات: <b>{Number(store.product_count)}</b></span><span>منشورة: <b>{Number(store.published_count)}</b></span><span>قيد المراجعة: <b>{Number(store.review_count)}</b></span><span>غير متوفرة: <b>{Number(store.unavailable_count)}</b></span></div>
            <p className="mt-1 text-[10px] text-[var(--muted)]">أنشئ في {new Date(store.created_at).toLocaleDateString("ar-EG")} · <span dir="ltr">{store.store_slug}</span></p>
          </div>
          <div className="grid gap-2 sm:min-w-48"><Link href={`/admin/dropshipping/stores/${store.store_id}`} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--line)] px-3 text-xs font-bold">عرض المنتجات</Link><GlobalCategoryStoreStatusForm storeId={store.store_id} status={store.store_status}/></div>
        </article>;
      })}</div>
    </> : <p role="status" className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد متاجر عالمية بعد. تُنشأ تلقائيًا عند حفظ أول منتج عالمي في تصنيف نشط.</p>}
  </section>;
}