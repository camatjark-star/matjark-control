import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";
import { GlobalProductEditForm, GlobalProductStatusForm, GlobalProductSupplyCostForm, SyncGlobalSupplierPriceForm } from "@/components/admin/dropshipping-forms";
import { formatPrice, localized, safeRemoteImage } from "@/lib/marketplace";
import { requireAdminPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

type ProductPreview = {
  id: string;
  slug: string | null;
  name: unknown;
  description: unknown;
  images: unknown;
  price: number;
  discount_price: number | null;
  stock_quantity: number;
  is_available: boolean;
  category_id: string | null;
  global_eta_days_min: number | null;
  global_eta_days_max: number | null;
  global_return_policy: unknown;
};

type PreviewVariant = {
  id: string;
  name: unknown;
  sku: string | null;
  price_delta: number;
  stock_quantity: number;
  is_available: boolean;
  is_default: boolean;
  sort_order: number;
};

type EditableVariant = Pick<PreviewVariant, "id" | "name">;

export default async function GlobalProductReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const { data: source, error } = await db.from("global_product_sources")
    .select("product_id,provider_id,external_product_id,source_url,source_status,supplier_currency,supplier_cost,international_shipping_cost,fx_rate,known_fees,landed_cost_snapshot,sale_price_snapshot,synced_stock,original_name,original_description,original_payload,localized_payload,translation_status,translation_error_code,pricing_rule_snapshot,product:products!global_product_sources_product_id_fkey(id,slug,name,description,images,price,discount_price,stock_quantity,is_available,category_id,global_eta_days_min,global_eta_days_max,global_return_policy),supplier:global_dropship_suppliers!global_product_sources_supplier_id_fkey(display_name,source_country)")
    .eq("product_id", id).maybeSingle();
  if (error) return <section dir="rtl" className="rounded-2xl bg-orange-50 p-5 text-sm text-orange-900" role="alert">تعذر تحميل معاينة المنتج. تحقق من Migration 0108 وصلاحية الكتالوج.</section>;
  if (!source) notFound();

  const product = (Array.isArray(source.product) ? source.product[0] : source.product) as ProductPreview | null;
  const supplier = Array.isArray(source.supplier) ? source.supplier[0] : source.supplier;
  if (!product) notFound();
  const { data: variants, error: variantsError } = await db.from("product_variants")
    .select("id,name,sku,price_delta,stock_quantity,is_available,is_default,sort_order")
    .eq("product_id", product.id).order("sort_order");
  const { data: categoryRows } = await db.from("categories").select("id,name").eq("is_active", true).is("parent_id", null).order("sort_order").limit(200);
  const categories = (categoryRows ?? []).map(category => ({ id: category.id, name: localized(category.name as never) }));
  const images = Array.isArray(product.images)
    ? product.images.map(value => typeof value === "string" ? safeRemoteImage(value) : null).filter((value): value is string => Boolean(value))
    : [];
  const returnPolicy = product.global_return_policy && typeof product.global_return_policy === "object"
    ? localized(product.global_return_policy as Record<string, string>) : "تُطبق سياسة المنتج المعروضة عند الطلب.";
  const salePrice = Number(product.discount_price && product.discount_price > 0 ? product.discount_price : product.price);
  const expectedProfit = salePrice - Number(source.landed_cost_snapshot);
  const storeBaseUrl = process.env.NEXT_PUBLIC_CUSTOMER_APP_URL?.trim() || "https://matjark.store";
  const publicProductUrl = product.slug ? new URL(`/global-products/${encodeURIComponent(product.slug)}`, storeBaseUrl).toString() : null;

  return <section dir="rtl" className="mx-auto grid w-full min-w-0 max-w-6xl gap-5 pb-2">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><Link href="/admin/dropshipping/products" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--muted)]"><ArrowRight size={14}/>المنتجات العالمية</Link><h1 className="mt-2 text-2xl font-black">معاينة ومراجعة المنتج قبل النشر</h1><p className="mt-1 text-sm text-[var(--muted)]">معاينة إدارية للبيانات التي ستظهر للعميل، مع تفاصيل التكلفة والمصدر المحمية.</p><p className="mt-2 text-xs">حالة الترجمة: <b>{source.translation_status === "complete" ? "مكتملة" : source.translation_status === "partial" ? "جزئية" : source.translation_status === "failed" ? "فشلت" : "تحتاج مراجعة"}</b>{source.translation_error_code ? <span className="ms-2 text-orange-800" dir="ltr">{source.translation_error_code}</span> : null}</p></div><GlobalProductStatusForm productId={product.id} currentStatus={source.source_status}/></header>
    <article className="grid gap-5 rounded-3xl border border-[var(--line)] bg-white p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.85fr)]">
      <div className="grid content-start gap-3">
        {images.length ? <div className="grid grid-cols-2 gap-2">{images.slice(0, 6).map((image, index)=><div key={`${image}-${index}`} className={`relative overflow-hidden rounded-2xl bg-[var(--surface)] ${index === 0 ? "col-span-2 aspect-[1.7/1]" : "aspect-square"}`}><Image src={image} alt={`${localized(product.name as never)} · صورة ${index + 1}`} fill sizes="(max-width: 768px) 90vw, 580px" className="object-cover"/></div>)}</div> : <div className="grid aspect-[1.7/1] place-items-center rounded-2xl bg-[var(--surface)] text-sm text-[var(--muted)]">لا توجد صور للمعاينة</div>}
        <div className="grid gap-2 rounded-2xl border border-[var(--line)] p-4"><p className="text-xs font-bold text-[#749a37]">معاينة واجهة العميل</p><h2 className="text-xl font-black">{localized(product.name as never)}</h2><p className="whitespace-pre-wrap text-sm leading-7 text-[var(--muted)]">{localized(product.description as never) || "لا يوجد وصف."}</p><p className="text-lg font-black text-[var(--brand-orange)]">{formatPrice(salePrice)}</p><p className="text-xs text-[var(--muted)]">التوصيل المتوقع: {product.global_eta_days_min ?? "—"} إلى {product.global_eta_days_max ?? "—"} يومًا</p><p className="text-xs leading-6 text-[var(--muted)]">سياسة الإرجاع: {returnPolicy}</p>{source.source_status === "published" && publicProductUrl ? <a href={publicProductUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-10 w-fit items-center gap-2 rounded-lg border border-[var(--line)] px-3 text-xs font-bold">فتح صفحة المتجر<ExternalLink size={14}/></a> : null}</div>
      </div>
      <div className="grid content-start gap-3">
        <section className="rounded-2xl bg-[var(--surface)] p-4"><h2 className="font-black">خيارات المنتج والمخزون</h2>{variantsError ? <p role="alert" className="mt-2 text-xs text-red-700">تعذر تحميل خيارات المنتج.</p> : variants?.length ? <div className="mt-3 grid gap-2">{(variants as PreviewVariant[]).map(variant=><div key={variant.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 text-xs"><div><p className="font-bold">{localized(variant.name as never)} {variant.is_default ? "· افتراضي" : ""}</p>{variant.sku ? <p className="mt-1 text-[10px] text-[var(--muted)]" dir="ltr">SKU: {variant.sku}</p> : null}</div><div className="text-left"><b>{formatPrice(salePrice + Number(variant.price_delta))}</b><p className={variant.is_available && variant.stock_quantity > 0 ? "mt-1 text-[#42620f]" : "mt-1 text-red-700"}>{variant.is_available && variant.stock_quantity > 0 ? `متاح · مخزون ${variant.stock_quantity}` : "غير متاح"}</p></div></div>)}</div> : <p className="mt-2 text-xs text-[var(--muted)]">منتج بسعر واحد · مخزون {product.stock_quantity}.</p>}</section>
        <section className="rounded-2xl border border-[var(--line)] p-4"><h2 className="font-black">مصدر التوريد (للمراجعة الداخلية)</h2><dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2"><div><dt className="text-[var(--muted)]">المنصة</dt><dd className="font-bold">{source.provider_id}</dd></div><div><dt className="text-[var(--muted)]">المورد</dt><dd className="font-bold">{supplier?.display_name ?? "—"}</dd></div><div><dt className="text-[var(--muted)]">حالة المصدر</dt><dd className="font-bold">{source.source_status}</dd></div><div><dt className="text-[var(--muted)]">معرّف المصدر</dt><dd className="font-mono" dir="ltr">{source.external_product_id}</dd></div><div className="sm:col-span-2"><dt className="text-[var(--muted)]">رابط المصدر</dt><dd>{source.source_url ? <a href={source.source_url} target="_blank" rel="noreferrer" className="break-all font-bold text-[var(--brand-orange)]">{source.source_url}</a> : "—"}</dd></div></dl><SyncGlobalSupplierPriceForm productId={product.id} providerId={source.provider_id}/><GlobalProductSupplyCostForm key={`${source.supplier_cost}:${source.international_shipping_cost}:${source.fx_rate}:${source.known_fees}:${product.price}:${product.discount_price}`} productId={product.id} supplierCost={source.supplier_cost} shippingCost={source.international_shipping_cost} fxRate={source.fx_rate} knownFees={source.known_fees} salePrice={salePrice} landedCost={source.landed_cost_snapshot} currency={source.supplier_currency}/><div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-[var(--surface)] p-3 text-xs"><p>تكلفة المورد <b className="mt-1 block">{source.supplier_currency} {Number(source.supplier_cost).toFixed(4)}</b></p><p>التكلفة الواصلة <b className="mt-1 block">{formatPrice(Number(source.landed_cost_snapshot))}</b></p><p>الربح المتوقع <b className={`mt-1 block ${expectedProfit < 0 ? "text-red-700" : "text-[#42620f]"}`}>{formatPrice(expectedProfit)}</b></p><p>قاعدة التسعير <b className="mt-1 block">{String((source.pricing_rule_snapshot as Record<string, unknown> | null)?.method ?? "يدوية")}</b></p><p>المخزون المثبت <b className="mt-1 block">{source.synced_stock}</b></p></div></section>
      </div>
    </article>
    <GlobalProductEditForm product={product} categories={categories} variants={(variants ?? []) as EditableVariant[]} localizedPayload={source.localized_payload}/>
  </section>;
}
