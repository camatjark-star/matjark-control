"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CheckCircle2, LoaderCircle, X } from "lucide-react";
import { createGlobalProduct } from "@/app/admin/dropshipping/actions";
import {
  copyCjProductImages,
  loadCjProductImportDetail,
  prepareCjVariantImportData,
} from "@/app/admin/dropshipping/cj-actions";
import { toArabicProductDescription, toArabicProductName } from "@/lib/dropshipping/import-format";

const STORAGE_KEY = "matjark:global-cj-import-job:v1";

export type CjImportJobInput = {
  productIds: string[];
  supplierId: string;
  categoryId: string;
  fxRate: string;
  profitPerPieceUsd: string;
};

type JobStatus = "running" | "completed";
type CjImportJob = CjImportJobInput & {
  id: string;
  status: JobStatus;
  currentIndex: number;
  imported: number;
  skippedExisting: number;
  failures: string[];
  failedProductIds: string[];
  currentProductName: string;
  stage: string;
  variantIndex: number;
  variantCount: number;
  startedAt: number;
};

type JobContextValue = {
  job: CjImportJob | null;
  storageWarning: boolean;
  startJob: (input: CjImportJobInput) => { ok: boolean; message: string };
  retryFailedJob: () => { ok: boolean; message: string };
  dismissJob: () => void;
};

const JobContext = createContext<JobContextValue | null>(null);

function isImportJob(value: unknown): value is CjImportJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Partial<CjImportJob>;
  return typeof job.id === "string"
    && (job.status === "running" || job.status === "completed")
    && Array.isArray(job.productIds)
    && job.productIds.length > 0
    && job.productIds.length <= 100
    && job.productIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 200)
    && typeof job.supplierId === "string"
    && /^[0-9a-f-]{36}$/i.test(job.supplierId)
    && typeof job.categoryId === "string"
    && /^[0-9a-f-]{36}$/i.test(job.categoryId)
    && typeof job.fxRate === "string"
    && Number(job.fxRate) > 0
    && typeof job.profitPerPieceUsd === "string"
    && Number(job.profitPerPieceUsd) >= 0
    && Number.isInteger(job.currentIndex)
    && Number(job.currentIndex) >= 0
    && Number(job.currentIndex) <= job.productIds.length
    && Number.isInteger(job.imported)
    && Array.isArray(job.failures)
    && job.failures.every(item => typeof item === "string")
    && (job.failedProductIds === undefined || (Array.isArray(job.failedProductIds)
      && job.failedProductIds.every(item => typeof item === "string")))
    && Number.isInteger(job.variantIndex)
    && Number.isInteger(job.variantCount)
    && Number.isFinite(job.startedAt);
}

export function useCjImportJob() {
  const value = useContext(JobContext);
  if (!value) throw new Error("useCjImportJob must be used within GlobalImportJobProvider");
  return value;
}

export function GlobalImportJobProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAdminPage = pathname?.startsWith("/admin") ?? false;
  const [job, setJob] = useState<CjImportJob | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const jobRef = useRef<CjImportJob | null>(null);
  const runningRef = useRef(false);
  const restoredRef = useRef(false);

  const commitJob = useCallback((next: CjImportJob) => {
    jobRef.current = next;
    setJob(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setStorageWarning(false);
    } catch (error) {
      setStorageWarning(true);
      console.error("matjark_cj_import_job_persist_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }, []);

  const processJob = useCallback(async (jobId: string) => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      while (true) {
        const current = jobRef.current;
        if (!current || current.id !== jobId || current.status !== "running") return;
        if (current.currentIndex >= current.productIds.length) {
          commitJob({ ...current, status: "completed", stage: "اكتمل الاستيراد", currentProductName: "" });
          return;
        }

        const productId = current.productIds[current.currentIndex];
        let productName = productId;
        try {
          commitJob({ ...current, stage: "تحميل بيانات المنتج من CJ", currentProductName: productId, variantIndex: 0, variantCount: 0 });
          const detailResult = await loadCjProductImportDetail(productId);
          if (!detailResult.product) throw new Error(detailResult.message || "تعذر جلب تفاصيل المنتج من CJ.");
          const detail = detailResult.product;
          productName = detail.name;
          commitJob({ ...jobRef.current!, stage: "نسخ صور المنتج", currentProductName: productName, variantIndex: 0, variantCount: detail.variants.length });

          const copied = await copyCjProductImages(detail.images);
          if (!copied.ok || !copied.urls?.length) throw new Error(copied.message || "تعذر نسخ صور المنتج إلى تخزين المتجر.");
          const baseCost = detail.price ?? detail.variants.find(variant => variant.price)?.price ?? "";
          if (!baseCost) throw new Error("سعر المورد غير متاح لهذا المنتج.");

          commitJob({
            ...jobRef.current!,
            stage: `جلب المخزون والشحن لـ ${detail.variants.length} خيارًا`,
            currentProductName: productName,
            variantIndex: 0,
            variantCount: detail.variants.length,
          });
          const preparation = await prepareCjVariantImportData(detail.variants.map(variant => variant.id));
          if (!preparation.ok) throw new Error(preparation.message || "تعذر التحقق من مخزون CJ وأسعاره.");
          const preparationById = new Map(preparation.variants.map(variant => [variant.variantId, variant]));
          const preparationWarnings = preparation.variants.filter(variant =>
            !variant.ok || (variant.warehouses.some(warehouse => warehouse.quantity > 0) && !variant.shipping));
          const variants: Record<string, unknown>[] = detail.variants.map(variant => {
            const prepared = preparationById.get(variant.id);
            const warehouses = prepared?.warehouses.filter(warehouse => warehouse.id && /^[A-Z]{2}$/.test(warehouse.countryCode)) ?? [];
            const warehouse = warehouses.find(item => item.id === prepared?.selectedWarehouseId)
              ?? warehouses.find(item => item.quantity > 0)
              ?? warehouses[0];
            const stock = warehouses.reduce((sum, item) => sum + item.quantity, 0);
            const shippingProof = prepared?.shipping?.proof ?? null;
            const shippingCost = prepared?.shipping?.costUsd ?? "0";
            const shippingMethod = prepared?.shipping?.name ?? "";
            return {
              sourceVariantId: variant.id,
              nameAr: toArabicProductName(variant.name),
              nameEn: variant.name,
              sku: variant.sku,
              supplierCost: variant.price ?? baseCost,
              stockQuantity: shippingProof !== null ? stock : 0,
              isAvailable: shippingProof !== null && stock > 0,
              sourceWarehouseId: warehouse?.id ?? "",
              sourceWarehouseName: warehouse?.warehouse ?? "",
              sourceWarehouseCountry: warehouse?.countryCode ?? "",
              shippingQuoteVerified: shippingProof !== null,
              shippingQuoteMethod: shippingMethod,
              shippingQuoteProof: shippingProof,
              ...(shippingProof ? { shippingCost } : {}),
            };
          });
          commitJob({
            ...jobRef.current!,
            stage: `اكتمل فحص ${detail.variants.length} خيارًا`,
            currentProductName: productName,
            variantIndex: detail.variants.length,
            variantCount: detail.variants.length,
          });
          if (!variants.length) throw new Error("لم يُرجع CJ خيارات لهذا المنتج.");

          const data = new FormData();
          data.set("supplier_id", current.supplierId);
          data.set("category_id", current.categoryId);
          data.set("external_product_id", detail.id);
          data.set("name_ar", toArabicProductName(detail.name));
          data.set("name_en", detail.name);
          data.set("description_ar", toArabicProductDescription(detail.description));
          data.set("description_en", detail.description);
          data.set("supplier_currency", "USD");
          data.set("supplier_cost", baseCost);
          data.set("international_shipping_cost", "0");
          data.set("fx_rate", current.fxRate);
          data.set("profit_per_piece_usd", current.profitPerPieceUsd);
          data.set("known_fees", "0");
          data.set("margin_percent", "0");
          data.set("stock_quantity", String(variants.reduce((sum, variant) => sum + Number(variant.stockQuantity ?? 0), 0)));
          data.set("variants_json", JSON.stringify(variants));
          data.set("eta_days_min", "7");
          data.set("eta_days_max", "30");
          data.set("images", copied.urls.join("\n"));
          data.set("original_payload_json", JSON.stringify({ provider: "cj", import_method: "cj_api", product: { pid: detail.id } }));
          commitJob({ ...jobRef.current!, stage: "حفظ المنتج للمراجعة", currentProductName: productName });
          const result = await createGlobalProduct(data);
          const latest = jobRef.current;
          if (!latest || latest.id !== jobId) return;
          const alreadyImported = !result.ok && result.message.includes("مستورد مسبقًا");
          const nextIndex = latest.currentIndex + 1;
          const failures = result.ok || alreadyImported
            ? [...latest.failures, ...(result.ok && preparationWarnings.length
              ? [`${productName}: تعذر التحقق من المخزون أو الشحن لـ ${preparationWarnings.length} خيارًا (${preparationWarnings.slice(0, 3).map(variant => `${variant.variantId}: ${variant.message}`).join("؛ ")})`]
              : [])]
            : [...latest.failures, `${productName}: ${result.message}`];
          const failedProductIds = result.ok || alreadyImported
            ? (latest.failedProductIds ?? []).filter(id => id !== productId)
            : [...new Set([...(latest.failedProductIds ?? []), productId])];
          commitJob({
            ...latest,
            currentIndex: nextIndex,
            imported: latest.imported + (result.ok ? 1 : 0),
            skippedExisting: latest.skippedExisting + (alreadyImported ? 1 : 0),
            failures,
            failedProductIds,
            stage: alreadyImported ? "تجاوز منتج مستورد مسبقًا" : result.ok ? "تم حفظ المنتج" : "تعذر حفظ المنتج",
            variantIndex: detail.variants.length,
            variantCount: detail.variants.length,
          });
        } catch (error) {
          const latest = jobRef.current;
          if (!latest || latest.id !== jobId) return;
          commitJob({
            ...latest,
            currentIndex: latest.currentIndex + 1,
            failures: [...latest.failures, `${productName}: ${error instanceof Error ? error.message : "تعذر استيراد المنتج."}`],
            failedProductIds: [...new Set([...(latest.failedProductIds ?? []), productId])],
            stage: "تعذر استيراد هذا المنتج؛ الانتقال إلى التالي",
          });
        }
      }
    } finally {
      runningRef.current = false;
    }
  }, [commitJob]);

  useEffect(() => {
    if (!isAdminPage || restoredRef.current) return;
    restoredRef.current = true;
    let savedValue: string | null;
    try {
      savedValue = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      window.setTimeout(() => setStorageWarning(true), 0);
      console.error("matjark_cj_import_job_restore_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
      return;
    }
    if (!savedValue) return;
    try {
      const saved: unknown = JSON.parse(savedValue);
      if (!isImportJob(saved)) {
        window.localStorage.removeItem(STORAGE_KEY);
        return;
      }
      jobRef.current = saved;
      if (saved.failedProductIds === undefined) {
        saved.failedProductIds = [];
      }
      const restoreTimer = window.setTimeout(() => {
        if (jobRef.current?.id !== saved.id) return;
        setJob(saved);
        if (saved.status === "running") void processJob(saved.id);
      }, 0);
      return () => window.clearTimeout(restoreTimer);
    } catch (error) {
      window.setTimeout(() => setStorageWarning(true), 0);
      console.error("matjark_cj_import_job_restore_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }, [isAdminPage, processJob]);

  const startJob = useCallback((input: CjImportJobInput) => {
    if (jobRef.current?.status === "running") return { ok: false, message: "يوجد استيراد جارٍ بالفعل؛ تابع تقدمه من مؤشر الاستيراد الثابت." };
    const productIds = [...new Set(input.productIds)].filter(id => id.length > 0 && id.length <= 200);
    if (!productIds.length || productIds.length > 100 || !/^[0-9a-f-]{36}$/i.test(input.supplierId)
      || !/^[0-9a-f-]{36}$/i.test(input.categoryId) || !Number.isFinite(Number(input.fxRate))
      || Number(input.fxRate) <= 0 || !Number.isFinite(Number(input.profitPerPieceUsd))
      || Number(input.profitPerPieceUsd) < 0) {
      return { ok: false, message: "بيانات الاستيراد غير مكتملة أو غير صالحة." };
    }
    const next: CjImportJob = {
      ...input,
      productIds,
      id: crypto.randomUUID(),
      status: "running",
      currentIndex: 0,
      imported: 0,
      skippedExisting: 0,
      failures: [],
      failedProductIds: [],
      currentProductName: "",
      stage: "بدء الاستيراد",
      variantIndex: 0,
      variantCount: 0,
      startedAt: Date.now(),
    };
    commitJob(next);
    void processJob(next.id);
    return { ok: true, message: `بدأ استيراد ${productIds.length} منتجًا. سيستمر العمل أثناء التنقل داخل لوحة الإدارة.` };
  }, [commitJob, processJob]);

  const dismissJob = useCallback(() => {
    if (jobRef.current?.status === "running") return;
    jobRef.current = null;
    setJob(null);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      setStorageWarning(true);
      console.error("matjark_cj_import_job_clear_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
    }
  }, []);

  const retryFailedJob = useCallback(() => {
    const current = jobRef.current;
    const retryIds = [...new Set(current?.failedProductIds ?? [])];
    if (!current || current.status !== "completed" || !retryIds.length) {
      return { ok: false, message: "لا توجد منتجات فاشلة قابلة لإعادة الاستيراد." };
    }
    if (runningRef.current) {
      return { ok: false, message: "يوجد استيراد جارٍ بالفعل." };
    }
    const next: CjImportJob = {
      ...current,
      id: crypto.randomUUID(),
      status: "running",
      productIds: retryIds,
      currentIndex: 0,
      imported: 0,
      skippedExisting: 0,
      failures: [],
      failedProductIds: [],
      currentProductName: "",
      stage: "إعادة الاستيراد للمنتجات الفاشلة",
      variantIndex: 0,
      variantCount: 0,
      startedAt: Date.now(),
    };
    commitJob(next);
    void processJob(next.id);
    return { ok: true, message: `أعيدت محاولة استيراد ${retryIds.length} منتجًا فاشلًا.` };
  }, [commitJob, processJob]);

  const completedProducts = job?.currentIndex ?? 0;
  const productFraction = job?.variantCount ? Math.min(1, job.variantIndex / job.variantCount) : 0;
  const progress = job
    ? job.status === "completed"
      ? 100
      : Math.min(99, Math.floor(((completedProducts + productFraction) / job.productIds.length) * 100))
    : 0;

  return <JobContext.Provider value={{ job, storageWarning, startJob, retryFailedJob, dismissJob }}>
    {children}
    {job && isAdminPage ? <aside role="status" aria-live="polite" className="fixed inset-x-3 bottom-24 z-[90] rounded-2xl border border-[var(--line)] bg-white p-4 shadow-[0_20px_60px_rgba(28,32,36,.22)] sm:left-auto sm:right-5 sm:w-[min(26rem,calc(100vw-2.5rem))] lg:bottom-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 text-[var(--brand-orange)]">{job.status === "running" ? <LoaderCircle size={19} className="animate-spin"/> : <CheckCircle2 size={19}/>}</span>
          <div className="min-w-0">
            <p className="font-black">{job.status === "running" ? "استيراد CJ يعمل في الخلفية" : "اكتملت محاولة استيراد CJ"}</p>
            <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{job.status === "running" ? job.stage : `تم حفظ ${job.imported} · موجود مسبقًا ${job.skippedExisting} · تعذر ${job.failures.length}`}</p>
          </div>
        </div>
        {job.status === "completed" ? <button type="button" onClick={dismissJob} aria-label="إغلاق ملخص الاستيراد" className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface)]"><X size={17}/></button> : null}
      </div>
      {job.status === "running" ? <>
        <div className="mt-3 flex items-center justify-between gap-2 text-[11px] font-bold"><span className="truncate">{job.currentProductName || "تحضير المنتجات"}</span><span dir="ltr">{progress}% · {job.currentIndex}/{job.productIds.length}</span></div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-orange-100" role="progressbar" aria-label="تقدم استيراد CJ" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="h-full rounded-full bg-[var(--brand-orange)] transition-[width] duration-300" style={{ width: `${progress}%` }}/></div>
        <p className="mt-2 text-[11px] text-[var(--muted)]">يمكنك التنقل داخل لوحة الإدارة؛ سيبقى الاستيراد مستمرًا.</p>
      </> : job.failures.length ? <div className="mt-3 max-h-24 overflow-auto rounded-lg bg-orange-50 p-2 text-[11px] leading-5 text-orange-900">{job.failures.slice(0, 5).map((failure, index) => <p key={`${index}-${failure}`}>{failure}</p>)}</div> : null}
      {storageWarning ? <p className="mt-2 text-[11px] text-orange-800">تعذر حفظ حالة المهمة محليًا؛ قد لا تُستأنف بعد تحديث الصفحة.</p> : null}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs font-bold">
        <Link href="/admin/dropshipping/products" className="text-[var(--brand-orange)] hover:underline">عرض المنتجات المستوردة</Link>
        <Link href="/admin/dropshipping/products/new" className="text-[var(--muted)] hover:underline">العودة إلى صفحة الاستيراد</Link>
        {job.status === "completed" && (job.failedProductIds?.length ?? 0) > 0 ? <button type="button" onClick={() => retryFailedJob()} className="rounded-lg bg-[var(--brand-orange)] px-3 py-2 text-white">إعادة استيراد الفاشلين فقط</button> : null}
      </div>
    </aside> : null}
  </JobContext.Provider>;
}
