import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPermission } from "@/lib/auth";
import LocalSupplierPricingForm from "@/components/admin/local-supplier-pricing-form";
import { matchLocalCategoryId } from "@/lib/integrations/local-suppliers/catalog";
import { safeLocalSupplierImageUrl } from "@/lib/integrations/local-suppliers/media";
import { isLocalSupplierProductCustomerVisible } from "@/lib/integrations/local-suppliers/publication-visibility";
import { createAdminClient } from "@/lib/supabase/admin";
import { SITE_ORIGIN } from "@/lib/site";

export const dynamic = "force-dynamic";

function localized(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? "");
  }
  return "";
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const resultMessages: Record<string, string> = {
  "provider-not-connected": "لا يمكن اعتماد المنتج قبل نجاح ربط منصة المورد.",
  "product-saved": "تم حفظ تفاصيل المنتج ومراجعته.",
  "product-input-invalid": "تحقق من بيانات المنتج والروابط والأسعار.",
  "product-category-required": "تصنيف المورد فارغ أو لا يطابق تصنيفاً نشطاً. اختر تصنيف Matjark يدوياً للحفظ.",
  "category-assignment-migration-missing": "RPC تعيين تصنيف المورد غير متاحة. تحقق من تطبيق Migration 0154 وتحديث مخطط PostgREST.",
  "category-assignment-permission-denied": "رفضت قاعدة البيانات صلاحية تعيين التصنيف. تحقق من صلاحية إدارة الكتالوج.",
  "category-assignment-failed": "تعذر ربط قسم المنتج بمتجر المنتجات المحلية. راجع سبب قاعدة البيانات في سجل الخادم.",
  "category-list-failed": "تعذر تحميل تصنيفات المنصة النشطة. لم يتم حفظ المنتج.",
  "product-needs-cost-or-availability": "لا يمكن النشر قبل اعتماد تكلفة موجبة للمنتج وخياراته، وتوفر المورد، وكمية مؤكدة أكبر من صفر.",
  "product-not-found": "لم يتم العثور على المنتج المحلي.",
  "product-save-failed": "تعذر حفظ المنتج أو ربطه بمتجر المنتجات المحلية. راجع الترحيلات وسجل قاعدة البيانات.",
  "product-source-save-failed": "تعذر حفظ بيانات المنتج المصدر. راجع سجل الخادم لمعرفة رمز قاعدة البيانات.",
  "publish-migration-missing": "دالة نشر المنتجات المحلية غير متاحة. تحقق من تطبيق Migration 0142 وتحديث مخطط PostgREST؛ أُعيد المنتج للمراجعة.",
  "publish-permission-denied": "رفضت قاعدة البيانات صلاحية النشر. تحقق من جلسة المسؤول وصلاحية إدارة الكتالوج؛ أُعيد المنتج للمراجعة.",
  "publish-rpc-failed": "رفضت قاعدة البيانات إدراج المنتج في متجر المنتجات المحلية. راجع سجل الخادم؛ أُعيد المنتج للمراجعة.",
  "publish-category-invalid": "التصنيف المحدد غير نشط أو ليس تصنيفاً رئيسياً. اختر تصنيفاً رئيسياً نشطاً.",
  "publish-category-store-invalid": "قيد قاعدة البيانات رفض ربط المنتج بمتجر المنتجات المحلية. راجع سجل الخادم ورمزه.",
  "publish-legacy-category-guard": "قاعدة البيانات ما زالت تفرض قيد تصنيفات متاجر البائعين على المنتج المحلي المركزي. يلزم تطبيق/تصحيح Migration 0142؛ أُعيد المنتج للمراجعة.",
  "publish-products-scope-migration": "قيد نطاق المنتجات في قاعدة البيانات لا يسمح بالمنتج المحلي المركزي. يلزم تصحيح/تطبيق Migration 0142.",
  "publish-database-check-failed": "رفض أحد قيود قاعدة البيانات إنشاء المنتج. راجع سجل الخادم لمعرفة اسم القيد؛ أُعيد المنتج للمراجعة.",
  "publish-verification-failed": "تعذر التحقق من ربط المنتج بمتجر المنتجات المحلية بعد النشر؛ أُعيد المنتج للمراجعة.",
  "publish-link-invalid": "لم يثبت ارتباط المنتج بمتجر المنتجات المحلية الصحيح؛ أُعيد المنتج للمراجعة.",
  "publish-rollback-failed": "فشل النشر وتعذر إعادة حالة المنتج تلقائياً. أوقف إتاحته وتحقق من سجل الخادم فوراً.",
  "service-unavailable": "خدمة قاعدة البيانات غير متاحة.",
};

export default async function LocalDropshippingProductDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string; constraint?: string }>;
}) {
  const [{ db }, { id }, query] = await Promise.all([
    requireAdminPermission("catalog.manage", "/admin/local-dropshipping/products"),
    params,
    searchParams,
  ]);
  const admin = createAdminClient();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: product, error } = await db.from("local_dropship_products")
    .select("id,provider_id,external_product_id,external_sku,name,description,images,source_price,supplier_cost_egp,manual_stock_quantity,provider_available,source_status,category_name,category_id,platform_product_id,variants,source_payload,last_synced_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return <section dir="rtl" role="alert" className="rounded-xl bg-orange-50 p-4 text-sm">تعذر تحميل تفاصيل المنتج المحلي. تحقق من تطبيق ترحيلات 0140–0144.</section>;
  if (!product) notFound();

  const [{ data: categories, error: categoriesError }, { data: shippingPrices }, { data: platformProduct }, { data: platformMapping, error: platformMappingError }] = await Promise.all([
    db.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null).order("sort_order"),
    db.from("local_dropship_shipping_prices").select("external_id,governorate_name,governorate_name_ar,price").eq("provider_id", product.provider_id).eq("is_active", true).order("governorate_name_ar"),
    product.platform_product_id
      ? db.from("products").select("id,slug,price,stock_quantity,vendor_id,catalog_scope,admin_deleted_at,is_available,category_id,local_store_id,store:local_category_stores!products_local_store_fk(id,store_slug,status,category_id)").eq("id", product.platform_product_id).maybeSingle()
      : Promise.resolve({ data: null }),
    admin
      ? admin.from("local_dropship_platform_store_products").select("source_product_id,product_id,source_status").eq("source_product_id", id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const platformStore = Array.isArray(platformProduct?.store) ? platformProduct.store[0] : platformProduct?.store;
  const { data: supplierProvider } = await db.from("local_dropship_providers")
    .select("integration_status").eq("id", product.provider_id).maybeSingle();
  const customerPublished = isLocalSupplierProductCustomerVisible({
    source: product,
    product: platformProduct ?? null,
    store: platformStore ?? null,
    mapping: platformMapping ?? null,
    providerIntegrationStatus: supplierProvider?.integration_status ?? "",
    activeCategoryIds: new Set((categories ?? []).map((category) => category.id)),
  });
  const visibilityCheckUnavailable = !admin || Boolean(platformMappingError);
  const publicProductUrl = customerPublished && platformProduct
    ? `${SITE_ORIGIN}/products/${encodeURIComponent(platformProduct.slug || platformProduct.id)}`
    : null;
  const sourcePayload = objectValue(product.source_payload);
  const rawPricing = objectValue(sourcePayload.pricing_reference);
  const pricingReference = {
    shippingExternalId: typeof rawPricing.shipping_external_id === "string" ? rawPricing.shipping_external_id : undefined,
    shippingCostEgp: typeof rawPricing.shipping_cost_egp === "number" ? rawPricing.shipping_cost_egp : undefined,
    profitPercent: typeof rawPricing.profit_percent === "number" ? rawPricing.profit_percent : undefined,
    salePriceEgp: typeof rawPricing.sale_price_egp === "number" ? rawPricing.sale_price_egp : undefined,
  };
  const variants = Array.isArray(product.variants)
    ? product.variants.flatMap((value) => {
      const variant = objectValue(value);
      return typeof variant._id === "string" ? [{
        id: variant._id,
        key: String(variant.key ?? variant.name ?? "خيار"),
        cost: typeof variant.supplier_cost_egp === "number" ? variant.supplier_cost_egp : null,
        quantity: typeof variant.stock_quantity === "number" ? variant.stock_quantity : null,
        available: variant.is_available === true,
      }] : [];
    })
    : [];
  const images = Array.isArray(product.images)
    ? product.images.filter((value): value is string => typeof value === "string")
    : [];
  const previewImages = images.map(safeLocalSupplierImageUrl).filter((value): value is string => Boolean(value));
  const supplierMatchedCategoryId = matchLocalCategoryId(product.category_name, categories ?? []);
  const activeCategoryIds = new Set((categories ?? []).map((category) => category.id));
  const savedCategoryId = product.category_id && activeCategoryIds.has(product.category_id) ? product.category_id : null;
  const selectedCategoryId = savedCategoryId ?? supplierMatchedCategoryId;
  const requireCategorySelection = !supplierMatchedCategoryId && !savedCategoryId;
  const categoryName = (categories ?? []).find((category) => category.id === selectedCategoryId)?.name;
  const result = query.result ?? "";
  const resultMessage = resultMessages[result];
  const constraintMessage = result === "publish-database-check-failed" && /^[a-z0-9_]{1,63}$/i.test(query.constraint ?? "")
    ? `اسم القيد الذي رفض النشر: ${query.constraint}.`
    : "";

  return <section dir="rtl" className="mx-auto grid w-full min-w-0 max-w-6xl gap-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/admin/local-dropshipping/products" className="text-xs font-bold text-[var(--brand-orange)]">المنتجات المحلية</Link>
        <h1 className="mt-1 text-2xl font-black">{localized(product.name) || "تفاصيل المنتج المحلي"}</h1>
        <p className="mt-1 text-xs text-[var(--muted)]">{product.provider_id} · معرف المصدر <span dir="ltr">{product.external_product_id}</span></p>
      </div>
      <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${customerPublished ? "bg-[#eef5df] text-[#526d27]" : "bg-[var(--surface)] text-[var(--muted)]"}`}>{customerPublished ? "ظاهر في كتالوج المنتجات" : product.source_status === "published" ? visibilityCheckUnavailable ? "تعذر التحقق من الظهور" : "اعتماد محفوظ · غير ظاهر في المتجر" : product.source_status === "review" ? "قيد المراجعة" : product.source_status}</span>{publicProductUrl ? <a href={publicProductUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--line)] px-3 py-2 text-xs font-bold">افتح صفحة المنتج في المتجر</a> : null}</div>
    </header>

    {resultMessage ? <p role="status" className={`rounded-xl p-3 text-sm ${result === "product-saved" ? "bg-[#eef5df]" : "bg-orange-50"}`}>{resultMessage} {constraintMessage}</p> : null}
    {categoriesError || platformMappingError ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-xs">تعذر تحميل التصنيفات أو التحقق من ظهور المنتج للعملاء.</p> : null}

    <div className="grid gap-4 lg:grid-cols-[minmax(15rem,0.7fr)_minmax(0,1.3fr)]">
      <aside className="grid content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-3">
        {previewImages.length ? <div className="grid grid-cols-2 gap-2">{previewImages.slice(0, 6).map((image, index) => <div key={`${image}-${index}`} className={`relative aspect-square overflow-hidden rounded-xl bg-[var(--surface)] ${index === 0 ? "col-span-2 aspect-[1.5/1]" : ""}`}><Image src={image} alt="" fill sizes="(max-width:1024px) 90vw, 360px" unoptimized className="object-contain"/></div>)}</div> : <div className="grid aspect-[1.5/1] place-items-center rounded-xl bg-[var(--surface)] text-xs text-[var(--muted)]">لا توجد صورة صالحة للمعاينة</div>}
        <dl className="grid gap-2 rounded-xl bg-[var(--surface)] p-3 text-xs sm:grid-cols-2">
          <div><dt className="text-[var(--muted)]">تصنيف المورد</dt><dd className="mt-1 font-bold">{product.category_name ?? "غير معلن"}</dd></div>
          <div><dt className="text-[var(--muted)]">تصنيف Matjark</dt><dd className="mt-1 font-bold">{localized(categoryName) || "غير معيّن"}</dd></div>
          <div><dt className="text-[var(--muted)]">الكمية</dt><dd className="mt-1 font-bold">{product.manual_stock_quantity ?? "غير معلنة"}</dd></div>
          <div><dt className="text-[var(--muted)]">تحديث المورد</dt><dd className="mt-1 font-bold">{product.last_synced_at ? new Date(product.last_synced_at).toLocaleString("ar-EG") : "—"}</dd></div>
          {platformProduct ? <><div><dt className="text-[var(--muted)]">سعر العميل</dt><dd className="mt-1 font-bold">{Number(platformProduct.price).toLocaleString("ar-EG")} ج.م</dd></div><div><dt className="text-[var(--muted)]">الظهور في الكتالوج</dt><dd className="mt-1 font-bold">{platformProduct.is_available ? "متاح" : "غير متاح"}</dd></div></> : null}
        </dl>
        <p className="break-all text-[10px] text-[var(--muted)]">SKU المورد: <span dir="ltr">{product.external_sku ?? "—"}</span></p>
        {product.source_status === "published" && !platformProduct ? <p role="alert" className="rounded-lg bg-orange-50 p-2 text-[10px] leading-5">الاعتماد محفوظ لكن سجل المنتج غير موجود في الكتالوج. أعد حفظ الحالة «نشر للعملاء» ليعيد Control ربطه ويتحقق من ظهوره.</p> : null}
      </aside>

      <LocalSupplierPricingForm
        productId={product.id}
        productName={localized(product.name)}
        productDescription={localized(product.description)}
        productImages={images}
        supplierCost={product.supplier_cost_egp}
        sourcePrice={product.source_price}
        quantity={product.manual_stock_quantity}
        status={product.source_status}
        customerPublished={customerPublished}
        variants={variants}
        shippingRates={(shippingPrices ?? []).map((rate) => ({ externalId: rate.external_id, label: rate.governorate_name_ar || rate.governorate_name, price: Number(rate.price) }))}
        pricingReference={pricingReference}
        categoryId={selectedCategoryId}
        categories={(categories ?? []).map((category) => ({ id: category.id, name: category.name, slug: category.slug }))}
        requireCategorySelection={requireCategorySelection}
        returnTo={`/admin/local-dropshipping/products/${product.id}`}
      />
    </div>
  </section>;
}
