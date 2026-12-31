"use server";

import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { revalidatePath } from "next/cache";
import { requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { CjApiError, cjAdapter } from "@/lib/integrations/suppliers/cj";
import { ensureCjAccessToken } from "@/lib/integrations/suppliers/cj/auth";
import { persistCjCredentials, readCjCredentials } from "@/lib/integrations/suppliers/cj/vault";
import { normalizeCjProductDetail, type CjProductImportDetail } from "@/lib/integrations/suppliers/cj/normalize";
import { signCjShippingQuote } from "@/lib/integrations/suppliers/cj/shipping-quote-proof";

function errorCode(error: unknown) {
  if (error instanceof CjApiError) return `CJ_${error.kind.toUpperCase()}_${error.code ?? "UNKNOWN"}`;
  if (error instanceof Error && /^CJ_[A-Z0-9_]+$/.test(error.message)) return error.message;
  return "CJ_REQUEST_FAILED";
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message === "CJ_CREDENTIAL_DECRYPT_FAILED") return "تعذر فك تشفير مفتاح CJ المحفوظ سابقًا؛ احذف بيانات الربط القديمة ثم احفظ API Key مرة أخرى.";
  if (error instanceof Error && error.message === "CJ_CREDENTIAL_READ_FAILED") return "تعذر قراءة بيانات CJ المشفرة من Supabase؛ تحقق من Service Role واتصال الخادم.";
  if (error instanceof Error && error.message === "CJ_SERVICE_ROLE_UNAVAILABLE") return "مفتاح خدمة Supabase غير متاح للخادم. تعذر التحقق من CJ.";
  if (error instanceof Error && error.message === "CJ_CONNECTION_NOT_VERIFIED") return "اختبر اتصال CJ من لوحة المنصات قبل البحث أو طلب التسعير.";
  if (error instanceof CjApiError) {
    if (error.kind === "credentials") return "بيانات CJ غير صالحة أو انتهت صلاحية الرمز. تحقق من API Key ثم أعد حفظه.";
    if (error.kind === "permission") return "رفض CJ الطلب لهذه الصلاحية. راجع حالة API في حساب CJ.";
    if (error.kind === "rate_limit") return "تجاوز الطلب حد الاستخدام لدى CJ. انتظر قليلًا ثم أعد المحاولة.";
    if (error.kind === "network") return "تعذر الوصول إلى خادم CJ. تحقق من اتصال الخادم ثم أعد المحاولة.";
    return "أعاد CJ خطأ أثناء الطلب. لم تُعرض تفاصيله أو بيانات الربط في المتصفح.";
  }
  return "تعذر تنفيذ الطلب. تحقق من مفتاح التشفير واتصال الخادم وإعداد Migration 0109.";
}

async function readBoundedImage(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("CJ_IMAGE_BODY_MISSING");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("CJ_IMAGE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), total);
}

async function getSession(requireVerified = true) {
  if (requireVerified) {
    const admin = createAdminClient();
    if (!admin) throw new Error("CJ_SERVICE_ROLE_UNAVAILABLE");
    const { data, error } = await admin.from("global_dropship_providers").select("integration_status").eq("id", "cj").maybeSingle();
    if (error || data?.integration_status !== "connected") throw new Error("CJ_CONNECTION_NOT_VERIFIED");
  }
  const stored = await readCjCredentials();
  if (!stored) throw new Error("CJ_CREDENTIALS_MISSING");
  return ensureCjAccessToken(stored);
}

export async function testCjProviderConnection() {
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const startedAt = Date.now();
  try {
    const auth = await getSession(false);
    const result = await cjAdapter.search(auth.credentials, "", 1);
    if (auth.changed || result.tokenChanged) await persistCjCredentials(result.credentials);
    const { error } = await db.rpc("set_global_provider_connection_status", { p_provider_id: "cj", p_status: "connected", p_error_code: null });
    if (error) return { ok: false, message: "نجح طلب CJ لكن تعذر حفظ حالة الاتصال. تحقق من Migration 0109 وصلاحيات النظام." };
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/integrations");
    const elapsedMs = Date.now() - startedAt;
    return { ok: true, message: `Authentication: Success · API Request: Success · HTTP: 200 · Provider Code: 200 · Response Time: ${elapsedMs}ms` };
  } catch (error) {
    await db.rpc("set_global_provider_connection_status", { p_provider_id: "cj", p_status: "error", p_error_code: errorCode(error) });
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/integrations");
    const elapsedMs = Date.now() - startedAt;
    const diagnostic = error instanceof CjApiError
      ? ` · HTTP ${error.httpStatus ?? "—"} · Provider Code ${error.code ?? "—"}${error.requestId ? ` · Request ID ${error.requestId}` : ""}`
      : "";
    return { ok: false, message: `${errorMessage(error)} · Response Time: ${elapsedMs}ms${diagnostic}` };
  }
}

export async function removeCjProviderCredentials() {
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const { error } = await db.rpc("remove_global_provider_credential", { p_provider_id: "cj" });
  if (error) return { ok: false, message: "تعذر حذف بيانات CJ. تحقق من Migration 0109 وصلاحية إدارة النظام." };
  revalidatePath("/admin/dropshipping");
  revalidatePath("/admin/integrations");
  return { ok: true, message: "حُذفت بيانات الربط المحلية المشفرة من Matjark." };
}

export type CjProductSearchResult = { id: string; name: string; sku: string; image: string | null; price: string | null; category: string | null; deliveryDays: string | null; salesCount: number | null; discountPercent: number | null; freeShipping: boolean | null };

export async function searchCjCatalog(keyword: string, page = 1): Promise<{ ok: boolean; message: string; products?: CjProductSearchResult[]; total?: number }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const query = String(keyword ?? "").trim().slice(0, 200);
  if (query.length < 2 || !Number.isInteger(page) || page < 1 || page > 1000) return { ok: false, message: "أدخل اسمًا أو SKU بطولين حرفين وحدد صفحة صحيحة." };
  try {
    const auth = await getSession();
    const result = await cjAdapter.search(auth.credentials, query, page);
    if (auth.changed || result.tokenChanged) await persistCjCredentials(result.credentials);
    const products = result.products.map((row) => ({
      id: String(row.id ?? "").slice(0, 200),
      name: String(row.name ?? "").slice(0, 200),
      sku: String(row.sku ?? "").slice(0, 200),
      image: String(row.image ?? "").slice(0, 1000) || null,
      price: row.price == null ? null : String(row.price).slice(0, 40),
      category: String(row.category ?? "").slice(0, 200) || null,
      deliveryDays: String(row.deliveryDays ?? "").slice(0, 40) || null,
      salesCount: row.salesCount,
      discountPercent: row.discountPercent,
      freeShipping: row.freeShipping,
    })).filter(row => row.id && row.name);
    return {
      ok: true,
      message: products.length
        ? `تم جلب ${products.length} منتجًا من واجهة CJ الفعلية.`
        : `لم تُرجع CJ بطاقات مطابقة لكلمة البحث. إجمالي المصدر: ${String(result.total ?? 0)}.`,
      products,
      total: result.total,
    };
  } catch (error) { return { ok: false, message: errorMessage(error) }; }
}

export async function loadCjProductImportDetail(pid: string): Promise<{ ok: boolean; message: string; product?: CjProductImportDetail }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const id = String(pid ?? "").trim().slice(0, 200);
  if (!id) return { ok: false, message: "معرّف منتج CJ غير صالح." };
  try {
    const auth = await getSession();
    const result = await cjAdapter.product(auth.credentials, id);
    if (auth.changed || result.tokenChanged) await persistCjCredentials(result.credentials);
    return { ok: true, message: "تم جلب تفاصيل المنتج ومتغيراته من CJ.", product: normalizeCjProductDetail(result.product, id) };
  } catch (error) { return { ok: false, message: errorMessage(error) }; }
}

export async function copyCjProductImages(imageUrls: string[]): Promise<{ ok: boolean; message: string; urls?: string[] }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const urls = [...new Set((Array.isArray(imageUrls) ? imageUrls : []).map(value => String(value).trim()).filter(Boolean))].slice(0, 12);
  if (!urls.length) return { ok: false, message: "لا توجد صور لنسخها." };
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة التخزين الخادمية غير مهيأة." };
  const copied = new Array<string>(urls.length);
  try {
    let nextIndex = 0;
    let failure: unknown = null;
    const worker = async () => {
      while (nextIndex < urls.length && failure === null) {
        const index = nextIndex++;
        try {
          const url = new URL(urls[index]);
          if (url.protocol !== "https:" || !(url.hostname === "cjdropshipping.com" || url.hostname.endsWith(".cjdropshipping.com")) || url.username || url.password) throw new Error("CJ_IMAGE_HOST_NOT_ALLOWED");
          const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
          if (!response.ok || Number(response.headers.get("content-length") ?? 0) > 8 * 1024 * 1024) throw new Error("CJ_IMAGE_RESPONSE_INVALID");
          const bytes = await readBoundedImage(response, 8 * 1024 * 1024);
          if (!bytes.length) throw new Error("CJ_IMAGE_TOO_LARGE");
          const detectedType = await fileTypeFromBuffer(bytes);
          if (!detectedType || !["image/jpeg", "image/png", "image/webp"].includes(detectedType.mime)) throw new Error("CJ_IMAGE_TYPE_INVALID");
          const extension = detectedType.ext === "jpeg" ? "jpg" : detectedType.ext;
          const path = `admin/global-imports/${randomUUID()}.${extension}`;
          const { error } = await admin.storage.from("product-media").upload(path, bytes, { contentType: detectedType.mime, upsert: false, cacheControl: "31536000" });
          if (error) throw new Error("CJ_IMAGE_STORAGE_FAILED");
          copied[index] = admin.storage.from("product-media").getPublicUrl(path).data.publicUrl;
        } catch (error) {
          failure = error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, urls.length) }, () => worker()));
    if (failure) throw failure;
    if (copied.some(value => !value)) throw new Error("CJ_IMAGE_COPY_INCOMPLETE");
    return { ok: true, message: `تم نسخ ${copied.length} صورة إلى مساحة صور المنتجات.`, urls: copied };
  } catch {
    const paths = copied.filter(Boolean).map(value => value.split("/storage/v1/object/public/product-media/")[1]).filter(Boolean);
    if (paths.length) await admin.storage.from("product-media").remove(paths).catch(() => undefined);
    return { ok: false, message: "تعذر نسخ صور CJ. تحقق من مصدر الصور ومساحة التخزين ثم حاول مرة أخرى." };
  }
}

export async function getCjShippingQuote(input: { originCountry: string; destinationCountry: string; variantId: string; warehouseId: string; quantity: number }) {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  try {
    const warehouseId = String(input.warehouseId ?? "").trim().slice(0, 40);
    if (!warehouseId) return { ok: false, message: "اختر مستودعًا تم التحقق من مخزونه أولًا.", methods: [] };
    const auth = await getSession();
    const inventory = await cjAdapter.inventory(auth.credentials, String(input.variantId ?? "").trim().slice(0, 200));
    if (auth.changed || inventory.tokenChanged) await persistCjCredentials(inventory.credentials);
    const selectedWarehouse = inventory.inventory.find(row => String(row.areaId ?? "") === warehouseId
      && String(row.countryCode ?? "").toUpperCase() === String(input.originCountry ?? "").toUpperCase()
      && Number(row.totalInventoryNum ?? 0) >= input.quantity);
    if (!selectedWarehouse) return { ok: false, message: "لم يعد هذا الخيار متاحًا في المستودع المحدد. حدّث مخزون CJ وأعد المحاولة.", methods: [] };
    const result = await cjAdapter.shipping(auth.credentials, { ...input, warehouseId });
    if (result.tokenChanged) await persistCjCredentials(result.credentials);
    return { ok: true, message: "تم طلب سعر الشحن من CJ.", methods: result.methods.slice(0, 30).map(method => {
      const name = String(method.logisticName ?? "").slice(0, 120);
      const costUsd = method.logisticPrice === undefined ? null : String(method.logisticPrice);
      const eta = String(method.logisticAging ?? "").slice(0, 40);
      return { name, costUsd, eta, ...(costUsd && name ? { proof: signCjShippingQuote({ originCountry: input.originCountry, destinationCountry: input.destinationCountry, variantId: input.variantId, warehouseId, warehouseName: String(selectedWarehouse.areaEn ?? warehouseId).slice(0, 100), stockQuantity: Number(selectedWarehouse.totalInventoryNum), method: name, costUsd }) } : {}) };
    }) };
  } catch (error) { return { ok: false, message: errorMessage(error), methods: [] }; }
}

export async function prepareCjVariantImportData(variantIds: string[]) {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  if (!Array.isArray(variantIds) || variantIds.length > 100
    || variantIds.some(value => typeof value !== "string" || !value.trim() || value.trim().length > 200)) {
    return { ok: false, message: "قائمة خيارات CJ غير صالحة.", variants: [] };
  }
  const ids = [...new Set(variantIds.map(value => value.trim()))];
  if (!ids.length) return { ok: false, message: "قائمة خيارات CJ غير صالحة.", variants: [] };

  try {
    const auth = await getSession();
    let credentialsToPersist = auth.changed ? auth.credentials : null;
    const rememberCredentials = (credentials: typeof auth.credentials) => {
      const nextExpiry = Date.parse(credentials.accessTokenExpiryDate ?? "") || 0;
      const savedExpiry = Date.parse(credentialsToPersist?.accessTokenExpiryDate ?? "") || 0;
      if (!credentialsToPersist || nextExpiry >= savedExpiry) credentialsToPersist = credentials;
    };
    const variants = new Array<{
      variantId: string;
      ok: boolean;
      message: string;
      warehouses: { id: string | null; countryCode: string; warehouse: string; quantity: number }[];
      selectedWarehouseId: string | null;
      shipping: {
        name: string;
        costUsd: string;
        eta: string;
        proof: ReturnType<typeof signCjShippingQuote>;
      } | null;
    }>(ids.length);
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < ids.length) {
        const index = nextIndex++;
        const variantId = ids[index];
        try {
          const inventory = await cjAdapter.inventory(auth.credentials, variantId);
          if (inventory.tokenChanged) rememberCredentials(inventory.credentials);
          const warehouses = inventory.inventory.slice(0, 30).map(row => ({
            id: row.areaId == null ? null : String(row.areaId).slice(0, 40),
            countryCode: String(row.countryCode ?? "").toUpperCase(),
            warehouse: String(row.areaEn ?? row.areaId ?? "").slice(0, 100),
            quantity: Math.max(0, Number(row.totalInventoryNum ?? 0) || 0),
          }));
          const eligibleWarehouses = warehouses.filter(warehouse => warehouse.id && /^[A-Z]{2}$/.test(warehouse.countryCode));
          const selectedWarehouse = eligibleWarehouses.find(warehouse => warehouse.quantity > 0) ?? eligibleWarehouses[0];
          let shipping: {
            name: string;
            costUsd: string;
            eta: string;
            proof: ReturnType<typeof signCjShippingQuote>;
          } | null = null;
          let message = "تم التحقق من المخزون والشحن.";

          if (selectedWarehouse?.id && selectedWarehouse.quantity > 0) {
            try {
              const quote = await cjAdapter.shipping(inventory.credentials, {
                originCountry: selectedWarehouse.countryCode,
                destinationCountry: "EG",
                variantId,
                warehouseId: selectedWarehouse.id,
                quantity: 1,
              });
              if (quote.tokenChanged) rememberCredentials(quote.credentials);
              const lowest = quote.methods
                .map(method => ({
                  name: String(method.logisticName ?? "").slice(0, 120),
                  costUsd: method.logisticPrice === undefined ? null : String(method.logisticPrice),
                  eta: String(method.logisticAging ?? "").slice(0, 40),
                }))
                .filter(method => method.costUsd !== null)
                .sort((left, right) => Number(left.costUsd) - Number(right.costUsd))[0];
              if (lowest?.costUsd && lowest.name) {
                shipping = {
                  ...lowest,
                  costUsd: lowest.costUsd,
                  proof: signCjShippingQuote({
                    originCountry: selectedWarehouse.countryCode,
                    destinationCountry: "EG",
                    variantId,
                    warehouseId: selectedWarehouse.id,
                    warehouseName: selectedWarehouse.warehouse,
                    stockQuantity: selectedWarehouse.quantity,
                    method: lowest.name,
                    costUsd: lowest.costUsd,
                  }),
                };
              }
            } catch (error) {
              message = errorMessage(error);
            }
          }

          variants[index] = {
            variantId,
            ok: true,
            message,
            warehouses,
            selectedWarehouseId: selectedWarehouse?.id ?? null,
            shipping,
          };
        } catch (error) {
          variants[index] = {
            variantId,
            ok: false,
            message: errorMessage(error),
            warehouses: [],
            selectedWarehouseId: null,
            shipping: null,
          };
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, () => worker()));
    if (credentialsToPersist) await persistCjCredentials(credentialsToPersist);
    return { ok: true, message: "تم التحقق من خيارات CJ.", variants };
  } catch (error) {
    return { ok: false, message: errorMessage(error), variants: [] };
  }
}

export async function refreshCjVariantInventory(variantId: string) {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  try {
    const auth = await getSession();
    const result = await cjAdapter.inventory(auth.credentials, String(variantId ?? "").trim().slice(0, 200));
    if (auth.changed || result.tokenChanged) await persistCjCredentials(result.credentials);
    return { ok: true, message: "تم تحديث المخزون من CJ.", warehouses: result.inventory.slice(0, 30).map(row => ({
      id: row.areaId == null ? null : String(row.areaId).slice(0, 40),
      countryCode: String(row.countryCode ?? "").toUpperCase(),
      warehouse: String(row.areaEn ?? row.areaId ?? "").slice(0, 100),
      quantity: Math.max(0, Number(row.totalInventoryNum ?? 0) || 0),
    })) };
  } catch (error) { return { ok: false, message: errorMessage(error), warehouses: [] }; }
}

