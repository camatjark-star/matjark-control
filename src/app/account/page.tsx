import { redirect } from "next/navigation";
import { getOptionalUser } from "@/lib/auth";
import { appOrigins } from "@/lib/app-origins";

export const dynamic = "force-dynamic";
export default async function ControlAccountPage() {
  const { user, profile } = await getOptionalUser();
  if (!user) redirect("/login?next=%2Faccount");
  if (profile?.role === "admin" || profile?.role === "super_admin") redirect("/admin");
  if (profile?.role === "vendor") redirect("/merchant");
  return <main className="mx-auto max-w-2xl px-4 py-12" dir="rtl"><section className="rounded-2xl border border-[var(--line)] bg-white p-6"><h1 className="text-2xl font-black">هذه البوابة مخصصة للإدارة والتجار</h1><p className="mt-3 leading-7 text-[var(--muted)]">حسابك لا يملك صلاحية لوحة التحكم. يمكنك متابعة التسوق من متجر متجرك.</p><a className="mt-5 inline-flex rounded-xl bg-[var(--brand-orange)] px-5 py-3 font-bold text-white" href={`${appOrigins.customer}/store`}>الانتقال إلى متجر العملاء</a></section></main>;
}
