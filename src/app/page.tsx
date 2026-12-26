import Link from "next/link";
import { getOptionalUser } from "@/lib/auth";
import { appOrigins } from "@/lib/app-origins";

export const dynamic = "force-dynamic";
export default async function HomePage() {
  const { user, profile } = await getOptionalUser();
  const destination = profile?.role === "vendor" ? "/merchant" : "/admin";
  return <main className="mx-auto grid min-h-dvh max-w-5xl place-items-center px-4 py-10" dir="rtl"><section className="w-full max-w-2xl rounded-3xl border border-[var(--line)] bg-white p-6 shadow-sm sm:p-10"><p className="text-sm font-extrabold text-[#64852e]">متجرك · مركز العمليات</p><h1 className="mt-2 text-3xl font-black">الإدارة والتجار</h1><p className="mt-3 leading-7 text-[var(--muted)]">بوابة مستقلة لإدارة المنصة والمتاجر والعمليات التجارية والمنتجات العالمية.</p><div className="mt-6 flex flex-wrap gap-3">{user ? <Link className="rounded-xl bg-[var(--brand-orange)] px-5 py-3 font-bold text-white" href={destination}>فتح لوحة العمل</Link> : <Link className="rounded-xl bg-[var(--brand-orange)] px-5 py-3 font-bold text-white" href="/login?next=%2Fadmin">تسجيل الدخول</Link>}<a className="rounded-xl border border-[var(--line)] px-5 py-3 font-bold" href={`${appOrigins.customer}/store`}>متجر العملاء</a></div></section></main>;
}
