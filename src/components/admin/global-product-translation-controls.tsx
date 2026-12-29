"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeProductTranslationSettings, saveProductTranslationSettings, translateLegacyGlobalProduct, translateLegacyGlobalProductsBatch } from "@/app/admin/dropshipping/actions";

type TranslationProduct = {
  product_id: string;
  translation_status: string;
  translation_error_code: string | null;
  original_name: unknown;
  product: unknown;
};

function field(value: unknown, language: "ar" | "en") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const text = (value as Record<string, unknown>)[language];
  return typeof text === "string" ? text : "";
}

export function GlobalProductTranslationControls({ products, providerConfigured }: { products: TranslationProduct[]; providerConfigured: boolean }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => { void (async () => {
      const result = await saveProductTranslationSettings(data);
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  function removeSettings() {
    if (!window.confirm("حذف مفتاح DeepL المشفر من إعدادات لوحة التحكم؟")) return;
    startTransition(() => { void (async () => {
      const result = await removeProductTranslationSettings();
      setMessage(result.message);
      if (result.ok) router.refresh();
    })(); });
  }

  function runBatch(mode: "pending" | "failed") {
    setMessage("");
    startTransition(() => { void (async () => {
      const result = await translateLegacyGlobalProductsBatch(mode);
      setMessage(result.message);
      if (result.processed) router.refresh();
    })(); });
  }

  function translateOne(productId: string) {
    const data = new FormData();
    data.set("product_id", productId);
    startTransition(() => { void (async () => {
      const result = await translateLegacyGlobalProduct(data);
      setMessage(result.message);
      router.refresh();
    })(); });
  }

  return <div className="grid gap-4">
    <section className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
      <div><h2 className="font-black">إعداد مزود الترجمة</h2><p className="mt-1 text-xs leading-5 text-[var(--muted)]">يُحفظ المفتاح مشفرًا ولا يُعاد إلى المتصفح. يمكنك ضبطه هنا أو عبر DEEPL_AUTH_KEY وDEEPL_API_URL على الخادم.</p></div>
      <form onSubmit={saveSettings} className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,.7fr)_auto] sm:items-end">
        <label className="grid gap-1 text-xs font-bold">مفتاح DeepL<input name="deepl_auth_key" type="password" autoComplete="new-password" minLength={8} maxLength={512} required className="min-h-10 rounded-lg border border-[var(--line)] px-3" dir="ltr"/></label>
        <label className="grid gap-1 text-xs font-bold">نوع الحساب<select name="endpoint" defaultValue="https://api.deepl.com/v2/translate" className="min-h-10 rounded-lg border border-[var(--line)] bg-white px-2"><option value="https://api.deepl.com/v2/translate">DeepL API Pro</option><option value="https://api-free.deepl.com/v2/translate">DeepL API Free</option></select></label>
        <button type="submit" disabled={busy} className="min-h-10 rounded-lg border border-[var(--line)] px-4 text-xs font-bold disabled:opacity-50">حفظ المفتاح المشفر</button>
      </form>
      {providerConfigured ? <p className="text-xs text-[#42620f]">مزود الترجمة مضبوط وجاهز للاستخدام.</p> : <p className="text-xs text-[var(--muted)]">لم يتم ضبط مفتاح ترجمة حتى الآن.</p>}
      <button type="button" disabled={busy} onClick={removeSettings} className="min-h-9 w-fit rounded-lg border border-red-200 px-3 text-[11px] font-bold text-red-700 disabled:opacity-50">حذف المفتاح المخزن في قاعدة البيانات</button>
    </section>
    <section className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
      <div><h2 className="font-black">تشغيل دفعات الترجمة</h2><p className="mt-1 text-xs leading-5 text-[var(--muted)]">تعالج كل دفعة منتجين كحد أقصى. تحفظ النتيجة لكل منتج ويمكنك إيقاف العمل بين الدفعات ثم استكماله لاحقًا.</p></div>
      {!providerConfigured ? <p role="status" className="rounded-lg bg-orange-50 p-3 text-xs leading-5 text-orange-900">مفتاح DeepL غير مضبوط. أضف DEEPL_AUTH_KEY إلى إعدادات الخادم؛ سيبقى الأصل محفوظًا حتى تتوفر الترجمة.</p> : null}
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !providerConfigured} onClick={() => runBatch("pending")} className="min-h-10 rounded-lg bg-[var(--brand-orange)] px-4 text-xs font-bold text-white disabled:opacity-50">{busy ? "جارٍ تنفيذ الدفعة…" : "ترجمة الدفعة التالية"}</button><button type="button" disabled={busy || !providerConfigured} onClick={() => runBatch("failed")} className="min-h-10 rounded-lg border border-[var(--line)] px-4 text-xs font-bold disabled:opacity-50">إعادة محاولة الفاشل</button></div>
      {message ? <p role="status" className="rounded-lg bg-[var(--surface)] p-3 text-xs">{message}</p> : null}
    </section>
    <section className="grid gap-2">
      <h2 className="font-black">منتجات تحتاج إلى مراجعة</h2>
      {products.length ? products.map(row => {
        const product = row.product && typeof row.product === "object" && !Array.isArray(row.product) ? row.product as Record<string, unknown> : {};
        const original = row.original_name && typeof row.original_name === "object" && !Array.isArray(row.original_name) ? row.original_name as Record<string, unknown> : {};
        const originalTitle = typeof original.source === "string" ? original.source : field(original, "en");
        return <article key={row.product_id} className="grid gap-2 rounded-xl border border-[var(--line)] bg-white p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0"><p className="truncate text-xs font-black">{field(product.name, "ar") || originalTitle || "منتج عالمي"}</p><p className="mt-1 truncate text-[11px] text-[var(--muted)]" dir="auto">المصدر: {originalTitle || field(product.name, "en") || "—"}</p><p className="mt-1 text-[10px] text-[var(--muted)]">الحالة: {row.translation_status}{row.translation_error_code ? ` · ${row.translation_error_code}` : ""}</p></div>
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !providerConfigured} onClick={() => translateOne(row.product_id)} className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-[11px] font-bold disabled:opacity-50">ترجمة هذا المنتج</button><Link href={`/admin/dropshipping/products/${row.product_id}`} className="inline-flex min-h-9 items-center rounded-lg px-3 text-[11px] font-bold text-[var(--brand-orange)]">مراجعة الأصل والعرض</Link></div>
        </article>;
      }) : <p className="rounded-xl border border-dashed border-[var(--line)] p-5 text-center text-xs text-[var(--muted)]">لا توجد منتجات معلقة للمراجعة.</p>}
    </section>
  </div>;
}
