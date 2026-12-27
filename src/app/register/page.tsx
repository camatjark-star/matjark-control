import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/forms/auth-form";

export const metadata: Metadata = { title: "إنشاء حساب", robots: { index: false, follow: false } };

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="mx-auto min-h-[18rem] max-w-md animate-pulse rounded-2xl bg-[var(--surface)]" aria-label="جاري تحميل إنشاء الحساب" />}>
      <AuthForm mode="register" fallbackDestination="/admin" />
    </Suspense>
  );
}
