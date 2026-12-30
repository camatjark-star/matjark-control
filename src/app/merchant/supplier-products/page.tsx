import Link from "next/link";
import { requireMerchant } from "@/lib/auth";
import { addLocalSupplierProductToStore } from "@/app/admin/local-dropshipping/actions";
import LocalSupplierPriceFields from "@/components/merchant/local-supplier-price-fields";

export const dynamic = "force-dynamic";

function localized(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return String(record.ar ?? record.en ?? "منتج");
  }
  return String(value ?? "منتج");
}

export default async function MerchantSupplierProductsPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const [{ db, vendor }, params] = await Promise.all([requireMerchant("/merchant/supplier-products"), searchParams]);
  const [{ data, error }, { data: existing }] = await Promise.all([
    db.from("local_dropship_products").select("id,provider_id,external_product_id,name,description,images,source_price,supplier_cost_egp,manual_stock_quantity,provider_available,variants,provider:local_dropship_providers(display_name,integration_status)").eq("source_status", "published").eq("provider_available", true).order("updated_at", { ascending: false }).limit(100),
    db.from("local_dropship_store_products").select("source_product_id").eq("vendor_id", vendor.id),
  ]);
  const { data: categoryLinks } = await db.from("vendor_categories").select("category:categories(id,name,slug)").eq("vendor_id", vendor.id);
  const categories = (categoryLinks ?? []).flatMap((row) => {
    const value = Array.isArray(row.category) ? row.category[0] : row.category;
    return value ? [value] : [];
  });
  const added = new Set((existing ?? []).map((row) => row.source_product_id));
  const messages: Record<string, string> = {
    added: "أُضيف المنتج إلى متجرك. راجع سعر البيع ومخزونه من إدارة المنتجات.",
    invalid: "تحقق من هامش الربح وسعر البيع.",
    "already-added": "هذا المنتج موجود بالفعل في متجرك.",
    "store-unavailable": "يجب أن يكون المتجر معتمدًا ومفتوحًا.",
    "not-available": "المنتج أو مخزونه لا يطابق إعدادات متجرك.",
  };

  return <section dir="rtl" className="grid gap-4">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold text-[var(--brand-orange)]">الدروبشيبنج المحلي</p><h1 className="mt-1 text-2xl font-black">استيراد المنتجات إلى متجري</h1><p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">اختر منتجًا معتمدًا وحدد هامش الربح والتصنيف من تصنيفات متجرك. تكلفة المورد وهامشك لا يظهران لعملائك. المنتجات ذات المخزون غير المعلن تحتاج مخزونًا غير متتبع أو كمية تحققت منها الإدارة.</p></div><Link href="/merchant/products" className="inline-flex min-h-10 items-center rounded-xl border border-[var(--line)] px-4 text-xs font-bold">منتجات متجري</Link></header>
    {messages[params.result ?? ""] ? <p role="status" className="rounded-xl bg-[#eef5df] p-3 text-sm">{messages[params.result ?? ""]}</p> : null}
    {error ? <p role="alert" className="rounded-xl bg-orange-50 p-3 text-sm">تعذر تحميل الكتالوج. قد يحتاج نظام الموردين المحليين إلى تفعيل الإدارة أولًا.</p> : data?.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{data.map((product) => {
      const provider = Array.isArray(product.provider) ? product.provider[0] : product.provider;
      const variants = Array.isArray(product.variants) ? product.variants as Array<{ key?: string; is_available?: boolean; supplier_cost_egp?: number }> : [];
      const stockUnknown = product.manual_stock_quantity === null;
      const priceVariants = variants.filter((variant) => variant.is_available).map((variant) => ({
        key: variant.key ?? "خيار",
        supplierCost: typeof variant.supplier_cost_egp === "number" ? variant.supplier_cost_egp : Number(product.supplier_cost_egp),
      }));
      return <article key={product.id} className="grid content-start gap-3 rounded-2xl border border-[var(--line)] bg-white p-4">
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="break-words font-black">{localized(product.name)}</h2><p className="mt-1 text-xs text-[var(--muted)]">{provider?.display_name ?? product.provider_id}</p></div><span className="shrink-0 rounded-full bg-[#eef5df] px-2.5 py-1 text-[10px] font-bold text-[#64852e]">متاح</span></div>
        <p className="line-clamp-3 min-h-12 text-xs leading-6 text-[var(--muted)]">{localized(product.description)}</p>
        <div className="grid grid-cols-2 gap-2 text-xs"><p className="rounded-lg bg-[var(--surface)] p-2">تكلفة معتمدة: <strong>{Number(product.supplier_cost_egp).toLocaleString("ar-EG")} ج.م</strong></p><p className="rounded-lg bg-[var(--surface)] p-2">مخزون المورد: <strong>{stockUnknown ? "الكمية غير معلنة" : Number(product.manual_stock_quantity).toLocaleString("ar-EG")}</strong></p></div>
        {variants.length ? <p className="text-xs text-[var(--muted)]">الخيارات: {variants.filter((variant) => variant.is_available).map((variant) => variant.key ?? "خيار").slice(0, 8).join("، ")}</p> : null}
        {added.has(product.id) ? <p className="rounded-lg bg-[var(--surface)] p-3 text-center text-xs font-bold text-[var(--muted)]">أُضيف إلى متجرك</p> : <form action={addLocalSupplierProductToStore} className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-3">
          <input type="hidden" name="product_id" value={product.id}/>
          <LocalSupplierPriceFields supplierCost={Number(product.supplier_cost_egp)} variants={priceVariants}/>
          <label className="col-span-2 grid gap-1 text-[10px] font-bold">تصنيف المنتج في متجرك<select name="category_id" required defaultValue="" className="min-h-10 rounded-lg border border-[var(--line)] px-2 text-xs"><option value="" disabled>اختر تصنيفًا معتمدًا</option>{categories.map((category) => <option key={category.id} value={category.id}>{localized(category.name)}</option>)}</select></label>
          <p className="col-span-2 text-[10px] leading-5 text-[var(--muted)]">يتحدث سعر العميل والربح تلقائيًا عند تعديل التكلفة أو الهامش. لكل خيار تكلفة وسعر بيع محسوبان، ولا تظهر تكلفة المورد أو هامش الربح في متجرك.</p>
          <button className="col-span-2 min-h-10 rounded-lg bg-[var(--brand-orange)] px-3 text-xs font-bold text-white">إضافة إلى متجر {vendor.business_name}</button>
        </form>}
      </article>;
    })}</div> : <p className="rounded-2xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">لا توجد منتجات محلية منشورة حاليًا.</p>}
  </section>;
}
