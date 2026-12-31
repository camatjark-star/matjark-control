import Link from "next/link";
import Image from "next/image";
import { requireAdminPermission } from "@/lib/auth";
import { syncSafkaProducts, syncSafkaShippingPrices } from "@/app/admin/local-dropshipping/actions";
import LocalSupplierPricingForm from "@/components/admin/local-supplier-pricing-form";
import { matchLocalCategoryId } from "@/lib/integrations/local-suppliers/catalog";
import { isLocalSupplierProductCustomerVisible } from "@/lib/integrations/local-suppliers/publication-visibility";

export const dynamic = "force-dynamic";

const resultText: Record<string, string> = {
  "sync-failed": "تعذرت مزامنة الكتالوج؛ راجع سجل العمليات.",
  "sync-partial": "اكتملت المزامنة جزئيًا؛ تعذر جلب بعض تفاصيل المخزون أو التكلفة، فراجع سجل العمليات والمنتجات قبل النشر.",
  "product-saved": "تم حفظ مراجعة المنتج.",
  "product-source-save-failed": "تعذر حفظ بيانات المنتج المصدر. راجع سجل الخادم لمعرفة رمز قاعدة البيانات.",
  "publish-migration-missing": "دالة نشر المنتجات المحلية غير متاحة في قاعدة البيانات. تحقق من تطبيق Migration 0142 وتحديث مخطط PostgREST؛ أُعيد المنتج للمراجعة.",
  "publish-permission-denied": "رفضت قاعدة البيانات صلاحية النشر. تحقق من جلسة المسؤول وصلاحية إدارة الكتالوج؛ أُعيد المنتج للمراجعة.",
  "publish-rpc-failed": "رفضت قاعدة البيانات إدراج المنتج في متجر المنتجات المحلية. راجع سجل الخادم؛ أُعيد المنتج للمراجعة.",
  "publish-category-invalid": "التصنيف المحدد غير نشط أو ليس تصنيفاً رئيسياً. اختر تصنيفاً رئيسياً نشطاً.",
  "publish-category-store-invalid": "قيد قاعدة البيانات رفض ربط المنتج بمتجر المنتجات المحلية. راجع سجل الخادم ورمزه.",
  "publish-products-scope-migration": "قيد نطاق المنتجات في قاعدة البيانات لا يسمح بالمنتج المحلي المركزي. يلزم تصحيح/تطبيق Migration 0142.",
  "publish-variant-price-invalid": "تعذر تسعير أحد خيارات المنتج. راجع تكلفة الخيارات ثم أعد النشر.",
  "publish-database-check-failed": "رفض أحد قيود قاعدة البيانات إنشاء المنتج. راجع سجل الخادم لمعرفة اسم القيد؛ أُعيد المنتج للمراجعة.",
  "publish-verification-failed": "تعذر التحقق من ربط المنتج بمتجر المنتجات المحلية بعد النشر؛ أُعيد المنتج للمراجعة.",
  "publish-link-invalid": "لم يثبت ارتباط المنتج بمتجر المنتجات المحلية الصحيح؛ أُعيد المنتج للمراجعة.",
  "publish-rollback-failed": "فشل النشر وتعذر إعادة حالة المنتج تلقائياً. أوقف إتاحته وتحقق من سجل الخادم فوراً.",
  "product-needs-cost-or-availability": "لا يمكن النشر قبل اعتماد تكلفة موجبة للمنتج وخياراته، وتوفر المورد، وكمية مؤكدة أكبر من صفر.",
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
  const [{ db }, params] = await Promise.all([requireAdminPermission("catalog.manage", "/admin/local-dropshipping"), searchParams]);
  const [{ data: products, error: productError }, { data: runs }, { data: shippingPrices, error: shippingPriceError }, { data: categories }] = await Promise.all([
    db.from("local_dropship_products").select("id,provider_id,external_product_id,external_sku,name,description,images,source_price,supplier_cost_egp,manual_stock_quantity,provider_available,source_status,category_name,category_id,platform_product_id,variants,source_payload,last_synced_at").order("updated_at", { ascending: false }).limit(80),
    db.from("local_dropship_sync_runs").select("id,provider_id,operation,status,imported_count,updated_count,error_count,response_time_ms,safe_error_code,started_at").order("started_at", { ascending: false }).limit(12),
    db.from("local_dropship_shipping_prices").select("external_id,governorate_name,governorate_name_ar,price").eq("provider_id", "safka").eq("is_active", true).order("governorate_name_ar"),
    db.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null).order("sort_order"),
  ]);
  const listed = products ?? [];
  const supplierProviderIds = [...new Set(listed.map((product) => product.provider_id))];
  const { data: supplierProviders } = supplierProviderIds.length
    ? await db.from("local_dropship_providers").select("id,integration_status").in("id", supplierProviderIds)
    : { data: [] };
  const supplierProviderById = new Map((supplierProviders ?? []).map((provider) => [provider.id, provider]));
  const platformProductIds = listed.flatMap((product) => product.platform_product_id ? [product.platform_product_id] : []);
  const [{ data: platformProducts, error: platformProductsError }, { data: platformMappings, error: platformMappingsError }] = platformProductIds.length
    ? await Promise.all([
      db.from("products").select("id,vendor_id,catalog_scope,admin_deleted_at,is_available,category_id,local_store_id,store:local_category_stores!products_local_store_fk(id,store_slug,status,category_id)").in("id", platformProductIds),
      db.from("local_dropship_platform_store_products").select("source_product_id,product_id,source_status").in("source_product_id", listed.map((product) => product.id)),
    ])
    : [{ data: [], error: null }, { data: [], error: null }];
  const activeCategoryIds = new Set((categories ?? []).map((category) => category.id));
  const platformProductsById = new Map((platformProducts ?? []).map((platformProduct) => [platformProduct.id, platformProduct]));
  const platformMappingsBySourceId = new Map((platformMappings ?? []).map((mapping) => [mapping.source_product_id, mapping]));
  const customerPublishedProductIds = new Set(listed.flatMap((source) => {
    const product = source.platform_product_id ? platformProductsById.get(source.platform_product_id) : null;
    const store = Array.isArray(product?.store) ? product.store[0] : product?.store;
    const mapping = platformMappingsBySourceId.get(source.id);
    return isLocalSupplierProductCustomerVisible({
      source,
      product: product ?? null,
      store: store ?? null,
      mapping: mapping ?? null,
      providerIntegrationStatus: supplierProviderById.get(source.provider_id)?.integration_status ?? "",
      activeCategoryIds,
    }) && source.platform_product_id ? [source.platform_product_id] : [];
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
        <p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">إدارة منصات الموردين المصريين وكتالوجها. تُراجع المنتجات قبل النشر في متجر المنتجات المحلية، وتظل تكلفة المورد منفصلة عن سعر البيع.</p>
      </div>
      <div className="flex flex-wrap gap-2"><Link href="/admin/integrations" className="inline-flex min-h-11 items-center rounded-xl bg-[var(--ink)] px-4 text-sm font-bold text-[var(--canvas)]">منصات الموردين والاتصال</Link><Link href="/admin/local-dropshipping/products" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">المنتجات المحلية</Link><Link href="/admin/local-dropshipping/import" className="inline-flex min-h-11 items-center rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-bold text-white">استيراد المنتجات</Link><Link href="/admin/local-dropshipping/orders" className="inline-flex min-h-11 items-center rounded-xl border border-[var(--line)] px-4 text-sm font-bold">الطلبات والتسويات</Link></div>
    </header>
    {resultText[result] || result.startsWith("sync-ok-") ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">{result.startsWith("sync-ok-") ? `اكتملت المزامنة: ${result.split("-")[2]} جديد، ${result.split("-")[3]} تحديث.` : resultText[result]}</p> : null}
    {productError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل الكتالوج. تأكد من تطبيق Migration 0140 على بيئة التطوير.</p> : null}
    {platformProductsError || platformMappingsError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر التحقق من ظهور المنتجات المحلية للعملاء.</p> : null}

    <section className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-lg font-black">كتالوج المنتجات المستوردة</h2><p className="mt-1 text-xs text-[var(--muted)]">تُجلب تكلفة المورد والكمية عندما يرسلها API؛ اختر محافظة لحساب شحنها وسعر البيع والربح كنسبة مرتبطة.</p></div><div className="flex flex-wrap items-center gap-2"><form action={syncSafkaProducts}><button className="min-h-9 rounded-lg border border-[var(--brand-orange)] px-3 text-[10px] font-bold text-[var(--brand-orange)]">مزامنة المنتجات</button></form><form action={syncSafkaShippingPrices}><button className="min-h-9 rounded-lg border border-[var(--line)] px-3 text-[10px] font-bold">مزامنة أسعار الشحن</button></form><span className="text-xs text-[var(--muted)]">{listed.length} من آخر المنتجات</span></div></div>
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

    <section className="grid gap-2 rounded-2xl border border-[var(--line)] bg-white p-4"><h2 className="font-black">سجل مزامنة الكتالوج</h2>{runs?.length ? runs.map((run) => <div key={run.id} className="grid gap-1 rounded-lg bg-[var(--surface)] p-3 text-xs sm:grid-cols-[1fr_auto]"><span>{run.provider_id} · {run.operation} · {run.status}</span><span>{run.imported_count} جديد · {run.updated_count} تحديث · {run.error_count} أخطاء · {run.response_time_ms ?? "—"} ms</span>{run.safe_error_code ? <span className="text-orange-700 sm:col-span-2">{run.safe_error_code}</span> : null}<time className="text-[10px] text-[var(--muted)]">{new Date(run.started_at).toLocaleString("ar-EG")}</time></div>) : <p className="text-sm text-[var(--muted)]">لا توجد عمليات بعد.</p>}</section>
  </section>;
}
