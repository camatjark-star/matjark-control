import Link from "next/link";
import Image from "next/image";
import { getMyStaffPermissions, requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { savePendingLocalSupplierCredential, saveSafkaApiKey, saveSafkaCodPolicy, startSafkaConnection, syncSafkaProducts, syncSafkaShippingPrices, testSafkaConnection } from "@/app/admin/local-dropshipping/actions";
import LocalSupplierPricingForm from "@/components/admin/local-supplier-pricing-form";
import { matchLocalCategoryId } from "@/lib/integrations/local-suppliers/catalog";

export const dynamic = "force-dynamic";

const providerStatus: Record<string, string> = {
  not_connected: "غير مربوط",
  needs_configuration: "يحتاج إعدادات",
  testing: "قيد الاختبار",
  connected: "متصل · اختبار ناجح",
  paused: "متوقف",
  error: "فشل الاتصال",
  access_required: "بانتظار بيانات API رسمية",
};

const resultText: Record<string, string> = {
  "credential-invalid": "مفتاح API قصير أو غير صالح.",
  "credential-saved": "حُفظ المفتاح مشفرًا. شغّل اختبار الاتصال للتحقق منه.",
  "credential-save-failed": "تعذر حفظ بيانات المورد.",
  "provider-credential-invalid": "تحقق من المنصة ومفتاح API؛ يجب أن يكون المفتاح غير فارغ وألا يتجاوز 8192 حرفًا.",
  "provider-credential-saved": "حُفظت بيانات الربط مشفرة. اختبار الاتصال ما زال متوقفًا حتى اعتماد API رسمي.",
  "provider-credential-save-failed": "تعذر حفظ بيانات الربط المشفرة.",
  "provider-status-save-failed": "حُفظ المفتاح مشفرًا لكن تعذر تحديث حالة المنصة؛ أعد تحميل الصفحة للتحقق.",
  "encryption-unavailable": "تعذر تشفير المفتاح. تحقق من إعداد مفتاح تشفير التكاملات على الخادم (32 بايت).",
  "webhook-setup-failed": "تعذر إنشاء إعدادات webhook الآمنة.",
  "safka-connected": "عاد Safka إلى لوحة التحكم. اختبر اتصال قراءة المنتجات للتأكد من المفتاح.",
  "connection-ok": "نجح اختبار قراءة منتجات Safka. لم يُرسل أي طلب شراء.",
  "connection-failed": "فشل الاتصال. راجع مفتاح API وصلاحية Public API في Safka.",
  "sync-failed": "تعذرت مزامنة الكتالوج؛ راجع سجل العمليات.",
  "sync-partial": "اكتملت المزامنة جزئيًا؛ تعذر جلب بعض تفاصيل المخزون أو التكلفة، فراجع سجل العمليات والمنتجات قبل النشر.",
  "product-saved": "تم حفظ مراجعة المنتج.",
  "product-source-save-failed": "تعذر حفظ بيانات المنتج المصدر. راجع سجل الخادم لمعرفة رمز قاعدة البيانات.",
  "publish-migration-missing": "دالة نشر المنتجات المحلية غير متاحة في قاعدة البيانات. تحقق من تطبيق Migration 0142 وتحديث مخطط PostgREST؛ أُعيد المنتج للمراجعة.",
  "publish-permission-denied": "رفضت قاعدة البيانات صلاحية النشر. تحقق من جلسة المسؤول وصلاحية إدارة الكتالوج؛ أُعيد المنتج للمراجعة.",
  "publish-rpc-failed": "رفضت قاعدة البيانات إنشاء المنتج في متجر التصنيف. راجع سجل الخادم؛ أُعيد المنتج للمراجعة.",
  "publish-category-invalid": "التصنيف المحدد غير نشط أو ليس تصنيفاً رئيسياً. اختر تصنيفاً رئيسياً نشطاً.",
  "publish-category-store-invalid": "قيد قاعدة البيانات رفض ربط المنتج بمتجر التصنيف. راجع سجل الخادم ورمزه.",
  "publish-products-scope-migration": "قيد نطاق المنتجات في قاعدة البيانات لا يسمح بالمنتج المحلي المركزي. يلزم تصحيح/تطبيق Migration 0142.",
  "publish-database-check-failed": "رفض أحد قيود قاعدة البيانات إنشاء المنتج. راجع سجل الخادم لمعرفة اسم القيد؛ أُعيد المنتج للمراجعة.",
  "publish-verification-failed": "تعذر التحقق من ربط المنتج بمتجر التصنيف بعد النشر؛ أُعيد المنتج للمراجعة.",
  "publish-link-invalid": "لم يثبت ارتباط المنتج بمتجر التصنيف الصحيح؛ أُعيد المنتج للمراجعة.",
  "publish-rollback-failed": "فشل النشر وتعذر إعادة حالة المنتج تلقائياً. أوقف إتاحته وتحقق من سجل الخادم فوراً.",
  "product-needs-cost-or-availability": "لا يمكن النشر قبل اعتماد تكلفة موجبة للمنتج وخياراته، وتوفر المورد، وكمية مؤكدة أكبر من صفر.",
  "cod-terms-required": "أدخل شروط تحصيل COD المؤكدة قبل تفعيله.",
  "cod-enabled": "تم تسجيل سياسة COD التي تحقق منها المسؤول.",
  "cod-disabled": "تم إيقاف COD لهذا المورد.",
  "cod-policy-save-failed": "تعذر حفظ سياسة COD.",
  "product-input-invalid": "تحقق من التكلفة والكمية والحالة.",
  "service-unavailable": "خدمة قاعدة البيانات غير متاحة.",
};

function localized(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? "—");
  }
  return String(value ?? "—");
}

function money(value: number) {
  return `${value.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
}

export default async function LocalDropshippingAdminPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const [{ db, profile }, params] = await Promise.all([requireAdminPermission("catalog.manage", "/admin/local-dropshipping"), searchParams]);
  const permissions = await getMyStaffPermissions(db);
  const canManageSystem = profile.role === "super_admin" || permissions.includes("system.manage");
  const admin = createAdminClient();
  const [{ data: providers, error: providerError }, { data: products, error: productError }, { data: runs }, { data: shippingPrices, error: shippingPriceError }, { data: categories }] = await Promise.all([
    db.from("local_dropship_providers").select("id,display_name,integration_status,public_status_message,last_verified_at,last_sync_at,last_error_code,capabilities,customer_cod_supported,customer_cod_terms,customer_cod_verified_at").order("id"),
    db.from("local_dropship_products").select("id,provider_id,external_product_id,external_sku,name,description,images,source_price,supplier_cost_egp,manual_stock_quantity,provider_available,source_status,category_name,category_id,platform_product_id,variants,source_payload,last_synced_at").order("updated_at", { ascending: false }).limit(80),
    db.from("local_dropship_sync_runs").select("id,provider_id,operation,status,imported_count,updated_count,error_count,response_time_ms,safe_error_code,started_at").order("started_at", { ascending: false }).limit(12),
    db.from("local_dropship_shipping_prices").select("external_id,governorate_name,governorate_name_ar,price").eq("provider_id", "safka").eq("is_active", true).order("governorate_name_ar"),
    db.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null).order("sort_order"),
  ]);
  const { data: configuredCredentials, error: credentialError } = admin
    ? await admin.from("local_dropship_credentials").select("provider_id,updated_at").in("provider_id", ["safka", "taager", "angazny", "msweq"])
    : { data: null, error: null };
  const configuredProviders = new Set((configuredCredentials ?? []).map((credential) => credential.provider_id));
  const listed = products ?? [];
  const platformProductIds = listed.flatMap((product) => product.platform_product_id ? [product.platform_product_id] : []);
  const { data: platformProducts, error: platformProductsError } = platformProductIds.length
    ? await db.from("products").select("id,is_available,category_id,local_store_id,store:local_category_stores!products_local_store_fk(status,category_id)").in("id", platformProductIds)
    : { data: [], error: null };
  const activeCategoryIds = new Set((categories ?? []).map((category) => category.id));
  const customerPublishedProductIds = new Set((platformProducts ?? []).flatMap((platformProduct) => {
    const store = Array.isArray(platformProduct.store) ? platformProduct.store[0] : platformProduct.store;
    return platformProduct.is_available
      && platformProduct.local_store_id
      && store?.status === "active"
      && store.category_id === platformProduct.category_id
      && activeCategoryIds.has(store.category_id)
      ? [platformProduct.id]
      : [];
  }));
  const shippingRates = (shippingPrices ?? []).map((rate) => ({
    externalId: rate.external_id,
    label: rate.governorate_name_ar || rate.governorate_name,
    price: Number(rate.price),
  })).filter((rate) => Number.isFinite(rate.price) && rate.price >= 0);
  const result = params.result ?? "";

  return <section dir="rtl" className="grid gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-bold text-[var(--brand-orange)]">Matjark-Control · نظام مستقل عن إدارة المتاجر والسائقين</p>
        <h1 className="mt-1 text-2xl font-black">الدروبشيبنج المحلي</h1>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">إدارة الموردين المصريين وكتالوجهم وطلبات المتاجر. المنتجات لا تصل للتجار قبل مراجعتها، وتكلفة Safka لا تُستنتج من حقل sale_price.</p>
      </div>
      <div className="flex flex-wrap gap-2"><Link href="/admin/local-dropshipping/products" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">المنتجات المحلية</Link><Link href="/admin/local-dropshipping/import" className="inline-flex min-h-11 items-center rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">استيراد المنتجات</Link><Link href="/admin/local-dropshipping/orders" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">الطلبات والتسويات</Link></div>
    </header>
    {resultText[result] || result.startsWith("sync-ok-") ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">{result.startsWith("sync-ok-") ? `اكتملت المزامنة: ${result.split("-")[2]} جديد، ${result.split("-")[3]} تحديث.` : resultText[result]}</p> : null}
    {providerError || !(providers ?? []).some((provider) => provider.id === "safka") ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل سجل الموردين المحليين. تحقق من تطبيق Migration 0140؛ لن تظهر خانات الربط قبل إنشاء سجل Safqa في قاعدة البيانات.</p> : null}
    {credentialError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر التحقق من بيانات الربط المحفوظة.</p> : null}
    {productError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل الكتالوج. تأكد من تطبيق Migration 0140 على بيئة التطوير.</p> : null}
    {platformProductsError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر التحقق من ظهور المنتجات المحلية للعملاء.</p> : null}

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {(providers ?? []).map((provider) => {
        const rows = listed.filter((product) => product.provider_id === provider.id);
        return <article key={provider.id} className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
          <div className="flex items-start justify-between gap-2"><div><h2 className="font-black">{provider.display_name}</h2><p className="mt-1 text-xs text-[var(--muted)]">{providerStatus[provider.integration_status] ?? provider.integration_status}</p></div><span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[10px] font-bold">{rows.length} منتج</span></div>
          <p className="min-h-12 text-xs leading-6 text-[var(--muted)]">{provider.public_status_message}</p>
          {provider.id === "safka" ? <div className="grid gap-2 border-t border-[var(--line)] pt-3">
            <p className="text-[11px] leading-5 text-[var(--muted)]">{configuredProviders.has("safka") ? "مفتاح Safka محفوظ مشفرًا ولا يُعرض مرة أخرى." : "اربط حساب Safqa من خلال موافقة Safka، أو أدخل مفتاح Public API صادرًا مسبقًا."}</p>
            <div className="grid gap-1"><form action={startSafkaConnection}><button className="min-h-10 w-full rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">ربط حساب Safqa وتسجيل Webhooks</button></form><p className="text-[10px] leading-5 text-[var(--muted)]">هذا المسار ينشئ المفتاح بعد موافقة Safka ويسجل روابط تحديث المنتجات والطلبات تلقائيًا.</p></div>
            <form action={saveSafkaApiKey} className="grid gap-2"><label className="grid gap-1 text-xs font-bold">مفتاح Safka Public API لإدخاله يدويًا<input name="api_key" type="password" autoComplete="off" spellCheck={false} dir="ltr" inputMode="text" minLength={8} maxLength={8192} required className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono" placeholder="الصق مفتاح Safka هنا"/></label><p className="text-[10px] leading-5 text-[var(--muted)]">أدخل مفتاح المورد فقط، وليس مفاتيح Supabase. الحفظ يشفره على الخادم ولا يختبره؛ اضغط «اختبار الاتصال» بعد الحفظ. الإدخال اليدوي لا يغيّر روابط Webhooks الموجودة لدى Safka.</p><button type="submit" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ المفتاح مشفرًا</button></form>
            <div className="grid grid-cols-2 gap-2"><form action={testSafkaConnection}><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-2 text-xs font-bold">اختبار الاتصال</button></form><form action={syncSafkaProducts}><button className="min-h-10 w-full rounded-lg border border-[var(--line)] px-2 text-xs font-bold">مزامنة المنتجات</button></form></div>
            {canManageSystem ? <form action={saveSafkaCodPolicy} className="grid gap-2 rounded-xl bg-[var(--surface)] p-3"><label className="flex items-start gap-2 text-xs font-bold"><input name="customer_cod_supported" type="checkbox" defaultChecked={provider.customer_cod_supported} className="mt-0.5 size-4 accent-[var(--brand-orange)]"/><span>تم التحقق من دعم المورد لتحصيل COD</span></label><label className="grid gap-1 text-[10px] font-bold">شروط التحصيل المؤكدة<textarea name="customer_cod_terms" rows={2} defaultValue={provider.customer_cod_terms} maxLength={1000} className="rounded-lg border border-[var(--line)] bg-white p-2 text-xs" placeholder="اكتب شروط المورد التي تم التحقق منها"/></label><button className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ سياسة التحصيل</button></form> : <p className="rounded-lg bg-[var(--surface)] p-2 text-[10px]">تحصيل COD: {provider.customer_cod_supported ? "مفعل بعد التحقق" : "غير مفعل"}</p>}
            <p className="text-[10px] leading-5 text-[var(--muted)]">تُجلب تكلفة المورد والكمية الصريحة من API؛ راجع أي قيمة غير معلنة قبل نشر المنتج.</p>
          </div> : <div className="grid gap-2 border-t border-[var(--line)] pt-3">
            <p className="text-[11px] leading-5 text-[var(--muted)]">{configuredProviders.has(provider.id) ? "بيانات الربط محفوظة بتشفير الخادم ولا يمكن عرضها مرة أخرى." : "أدخل مفتاح API أو رمز الوصول الصادر من المنصة. لن تظهر قيمة المفتاح بعد الحفظ."}</p>
            <form action={savePendingLocalSupplierCredential} className="grid gap-2">
              <input type="hidden" name="provider_id" value={provider.id}/>
              <label className="grid gap-1 text-xs font-bold">مفتاح API / رمز الوصول<input name="api_key" type="password" autoComplete="off" spellCheck={false} dir="ltr" maxLength={8192} required className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-sm font-mono" placeholder="أدخل بيانات الربط التي وفرتها المنصة"/></label>
              <button type="submit" className="min-h-10 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">حفظ بيانات الربط مشفرة</button>
            </form>
            <p className="text-[10px] leading-5 text-[var(--muted)]">لن تُستخدم هذه البيانات أو يُدّعى نجاح الاتصال قبل توفر طريقة API رسمية موثقة.</p>
            <button type="button" disabled aria-describedby={`connection-test-${provider.id}`} className="min-h-10 w-full cursor-not-allowed rounded-lg border border-[var(--line)] px-3 text-xs font-bold opacity-50">اختبار الاتصال غير متاح</button>
            <p id={`connection-test-${provider.id}`} className="text-[10px] leading-5 text-[var(--muted)]">يُفعّل الاختبار بعد إضافة endpoint ومصادقة موثقين من المنصة.</p>
          </div>}
        </article>;
      })}
    </div>

    <section className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-black">كتالوج المنتجات المستوردة</h2><p className="mt-1 text-xs text-[var(--muted)]">تُجلب تكلفة المورد والكمية عندما يرسلها API؛ اختر محافظة لحساب شحنها وسعر البيع والربح كنسبة مرتبطة.</p></div><div className="flex items-center gap-2"><form action={syncSafkaShippingPrices}><button className="min-h-9 rounded-lg border border-[var(--brand-orange)] px-3 text-[10px] font-bold text-[var(--brand-orange)]">مزامنة أسعار الشحن</button></form><span className="text-xs text-[var(--muted)]">{listed.length} من آخر المنتجات</span></div></div>
      {shippingPriceError ? <p role="alert" className="rounded-lg bg-orange-50 p-2 text-[10px]">تعذر تحميل أسعار شحن Safka.</p> : !shippingRates.length ? <p role="status" className="rounded-lg bg-orange-50 p-2 text-[10px]">أسعار الشحن غير متزامنة. اضغط «مزامنة أسعار الشحن» لجلب أسعار المحافظات الفعلية.</p> : null}
      {listed.length ? <div className="grid gap-2">{listed.map((product) => {
        const imageUrl = Array.isArray(product.images)
          ? product.images.find((image): image is string => {
              if (typeof image !== "string") return false;
              try {
                const url = new URL(image);
                return url.protocol === "https:" && !url.username && !url.password;
              } catch {
                return false;
              }
            }) ?? null
          : null;
        const sourcePayload = product.source_payload && typeof product.source_payload === "object" && !Array.isArray(product.source_payload) ? product.source_payload as Record<string, unknown> : {};
        const rawPricingReference = sourcePayload.pricing_reference && typeof sourcePayload.pricing_reference === "object" && !Array.isArray(sourcePayload.pricing_reference) ? sourcePayload.pricing_reference as Record<string, unknown> : {};
        const pricingReference = {
          shippingExternalId: typeof rawPricingReference.shipping_external_id === "string" ? rawPricingReference.shipping_external_id : undefined,
          shippingCostEgp: typeof rawPricingReference.shipping_cost_egp === "number" ? rawPricingReference.shipping_cost_egp : undefined,
          profitPercent: typeof rawPricingReference.profit_percent === "number" ? rawPricingReference.profit_percent : undefined,
          salePriceEgp: typeof rawPricingReference.sale_price_egp === "number" ? rawPricingReference.sale_price_egp : undefined,
        };
        const variants = Array.isArray(product.variants) ? (product.variants as Array<Record<string, unknown>>).flatMap((variant) => typeof variant._id === "string" ? [{
          id: variant._id,
          key: String(variant.key ?? "خيار"),
          cost: typeof variant.supplier_cost_egp === "number" ? variant.supplier_cost_egp : null,
          quantity: typeof variant.stock_quantity === "number" ? variant.stock_quantity : null,
          available: variant.is_available === true,
        }] : []) : [];
        const supplierMatchedCategoryId = matchLocalCategoryId(product.category_name, categories ?? []);
        const savedCategoryId = typeof product.category_id === "string" && (categories ?? []).some((category) => category.id === product.category_id)
          ? product.category_id
          : null;
        const matchedCategoryId = savedCategoryId ?? supplierMatchedCategoryId;
        const requireCategorySelection = !savedCategoryId && !supplierMatchedCategoryId;
        return <article key={product.id} className="grid gap-2 rounded-2xl border border-[var(--line)] bg-white p-2.5 shadow-[0_6px_18px_rgba(36,39,43,.04)] sm:p-3 lg:grid-cols-[9rem_minmax(0,1fr)] xl:grid-cols-[10rem_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 lg:grid-cols-1 lg:items-start">
          <div className="relative aspect-square w-20 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)] lg:w-full">
            {imageUrl
              ? <Image src={imageUrl} alt={localized(product.name)} fill unoptimized sizes="(max-width:1024px) 80px, 160px" className="object-contain"/>
              : <div className="grid h-full place-items-center text-[10px] text-[var(--muted)]">بلا صورة</div>}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-1.5"><h3 className="line-clamp-2 min-w-0 text-xs font-black leading-5">{localized(product.name)}</h3><span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-bold ${product.provider_available ? "bg-[#eef5df] text-[#526d27]" : "bg-orange-50 text-orange-800"}`}>{product.provider_available ? "متاح" : "غير متاح"}</span></div>
            <p className="mt-1 truncate text-[10px] text-[var(--muted)]">{product.provider_id} · <span dir="ltr">{product.external_product_id}</span></p>
            {product.supplier_cost_egp === null && product.source_price !== null ? <p className="mt-1 text-[10px] leading-4 text-[var(--muted)]">سعر معلن من المصدر: <b className="text-[var(--foreground)]">{money(Number(product.source_price))}</b> · غير مؤكد كتكلفة</p> : null}
          </div>
        </div>
        <LocalSupplierPricingForm productId={product.id} supplierCost={product.supplier_cost_egp} sourcePrice={product.source_price} quantity={product.manual_stock_quantity} status={product.source_status} customerPublished={Boolean(product.platform_product_id && customerPublishedProductIds.has(product.platform_product_id))} variants={variants} shippingRates={shippingRates} pricingReference={pricingReference} categoryId={matchedCategoryId} categories={(categories ?? []).map((category) => ({ id: category.id, name: category.name, slug: category.slug }))} requireCategorySelection={requireCategorySelection}/>
      </article>;
      })}</div> : <p className="rounded-xl border border-dashed border-[var(--line)] p-6 text-center text-sm text-[var(--muted)]">لا توجد منتجات مستوردة بعد.</p>}
    </section>

    <section className="grid gap-2 rounded-2xl border border-[var(--line)] bg-white p-4"><h2 className="font-black">سجل المزامنة والاتصال</h2>{runs?.length ? runs.map((run) => <div key={run.id} className="grid gap-1 rounded-lg bg-[var(--surface)] p-3 text-xs sm:grid-cols-[1fr_auto]"><span>{run.provider_id} · {run.operation} · {run.status}</span><span>{run.imported_count} جديد · {run.updated_count} تحديث · {run.error_count} أخطاء · {run.response_time_ms ?? "—"} ms</span>{run.safe_error_code ? <span className="text-orange-700 sm:col-span-2">{run.safe_error_code}</span> : null}<time className="text-[10px] text-[var(--muted)]">{new Date(run.started_at).toLocaleString("ar-EG")}</time></div>) : <p className="text-sm text-[var(--muted)]">لا توجد عمليات بعد.</p>}</section>
  </section>;
}
