import Link from "next/link";
import { Boxes, LayoutDashboard, PackagePlus, PlugZap, Store, Truck } from "lucide-react";

export default function GlobalDropshippingLayout({ children }: { children: React.ReactNode }) {
  return (
    <section dir="rtl" className="grid w-full min-w-0 max-w-full gap-4 overflow-x-hidden pb-4 sm:gap-5">
      <nav aria-label="تنقل الدروب شيبنج العالمي" className="sticky top-2 z-30 -mx-1 max-w-full overflow-x-auto rounded-2xl border border-[var(--line)] bg-[color:var(--surface-raised)]/95 p-1.5 shadow-sm backdrop-blur-xl sm:static sm:mx-0">
        <div className="flex min-w-max items-center gap-1">
          <Link href="/admin/dropshipping" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <LayoutDashboard size={15} /> نظرة عامة
          </Link>
          <Link href="/admin/dropshipping/products" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <Boxes size={15} /> المنتجات
          </Link>
          <Link href="/admin/dropshipping/stores" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <Store size={15} /> متاجر المنتجات العالمية
          </Link>
          <Link href="/admin/dropshipping/products/new" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <PackagePlus size={15} /> استيراد
          </Link>
          <Link href="/admin/dropshipping/orders" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <Truck size={15} /> التوريد
          </Link>
          <Link href="/admin/integrations" className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs font-bold text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]">
            <PlugZap size={15} /> منصات الموردين
          </Link>
        </div>
      </nav>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
