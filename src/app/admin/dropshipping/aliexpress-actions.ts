"use server";

import "server-only";
import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { requireAdminPermission } from "@/lib/auth";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAliExpressFreightOptions, getAliExpressProduct, searchAliExpressProducts } from "@/lib/integrations/aliexpress/products";
import { normalizeAliExpressProduct, normalizeAliExpressProducts, normalizeAliExpressShippingOptions, type AliExpressProduct } from "@/lib/integrations/aliexpress/normalize";
import { refreshStoredAliExpressAccount } from "@/lib/integrations/aliexpress/token-manager";
import { readAliExpressStoredCredentials } from "@/lib/integrations/aliexpress/vault";
import { safeAliExpressErrorCode } from "@/lib/integrations/aliexpress/errors";
import { isAliExpressProductSort, type AliExpressProductSort } from "@/lib/integrations/aliexpress/schemas";
import type { AliExpressCredentials } from "@/lib/integrations/aliexpress/types";
import { ProductTranslationError, translateProductContent, type TranslationOutput } from "@/lib/integrations/translation/deepl";

function decode(value: unknown) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value !== "string") throw new Error("ALIEXPRESS_CREDENTIAL_CIPHERTEXT_INVALID");
  return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64");
}

async function getAliExpressSession(): Promise<{ token: string; credentials: AliExpressCredentials }> {
  await readAliExpressStoredCredentials();
  const admin = createAdminClient();
  if (!admin) throw new Error("ALIEXPRESS_SERVICE_UNAVAILABLE");
  const { data: account, error } = await admin.from("global_supplier_accounts")
    .select("id,ciphertext,expires_at")
    .eq("provider_id", "aliexpress").is("deleted_at", null)
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !account?.ciphertext) throw new Error("ALIEXPRESS_OAUTH_REQUIRED");
  let credentials = JSON.parse(decryptProviderSecret(decode(account.ciphertext)) || "{}") as AliExpressCredentials;
  if (!credentials.accessToken?.trim()) throw new Error("ALIEXPRESS_ACCESS_TOKEN_MISSING");
  const expiresAt = Date.parse(account.expires_at ?? credentials.accessTokenExpiresAt ?? "");
  if (Number.isFinite(expiresAt) && expiresAt < Date.now() + 60_000) {
    if (!credentials.refreshToken?.trim()) throw new Error("ALIEXPRESS_REFRESH_TOKEN_MISSING");
    credentials = await refreshStoredAliExpressAccount(account.id);
  }
  return { token: credentials.accessToken, credentials };
}

function safeErrorMessage(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "ALIEXPRESS_OAUTH_REQUIRED" || code === "ALIEXPRESS_ACCESS_TOKEN_MISSING") return "أكمل تفويض AliExpress من مركز التكاملات أولًا.";
  if (code === "ALIEXPRESS_REFRESH_TOKEN_MISSING") return "انتهت صلاحية AliExpress. أعد تفويض الحساب ثم حاول مجددًا.";
  if (code.startsWith("ALIEXPRESS_CREDENTIAL") || code === "ALIEXPRESS_SERVICE_UNAVAILABLE") return "تعذر قراءة بيانات AliExpress المشفرة. تحقق من إعدادات الخادم.";
  if (code === "ALIEXPRESS_API_NETWORK_ERROR") return "تعذر الاتصال بخادم AliExpress. تحقق من اتصال الخادم ثم أعد المحاولة.";
  if (code === "ALIEXPRESS_API_RESPONSE_INVALID") return "أعاد AliExpress استجابة غير قابلة للقراءة.";
  if (code === "ALIEXPRESS_API_BASE_URL_INVALID") return "عنوان واجهة AliExpress غير صالح في إعدادات الخادم.";
  if (/^ALIEXPRESS_API_HTTP_[1-5]\d\d$/.test(code)) return `رفض خادم AliExpress الطلب (HTTP ${code.slice(-3)}).`;
  if (code.startsWith("ALIEXPRESS_API_PROVIDER_ERROR_")) return `رفض AliExpress طلب البحث (رمز المزود: ${code.slice("ALIEXPRESS_API_PROVIDER_ERROR_".length)}).`;
  return "تعذر الوصول إلى واجهة AliExpress. تحقق من صلاحيات التطبيق وطرق API المعتمدة ثم أعد المحاولة.";
}

export async function searchAliExpressCatalog(
  keyword: string,
  page = 1,
  sortBy: AliExpressProductSort = "orders,desc",
): Promise<{ ok: boolean; message: string; products?: AliExpressProduct[]; total?: number }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const query = String(keyword ?? "").trim().slice(0, 200);
  if (query.length < 2 || !Number.isInteger(page) || page < 1 || page > 1000 || !isAliExpressProductSort(sortBy)) {
    return { ok: false, message: "أدخل عبارة بحث صالحة ورقم صفحة وترتيب نتائج صالحًا." };
  }
  const diagnosticId = randomUUID();
  let stage: "session" | "provider_request" | "normalization" = "session";
  try {
    const { token } = await getAliExpressSession();
    stage = "provider_request";
    const response = await searchAliExpressProducts(token, query, page, 20, sortBy, diagnosticId);
    stage = "normalization";
    const products = normalizeAliExpressProducts(response);
    return {
      ok: true,
      message: products.length ? `جلبت واجهة AliExpress ${products.length} نتيجة.` : "لم تُرجع واجهة AliExpress منتجات مطابقة.",
      products,
      total: products.length,
    };
  } catch (error) {
    const errorCode = safeAliExpressErrorCode(error);
    console.error("matjark_aliexpress_product_search_failed", JSON.stringify({ diagnosticId, stage, errorCode }));
    return { ok: false, message: `${safeErrorMessage(error)} (رمز: ${errorCode}، مرجع: ${diagnosticId})` };
  }
}

export async function loadAliExpressProductDetail(productId: string): Promise<{ ok: boolean; message: string; product?: AliExpressProduct }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const id = String(productId ?? "").trim().slice(0, 200);
  if (!id) return { ok: false, message: "معرّف منتج AliExpress غير صالح." };
  try {
    const { token } = await getAliExpressSession();
    const response = await getAliExpressProduct(token, id);
    const product = normalizeAliExpressProduct(response, id);
    if (!product) return { ok: false, message: "لم تُرجع واجهة التفاصيل المنتج المطلوب أو حقوله الأساسية." };
    if (product.variants.length) {
      const variants = [];
      for (let index = 0; index < product.variants.length; index += 4) {
        const batch = await Promise.all(product.variants.slice(index, index + 4).map(async variant => {
          if (variant.stock === 0) return { ...variant, shippingOptions: [] };
          const freight = await getAliExpressFreightOptions(token, id, variant.id);
          const shippingOptions = normalizeAliExpressShippingOptions(freight);
          const quotedStocks = shippingOptions.flatMap(option => option.availableStock === null ? [] : [option.availableStock]);
          return {
            ...variant,
            stock: variant.stock ?? (quotedStocks.length ? Math.max(...quotedStocks) : null),
            shippingOptions,
          };
        }));
        variants.push(...batch);
      }
      return { ok: true, message: "جلبت السعر والمخزون وخيارات الشحن المتاحة من AliExpress.", product: { ...product, variants } };
    }
    const freight = await getAliExpressFreightOptions(token, id);
    const shippingOptions = normalizeAliExpressShippingOptions(freight);
    const quotedStocks = shippingOptions.flatMap(option => option.availableStock === null ? [] : [option.availableStock]);
    return {
      ok: true,
      message: "جلبت السعر والمخزون وخيارات الشحن المتاحة من AliExpress.",
      product: { ...product, stock: product.stock ?? (quotedStocks.length ? Math.max(...quotedStocks) : null), shippingOptions },
    };
  } catch (error) {
    return { ok: false, message: safeErrorMessage(error) };
  }
}

export async function translateAliExpressProductContent(product: AliExpressProduct): Promise<{
  ok: boolean;
  message: string;
  translation?: TranslationOutput;
  errorCode?: string;
}> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  if (!product || typeof product !== "object" || typeof product.name !== "string" || !product.name.trim()
    || typeof product.description !== "string" || !Array.isArray(product.variants) || !Array.isArray(product.specifications)) {
    return { ok: false, message: "بيانات المنتج الأصلية غير مكتملة للترجمة.", errorCode: "TRANSLATION_INPUT_INVALID" };
  }
  try {
    const translation = await translateProductContent({
      title: product.name.slice(0, 500),
      description: product.description.slice(0, 12000),
      variants: product.variants.slice(0, 100).map(variant => ({ id: String(variant.id).slice(0, 200), name: String(variant.name).slice(0, 300) })),
      specifications: product.specifications.slice(0, 100).map(specification => ({ name: String(specification.name).slice(0, 300), value: String(specification.value).slice(0, 2000) })),
    });
    return { ok: true, message: "اكتملت ترجمة العنوان والوصف والخيارات والمواصفات المتاحة.", translation };
  } catch (error) {
    const errorCode = error instanceof ProductTranslationError ? error.code : "TRANSLATION_REQUEST_FAILED";
    const message = errorCode === "TRANSLATION_PROVIDER_NOT_CONFIGURED"
      ? "لم تُضف مفتاح DeepL بعد. أكمل بيانات العربية يدويًا أو اضبط DEEPL_AUTH_KEY على الخادم؛ ستبقى بيانات المورد محفوظة."
      : errorCode === "TRANSLATION_RATE_LIMITED"
        ? "تجاوزت خدمة الترجمة حد الطلبات الحالي؛ أعد المحاولة بعد قليل."
        : "تعذرت الترجمة الآلية لهذه البيانات. يمكنك حفظها للمراجعة وإعادة المحاولة لاحقًا.";
    return { ok: false, message, errorCode };
  }
}

async function readBoundedImage(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("ALIEXPRESS_IMAGE_BODY_MISSING");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("ALIEXPRESS_IMAGE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), total);
}

export async function copyAliExpressProductImages(imageUrls: string[]): Promise<{ ok: boolean; message: string; urls?: string[] }> {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const urls = [...new Set((Array.isArray(imageUrls) ? imageUrls : []).map(value => String(value).trim()).filter(Boolean))].slice(0, 12);
  if (!urls.length) return { ok: false, message: "لا توجد صور متاحة لنسخها." };
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة تخزين الصور غير متاحة." };
  const copied: string[] = [];
  let failed = 0;
  for (const raw of urls) {
    try {
      const url = new URL(raw);
      const hostAllowed = url.hostname.endsWith(".alicdn.com") || url.hostname === "alicdn.com"
        || url.hostname.endsWith(".aliexpress-media.com") || url.hostname === "aliexpress-media.com";
      if (url.protocol !== "https:" || !hostAllowed || url.username || url.password) throw new Error("ALIEXPRESS_IMAGE_HOST_NOT_ALLOWED");
      const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok || Number(response.headers.get("content-length") ?? 0) > 8 * 1024 * 1024) throw new Error("ALIEXPRESS_IMAGE_RESPONSE_INVALID");
      const bytes = await readBoundedImage(response, 8 * 1024 * 1024);
      const detectedType = await fileTypeFromBuffer(bytes);
      if (!detectedType || !["image/jpeg", "image/png", "image/webp"].includes(detectedType.mime)) throw new Error("ALIEXPRESS_IMAGE_TYPE_INVALID");
      const extension = detectedType.ext === "jpeg" ? "jpg" : detectedType.ext;
      const path = `admin/global-imports/${randomUUID()}.${extension}`;
      const { error } = await admin.storage.from("product-media").upload(path, bytes, { contentType: detectedType.mime, upsert: false, cacheControl: "31536000" });
      if (error) throw new Error("ALIEXPRESS_IMAGE_STORAGE_FAILED");
      copied.push(admin.storage.from("product-media").getPublicUrl(path).data.publicUrl);
    } catch (error) {
      failed += 1;
      const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : "ALIEXPRESS_IMAGE_COPY_FAILED";
      console.error("matjark_aliexpress_image_copy", JSON.stringify({ operation: "copy_single_image", code }));
    }
  }
  if (!copied.length) return { ok: false, message: "تعذر نسخ أي صورة من المورد. تحقق من صلاحية الصور ومساحة التخزين." };
  if (failed) {
    return { ok: true, message: `تم نسخ ${copied.length} صورة وتخطي ${failed} صورة غير متاحة؛ يمكنك الاستيراد بالصور الناجحة.`, urls: copied };
  }
  return { ok: true, message: `تم نسخ ${copied.length} صورة إلى صور المنتجات.`, urls: copied };
}
