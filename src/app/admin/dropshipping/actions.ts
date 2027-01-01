"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminPermission } from "@/lib/auth";
import { calculateGlobalSellingPrice, type GlobalPriceRule } from "@/lib/dropshipping/pricing";
import { encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { verifyCjShippingQuote } from "@/lib/integrations/suppliers/cj/shipping-quote-proof";
import { ensureCjAccessToken } from "@/lib/integrations/suppliers/cj/auth";
import { getCjProduct } from "@/lib/integrations/suppliers/cj/products";
import { persistCjCredentials, readCjCredentials } from "@/lib/integrations/suppliers/cj/vault";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { searchAliExpressProducts } from "@/lib/integrations/aliexpress/products";
import type { AliExpressProduct } from "@/lib/integrations/aliexpress/normalize";
import { loadAliExpressProductDetail } from "@/app/admin/dropshipping/aliexpress-actions";
import { createAdminClient } from "@/lib/supabase/admin";
import { CjApiError } from "@/lib/integrations/suppliers/cj/client";
import { createCjSupplierOrder } from "@/lib/integrations/suppliers/cj/orders";
import { buildCjSupplierOrderPayload } from "@/lib/integrations/suppliers/cj/orders-core";
import { ProductTranslationError, translateProductContent } from "@/lib/integrations/translation/deepl";

function text(form: FormData, key: string, max = 500) {
  return String(form.get(key) ?? "").trim().slice(0, max);
}

function decimal(value: string, field: string, fallback?: string) {
  const raw = value || fallback || "";
  if (!/^(?:\d+(?:\.\d{1,8})?|\.\d{1,8})$/.test(raw)) throw new Error(`INVALID_${field}`);
  return raw.startsWith(".") ? `0${raw}` : raw;
}

async function cleanupUnusedAliExpressImportImages(imageUrls: string[]) {
  const admin = createAdminClient();
  if (!admin) return;
  const paths = [...new Set(imageUrls.flatMap(value => {
    try {
      const url = new URL(value);
      const prefix = "/storage/v1/object/public/product-media/";
      if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co") || !url.pathname.startsWith(prefix)) return [];
      const path = decodeURIComponent(url.pathname.slice(prefix.length));
      return /^admin\/global-imports\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(path) ? [path] : [];
    } catch {
      return [];
    }
  }))];
  if (!paths.length) return;
  const { error } = await admin.storage.from("product-media").remove(paths);
  if (error) console.error("matjark_aliexpress_image_cleanup", JSON.stringify({ operation: "remove_unused_import_images", count: paths.length, code: error.name }));
}

export async function saveGlobalPriceRule(form: FormData) {
  const { db } = await requireAdminPermission("commissions.manage", "/admin/dropshipping");
  const scope = text(form, "scope", 20);
  const providerId = text(form, "provider_id", 20) || null;
  const targetId = text(form, "target_id", 40) || null;
  const method = text(form, "method", 24);
  const rawValue = text(form, "value", 40);
  const allowLoss = form.get("allow_loss") === "on";
  try {
    const value = decimal(rawValue, "PRICE_RULE_VALUE");
    if (!["global", "provider", "supplier", "category", "product", "variant"].includes(scope)
      || !["percentage", "fixed", "minimum_profit", "manual"].includes(method)
      || Number(value) > 1_000_000_000
      || (scope === "global" && (providerId || targetId))
      || (scope === "provider" && (!providerId || targetId))
      || (!(["global", "provider"].includes(scope)) && !/^[0-9a-f-]{36}$/i.test(targetId || ""))) {
      return { ok: false, message: "تحقق من نطاق قاعدة التسعير والهدف والقيمة." };
    }
    const { error } = await db.rpc("upsert_global_price_rule", {
      p_scope: scope, p_provider_id: providerId, p_target_id: targetId,
      p_method: method, p_value: value, p_allow_loss: allowLoss,
    });
    if (error) return { ok: false, message: "تعذر حفظ قاعدة السعر. تحقق من وجود الهدف والصلاحية." };
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/dropshipping/products/new");
    return { ok: true, message: "حُفظت قاعدة التسعير، وستُثبت نسختها في المنتجات الجديدة." };
  } catch { return { ok: false, message: "قيمة قاعدة التسعير غير صالحة." }; }
}

export async function saveGlobalShippingChargeRate(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping");
  const rawRate = text(form, "rate_percent", 12);
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(rawRate) || Number(rawRate) > 100) {
    return { ok: false, message: "أدخل نسبة من 0 إلى 100 بحد أقصى منزلتين عشريتين." };
  }
  const { error } = await db.rpc("set_global_shipping_charge_rate", {
    p_rate_percent: Number(rawRate),
  });
  if (error) {
    console.error("matjark_global_shipping_rate_update", JSON.stringify({ dbCode: error.code }));
    return { ok: false, message: "تعذر حفظ نسبة الشحن الدولي. تحقق من صلاحية إدارة الكتالوج وتطبيق Migration 0121." };
  }
  revalidatePath("/admin/dropshipping");
  return { ok: true, message: "تم حفظ النسبة؛ ستُطبق على الطلبات الدولية الجديدة فقط." };
}

export async function saveGlobalCodDepositPolicy(form: FormData) {
  const { db } = await requireAdminPermission("payments.manage", "/admin/dropshipping");
  const rawRate = text(form, "deposit_rate_percent", 12);
  const method = text(form, "deposit_method", 24);
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(rawRate) || Number(rawRate) > 100) {
    return { ok: false, message: "Enter a deposit rate from 0 to 100 percent." };
  }
  if (Number(rawRate) > 0 && !["instapay", "vodafone_cash"].includes(method)) {
    return { ok: false, message: "Enable a transfer method and select it for COD deposits." };
  }
  const { error } = await db.rpc("set_global_cod_deposit_policy", {
    p_rate_percent: Number(rawRate),
    p_payment_method: method || null,
  });
  if (error) {
    console.error("matjark_global_cod_deposit_policy_update", JSON.stringify({ dbCode: error.code }));
    return { ok: false, message: "Could not save the global COD deposit policy. Check the selected transfer method and Migration 0128." };
  }
  revalidatePath("/admin/dropshipping");
  return { ok: true, message: "Saved. New global cash orders will use this shipping deposit; existing orders keep their checkout snapshot." };
}

export async function saveGlobalMoqRule(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/moq");
  const ruleId = text(form, "rule_id", 40) || null;
  const scope = text(form, "scope", 20);
  const target = text(form, "target_id", 40) || null;
  const providerId = text(form, "provider_id", 40) || null;
  const minValueText = text(form, "minimum_order_value_egp", 32);
  const minQuantityText = text(form, "minimum_quantity", 12);
  if ((ruleId && !/^[0-9a-f-]{36}$/i.test(ruleId))
    || (target && !/^[0-9a-f-]{36}$/i.test(target))
    || (minValueText && !/^\d{1,12}(?:\.\d{1,2})?$/.test(minValueText))
    || (minQuantityText && !/^\d{1,8}$/.test(minQuantityText))) redirect("/admin/dropshipping/moq?error=rule");
  let scopedTarget: string | null = null;
  if (["supplier", "category", "product", "variant"].includes(scope)) scopedTarget = target;
  const { error } = await db.rpc("save_global_moq_rule", {
    p_rule_id: ruleId, p_name: text(form, "name", 120), p_scope: scope,
    p_provider_id: scope === "provider" ? providerId : null, p_target_id: scopedTarget,
    p_warehouse_id: null,
    p_minimum_order_value_egp: minValueText ? Number(minValueText) : null,
    p_minimum_quantity: minQuantityText ? Number(minQuantityText) : null,
    p_is_active: form.get("is_active") === "on",
  });
  if (error) {
    console.error("matjark_global_moq_rule_save", JSON.stringify({ dbCode: error.code }));
    redirect("/admin/dropshipping/moq?error=rule");
  }
  revalidatePath("/admin/dropshipping/moq");
  revalidatePath("/admin/dropshipping");
  redirect("/admin/dropshipping/moq?saved=1");
}

export async function saveGlobalProviderCredentials(form: FormData) {
  const startedAt = Date.now();
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const provider = text(form, "provider_id", 20);
  if (!["cj", "aliexpress", "alibaba", "dsers", "1688", "temu"].includes(provider)) return { ok: false, message: "بيانات الربط غير متاحة لهذا الموفر." };
  let parsed: unknown;
  if (provider === "cj") {
    const apiKeyValue = form.get("cj_api_key");
    const apiKey = typeof apiKeyValue === "string" ? apiKeyValue : "";
    if (apiKey.length < 8 || apiKey.length > 200) return { ok: false, message: "أدخل مفتاح CJ API صالحًا." };
    parsed = { apiKey };
  } else if (provider === "aliexpress") {
    const appKey = text(form, "aliexpress_app_key", 100);
    const appSecret = text(form, "aliexpress_app_secret", 200);
    const callbackUrl = text(form, "aliexpress_callback_url", 500);
    if (!appKey || !appSecret) return { ok: false, message: "أدخل App Key وApp Secret الخاصين بتطبيق AliExpress." };
    try {
      const callback = new URL(callbackUrl);
      if (callback.protocol !== "https:" || callback.pathname !== "/api/integrations/aliexpress/callback") {
        return { ok: false, message: "Callback URL يجب أن ينتهي بـ /api/integrations/aliexpress/callback ويستخدم HTTPS." };
      }
    } catch {
      return { ok: false, message: "Callback URL غير صالح." };
    }
    parsed = { appKey, appSecret, callbackUrl };
  } else {
    const appKey = text(form, "app_key", 200);
    const appSecret = text(form, "app_secret", 300);
    const callbackUrl = text(form, "callback_url", 500);
    const region = text(form, "region", 20);
    if (!appKey || !appSecret) return { ok: false, message: "أدخل App Key وApp Secret الخاصين بهذه المنصة." };
    parsed = { appKey, appSecret, ...(callbackUrl ? { callbackUrl } : {}), ...(region ? { region } : {}) };
  }
  const normalizedRaw = JSON.stringify(parsed);
  try {
    const ciphertext = encryptProviderSecret(normalizedRaw)?.toString("base64");
    if (!ciphertext) return { ok: false, message: "تعذر تشفير بيانات الربط." };
    const { error } = await db.rpc("save_global_provider_credential", { p_provider_id: provider, p_ciphertext: ciphertext });
    if (error) {
      console.error("matjark_provider_credentials_save", JSON.stringify({ operation: "save_credentials", provider, durationMs: Date.now() - startedAt, dbCode: error.code ?? null }));
      return { ok: false, message: "تعذر حفظ بيانات الربط المشفرة. تحقق من صلاحيات النظام ومفتاح التشفير الخادمي." };
    }
    console.info("matjark_provider_credentials_save", JSON.stringify({ operation: "save_credentials", provider, durationMs: Date.now() - startedAt, result: "success" }));
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/integrations");
    return { ok: true, message: provider === "aliexpress" ? "حُفظت بيانات AliExpress مشفرة. اضغط بدء التفويض لإكمال تسجيل الحساب." : provider === "cj" ? "حُفظ مفتاح CJ مشفرًا. اضغط اختبار الاتصال للتحقق الفعلي من صلاحيات الحساب." : "حُفظت بيانات الربط مشفرة. الاتصال لم يُختبر بعد." };
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("DROPSHIPPING_ENCRYPTION_KEY_")
      ? "أضف مفتاح تشفير خادميًا بطول 32 بايت قبل حفظ بيانات الربط."
      : "تعذر تشفير بيانات الربط.";
    return { ok: false, message };
  }
}

export async function testAliExpressProviderConnection(): Promise<{ ok: boolean; message: string }> {
  const startedAt = Date.now();
  const { user } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة Supabase غير متاحة. تعذر اختبار AliExpress." };
  const { data: account, error: accountError } = await admin.from("global_supplier_accounts").select("ciphertext,status,expires_at").eq("provider_id", "aliexpress").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (accountError) return { ok: false, message: "تعذر قراءة حالة تفويض AliExpress." };
  if (!account?.ciphertext) return { ok: false, message: "لا يوجد تفويض AliExpress محفوظًا بعد. احفظ بيانات التطبيق ثم أكمل التفويض." };
  if (account.status !== "connected" || (account.expires_at && new Date(account.expires_at).getTime() <= Date.now())) return { ok: false, message: "تفويض AliExpress منتهي أو غير نشط. أعد التفويض قبل الاختبار." };
  try {
    const bytes = typeof account.ciphertext === "string"
      ? (account.ciphertext.startsWith("\\x") ? Buffer.from(account.ciphertext.slice(2), "hex") : Buffer.from(account.ciphertext, "base64"))
      : Buffer.from(account.ciphertext);
    const credentials = JSON.parse(decryptProviderSecret(bytes) || "{}") as { accessToken?: string };
    if (!credentials.accessToken) throw new Error("ALIEXPRESS_ACCESS_TOKEN_MISSING");
    await searchAliExpressProducts(credentials.accessToken, "phone", 1, 1);
    const { data: provider, error: providerError } = await admin.from("global_dropship_providers").update({ integration_status: "connected", public_status_message: "تم اختبار واجهة AliExpress فعليًا من الخادم.", last_verified_at: new Date().toISOString(), last_error_code: null }).eq("id", "aliexpress").select("id").maybeSingle();
    if (providerError || !provider) throw new Error("ALIEXPRESS_API_TEST_RESULT_PERSIST_FAILED");
    const { error: auditError } = await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "api_test", outcome: "success", metadata: {} });
    if (auditError) throw new Error("ALIEXPRESS_API_TEST_AUDIT_FAILED");
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/integrations");
    return { ok: true, message: `نجح اختبار AliExpress · زمن الاستجابة ${Date.now() - startedAt}ms` };
  } catch (error) {
    const code = error instanceof Error ? error.message : "ALIEXPRESS_API_TEST_FAILED";
    await admin.from("global_dropship_providers").update({ integration_status: "error", public_status_message: "فشل اختبار AliExpress؛ لم يُعلن استيراد أو شراء جاهز.", last_error_code: code.slice(0, 80) }).eq("id", "aliexpress");
    await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "api_test", outcome: "failure", metadata: { code: code.slice(0, 80) } });
    revalidatePath("/admin/dropshipping");
    revalidatePath("/admin/integrations");
    return { ok: false, message: `${code} · زمن الاستجابة ${Date.now() - startedAt}ms` };
  }
}

export async function testPendingProviderConnection(form: FormData): Promise<{ ok: boolean; message: string }> {
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const provider = text(form, "provider_id", 20);
  const messages: Record<string, string> = {
    alibaba: "Alibaba غير متاح للاختبار حتى اعتماد OAuth الرسمي وصلاحيات التطبيق.",
    dsers: "DSers غير متاح للاختبار حتى اعتماد Developer API وصلاحيات التطبيق.",
    "1688": "1688 غير متاح للاختبار حتى اعتماد التطبيق والصلاحيات الرسمية.",
    temu: "Temu غير متاح للاختبار حتى اعتماد API الرسمي وصلاحيات التطبيق.",
  };
  if (!messages[provider]) return { ok: false, message: "هذه المنصة بانتظار اعتماد رسمي للاختبار." };
  const { error } = await db.rpc("set_global_provider_connection_status", { p_provider_id: provider, p_status: "awaiting_access" });
  if (error) return { ok: false, message: "تعذر حفظ حالة المنصة. أعد المحاولة أو افحص Migration 0109." };
  revalidatePath("/admin/dropshipping");
  revalidatePath("/admin/integrations");
  return { ok: false, message: messages[provider] ?? "هذه المنصة بانتظار اعتماد رسمي للاختبار." };
}

export async function disconnectPendingProvider(form: FormData): Promise<{ ok: boolean; message: string }> {
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const provider = text(form, "provider_id", 20);
  const { error } = await db.rpc("remove_global_provider_credential", { p_provider_id: provider });
  if (error) return { ok: false, message: "تعذر فصل بيانات المنصة المشفرة." };
  revalidatePath("/admin/dropshipping");
  revalidatePath("/admin/integrations");
  return { ok: true, message: "تم فصل بيانات المنصة المحلية المشفرة." };
}

export async function disconnectAliExpressProvider(): Promise<{ ok: boolean; message: string }> {
  const { db, user } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة Supabase غير متاحة." };
  const { error } = await admin.from("global_supplier_accounts").update({ status: "revoked", deleted_at: new Date().toISOString(), ciphertext: null, updated_by: user.id, updated_at: new Date().toISOString() }).eq("provider_id", "aliexpress").is("deleted_at", null);
  if (error) return { ok: false, message: "تعذر فصل حساب AliExpress." };
  const { error: credentialError } = await db.rpc("remove_global_provider_credential", { p_provider_id: "aliexpress" });
  if (credentialError) return { ok: false, message: "تم إبطال التوكن، لكن تعذر حذف إعدادات التطبيق المشفرة أو تسجيل الفصل." };
  revalidatePath("/admin/dropshipping");
  revalidatePath("/admin/integrations");
  return { ok: true, message: "تم فصل حساب AliExpress وحذف بيانات الربط المحلية." };
}

export async function createGlobalSupplier(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping");
  const providerId = text(form, "provider_id", 20);
  const name = text(form, "display_name", 160);
  const externalId = text(form, "external_supplier_id", 200);
  const country = text(form, "source_country", 2).toUpperCase();
  const publicUrl = text(form, "public_profile_url", 500);
  if (!["aliexpress", "cj", "alibaba", "dsers", "1688", "temu"].includes(providerId) || name.length < 2 || (country && !/^[A-Z]{2}$/.test(country))) {
    return { ok: false, message: "بيانات المورد غير صالحة." };
  }
  if (publicUrl) {
    try {
      const parsedUrl = new URL(publicUrl);
      if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password || parsedUrl.hostname.length === 0) {
        return { ok: false, message: "رابط المورد يجب أن يكون HTTPS صالحًا بدون اسم مستخدم أو كلمة مرور." };
      }
    } catch {
      return { ok: false, message: "رابط المورد غير صالح." };
    }
  }
  const { error } = await db.rpc("create_global_dropship_supplier", {
    p_provider_id: providerId, p_display_name: name, p_external_supplier_id: externalId || null,
    p_source_country: country || null, p_public_profile_url: publicUrl || null,
  });
  if (error) {
    console.error("matjark_global_supplier_create", JSON.stringify({
      operation: "create_supplier",
      provider: providerId,
      dbCode: error.code ?? null,
    }));
    if (error.code === "23505") return { ok: false, message: "معرّف المورد موجود مسبقًا لهذه المنصة." };
    if (error.code === "42501") return { ok: false, message: "صلاحية إدارة الكتالوج غير متاحة لهذا الحساب." };
    if (error.code === "22023") return { ok: false, message: "بيانات المورد غير صالحة أو Migration 0109 غير مطبقة لهذه المنصة." };
    if (error.code === "2201B") return { ok: false, message: "تعذر التحقق من رابط المورد بسبب خطأ قاعدة البيانات. Migration 0113 مطلوبة." };
    return { ok: false, message: `تعذر إضافة المورد. رمز قاعدة البيانات: ${error.code ?? "غير معروف"}.` };
  }
  revalidatePath("/admin/dropshipping");
  revalidatePath("/admin/dropshipping/products/new");
  return { ok: true, message: "أضيف المورد إلى سجل المنصة." };
}

export async function setGlobalSupplierStatus(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping");
  const id = text(form, "supplier_id", 40);
  const status = text(form, "status", 20);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["active", "paused", "blocked"].includes(status)) return { ok: false, message: "حالة المورد غير صالحة." };
  const { error } = await db.rpc("set_global_dropship_supplier_status", { p_supplier_id: id, p_status: status });
  if (error) return { ok: false, message: "تعذر تحديث حالة المورد." };
  revalidatePath("/admin/dropshipping"); revalidatePath("/admin/dropshipping/products/new"); revalidatePath("/global-products"); revalidatePath("/store");
  return { ok: true, message: "تم تحديث حالة المورد وتسجيلها في سجل التدقيق." };
}

export async function createGlobalProduct(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const supplierId = text(form, "supplier_id", 40);
  const importListId = text(form, "import_list_id", 40);
  const { data: supplier } = await db.from("global_dropship_suppliers").select("id,provider_id,status").eq("id", supplierId).maybeSingle();
  const providerId = supplier?.provider_id ?? "";
  const externalProductId = text(form, "external_product_id", 200);
  const arabicName = text(form, "name_ar", 160);
  const englishName = text(form, "name_en", 160);
  const arabicDescription = text(form, "description_ar", 12000);
  const englishDescription = text(form, "description_en", 12000);
  const sourceUrl = text(form, "source_url", 1200);
  const currency = text(form, "supplier_currency", 3).toUpperCase();
  const allowLoss = form.get("allow_loss") === "on";
  let copiedAliExpressImages: string[] = [];
  let keepCopiedAliExpressImages = false;
  try {
    if (!["aliexpress", "cj", "alibaba", "dsers", "1688", "temu"].includes(providerId) || supplier?.status !== "active" || !supplierId || externalProductId.length < 1 || arabicName.length < 2 || !/^[A-Z]{3}$/.test(currency)) throw new Error("INVALID_PRODUCT");
    if (sourceUrl && !/^https:\/\//i.test(sourceUrl)) throw new Error("INVALID_SOURCE_URL");
    const supplierCost = decimal(text(form, "supplier_cost", 40), "SUPPLIER_COST");
    const internationalShipping = decimal(text(form, "international_shipping_cost", 40) || "0", "INTERNATIONAL_SHIPPING");
    const fxRate = decimal(text(form, "fx_rate", 40), "FX_RATE");
    const knownFees = decimal(text(form, "known_fees", 40) || "0", "KNOWN_FEES");
    const margin = decimal(text(form, "margin_percent", 40) || "0", "MARGIN_PERCENT");
    const profitPerPieceUsd = decimal(text(form, "profit_per_piece_usd", 40) || "0", "PROFIT_PER_PIECE_USD");
    const manual = text(form, "manual_selling_price", 40);
    const lossApprovalNote = text(form, "loss_approval_note", 500);
    const categoryId = text(form, "category_id", 40) || null;
    const { data: selectedRuleResult, error: priceRuleError } = await db.rpc("resolve_global_import_price_rule", {
      p_provider_id: providerId, p_supplier_id: supplierId, p_category_id: categoryId,
    });
    if (priceRuleError) throw new Error("INVALID_PRICE_RULE");
    const selectedRuleRow = Array.isArray(selectedRuleResult) ? selectedRuleResult[0] : selectedRuleResult;
    const selectedRule = selectedRuleRow ? {
      id: selectedRuleRow.id as string,
      scope: selectedRuleRow.scope as GlobalPriceRule["scope"],
      method: String(selectedRuleRow.method),
      value: String(selectedRuleRow.value),
      allowLoss: Boolean(selectedRuleRow.allow_loss),
    } : null;
    const lossAllowed = selectedRule?.allowLoss ?? allowLoss;
    if (lossAllowed && lossApprovalNote.length < 5) throw new Error("INVALID_LOSS_APPROVAL");
    const ruleModel: GlobalPriceRule = {
      scope: selectedRule?.scope ?? "global",
      percentage: selectedRule?.method === "percentage" ? selectedRule.value : selectedRule ? "0" : margin,
      fixedProfitEgp: selectedRule?.method === "fixed" ? selectedRule.value : "0",
      minimumProfitEgp: selectedRule?.method === "minimum_profit" ? selectedRule.value : "0",
      manualSellingPriceEgp: selectedRule
        ? selectedRule.method === "manual" ? selectedRule.value : null
        : manual || null,
      allowLoss: lossAllowed,
    };
    const price = calculateGlobalSellingPrice({
      supplierProductCost: supplierCost, internationalShipping, exchangeRateToEgp: fxRate,
      otherCostsEgp: knownFees,
    }, ruleModel);
    const etaMin = Number(text(form, "eta_days_min", 4));
    const etaMax = Number(text(form, "eta_days_max", 4));
    const stock = Number(text(form, "stock_quantity", 8));
    if (!Number.isInteger(etaMin) || !Number.isInteger(etaMax) || etaMin < 0 || etaMax < etaMin || !Number.isInteger(stock) || stock < 0) throw new Error("INVALID_STOCK_OR_ETA");
    const images = text(form, "images", 24000).split(/\r?\n|,/).map(value => value.trim()).filter(Boolean);
    if (images.length > 12 || images.some(url => !/^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/product-media\//i.test(url))) throw new Error("INVALID_IMAGES");
    let originalPayload: unknown = {};
    const rawOriginalValue = form.get("original_payload_json");
    if (typeof rawOriginalValue === "string" && rawOriginalValue.length > 12000) throw new Error("INVALID_SOURCE_JSON_TOO_LARGE");
    const rawOriginal = text(form, "original_payload_json", 12000);
    if (rawOriginal) { originalPayload = JSON.parse(rawOriginal); if (!originalPayload || typeof originalPayload !== "object" || Array.isArray(originalPayload)) throw new Error("INVALID_SOURCE_JSON"); }
    let localizedPayload: unknown = {};
    const rawLocalizedValue = form.get("localized_payload_json");
    if (typeof rawLocalizedValue === "string" && rawLocalizedValue.length > 64000) throw new Error("INVALID_LOCALIZED_JSON_TOO_LARGE");
    const rawLocalized = text(form, "localized_payload_json", 64000);
    if (rawLocalized) {
      localizedPayload = JSON.parse(rawLocalized);
      if (!localizedPayload || typeof localizedPayload !== "object" || Array.isArray(localizedPayload)) throw new Error("INVALID_LOCALIZED_JSON");
    }
    const translationStatus = text(form, "translation_status", 20) || "needs_review";
    const sourcePayload = originalPayload as Record<string, unknown>;
    const sourceProduct = sourcePayload.product && typeof sourcePayload.product === "object" && !Array.isArray(sourcePayload.product)
      ? sourcePayload.product as Record<string, unknown> : null;
    const isCjApiImport = providerId === "cj" && sourcePayload.provider === "cj" && sourcePayload.import_method === "cj_api";
    const isAliExpressApiImport = providerId === "aliexpress" && sourcePayload.provider === "aliexpress" && sourcePayload.import_method === "aliexpress_api";
    if (isAliExpressApiImport) copiedAliExpressImages = [...images];
    if (providerId === "cj" && !isCjApiImport) throw new Error("CJ_API_IMPORT_REQUIRED");
    if (providerId === "aliexpress" && !isAliExpressApiImport) throw new Error("ALIEXPRESS_API_IMPORT_REQUIRED");
    if (isCjApiImport && currency !== "USD") throw new Error("INVALID_CJ_CURRENCY");
    if (isCjApiImport && String(sourceProduct?.pid ?? "") !== externalProductId) throw new Error("INVALID_CJ_SOURCE_PRODUCT");
    let verifiedAliExpressProduct: AliExpressProduct | null = null;
    if (isAliExpressApiImport) {
      const verified = await loadAliExpressProductDetail(externalProductId);
      if (!verified.ok || !verified.product || verified.product.id !== externalProductId) throw new Error("ALIEXPRESS_SOURCE_PRODUCT_CHANGED");
      verifiedAliExpressProduct = verified.product;
      const officialCost = Number(verifiedAliExpressProduct.price);
      if (!Number.isFinite(officialCost) || officialCost < 0 || Math.abs(officialCost - Number(supplierCost)) > 0.0001) throw new Error("ALIEXPRESS_SOURCE_COST_CHANGED");
      if (verifiedAliExpressProduct.currency && currency !== verifiedAliExpressProduct.currency) throw new Error("ALIEXPRESS_SOURCE_CURRENCY_CHANGED");
      originalPayload = { provider: "aliexpress", import_method: "aliexpress_api", product: verifiedAliExpressProduct.raw, variants: verifiedAliExpressProduct.variants };
    }
    let verifiedCjVariants: Map<string, NonNullable<Awaited<ReturnType<typeof getCjProduct>>["variants"]>[number]> | null = null;
    if (isCjApiImport) {
      const stored = await readCjCredentials();
      if (!stored) throw new Error("CJ_CREDENTIALS_MISSING");
      const auth = await ensureCjAccessToken(stored);
      const verifiedProduct = await getCjProduct(auth.token, externalProductId);
      if (auth.changed) await persistCjCredentials(auth.credentials);
      if (String(verifiedProduct.pid ?? "") !== externalProductId || !Array.isArray(verifiedProduct.variants) || !verifiedProduct.variants.length) throw new Error("CJ_SOURCE_PRODUCT_CHANGED");
      verifiedCjVariants = new Map(verifiedProduct.variants.flatMap(variant => variant.vid ? [[String(variant.vid), variant] as const] : []));
      if (!verifiedCjVariants.size) throw new Error("CJ_SOURCE_VARIANTS_MISSING");
      originalPayload = {
        provider: "cj",
        import_method: "cj_api",
        product: { pid: externalProductId },
        variants: verifiedProduct.variants.slice(0, 100).map(variant => ({
          vid: variant.vid,
          pid: variant.pid,
          variantSku: variant.variantSku,
          variantSellPrice: variant.variantSellPrice,
        })),
      };
    }
    const rawVariantsValue = form.get("variants_json");
    if (typeof rawVariantsValue === "string" && rawVariantsValue.length > 16000) throw new Error("INVALID_VARIANTS_TOO_LARGE");
    const variantsRaw = text(form, "variants_json", 16000);
    let variants: Array<Record<string, unknown>> = [];
    if (variantsRaw) {
      const parsed: unknown = JSON.parse(variantsRaw);
      if (!Array.isArray(parsed) || parsed.length > 100) throw new Error("INVALID_VARIANTS");
      if (isCjApiImport && parsed.length === 0) throw new Error("INVALID_VARIANTS");
      const sourceVariantIds = new Set<string>();
      const verifiedAliExpressVariants = new Map((verifiedAliExpressProduct?.variants ?? []).map(variant => [variant.id, variant]));
      variants = parsed.map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("INVALID_VARIANTS");
        const row = entry as Record<string, unknown>;
        const variantName = String(row.nameAr ?? row.name_ar ?? "").trim().slice(0, 120);
        if (!variantName) throw new Error("INVALID_VARIANTS");
        const sourceVariantId = String(row.sourceVariantId ?? row.source_variant_id ?? "").trim().slice(0, 200);
        if (isCjApiImport && (!sourceVariantId || sourceVariantIds.has(sourceVariantId))) throw new Error("INVALID_CJ_SOURCE_VARIANT");
        if (isAliExpressApiImport && (!sourceVariantId || sourceVariantIds.has(sourceVariantId))) throw new Error("INVALID_ALIEXPRESS_SOURCE_VARIANT");
        if (sourceVariantId) sourceVariantIds.add(sourceVariantId);
        const providerVariant = verifiedCjVariants?.get(sourceVariantId);
        const verifiedAliExpressVariant = verifiedAliExpressVariants.get(sourceVariantId);
        if (isCjApiImport && (!providerVariant || (providerVariant.pid && String(providerVariant.pid) !== externalProductId))) throw new Error("INVALID_CJ_SOURCE_VARIANT");
        if (isAliExpressApiImport && (!verifiedAliExpressVariant
          || verifiedAliExpressVariant.price === null
          || !Number.isFinite(Number(verifiedAliExpressVariant.price))
          || Math.abs(Number(verifiedAliExpressVariant.price) - Number(row.supplierCost ?? row.supplier_cost)) > 0.0001)) {
          throw new Error("INVALID_ALIEXPRESS_SOURCE_VARIANT");
        }
        const variantCost = isCjApiImport
          ? decimal(String(providerVariant?.variantSellPrice ?? ""), "CJ_VARIANT_COST")
          : isAliExpressApiImport
            ? decimal(String(verifiedAliExpressVariant?.price ?? ""), "ALIEXPRESS_VARIANT_COST")
          : String(row.supplierCost ?? row.supplier_cost ?? supplierCost);
        const variantShipping = String(row.shippingCost ?? row.shipping_cost ?? internationalShipping);
        const shippingQuoteCode = String(row.shippingQuoteCode ?? row.shipping_quote_code ?? "").trim();
        const variantFx = String(row.fxRate ?? row.fx_rate ?? fxRate);
        const variantFees = String(row.knownFees ?? row.known_fees ?? knownFees);
        const variantHasMargin = row.marginPercent !== undefined || row.margin_percent !== undefined;
        const variantMargin = String(row.marginPercent ?? row.margin_percent ?? margin);
        const variantRule: GlobalPriceRule = variantHasMargin
          ? { ...ruleModel, percentage: variantMargin, fixedProfitEgp: "0", minimumProfitEgp: "0", manualSellingPriceEgp: null }
          : ruleModel;
        const profitAdjustedVariantCost = isCjApiImport
          ? String((Number(variantCost) + Number(profitPerPieceUsd)).toFixed(8))
          : variantCost;
        const result = calculateGlobalSellingPrice({ supplierProductCost: profitAdjustedVariantCost, internationalShipping: variantShipping, exchangeRateToEgp: variantFx, otherCostsEgp: variantFees }, variantRule);
        const submittedStock = Number(row.stockQuantity ?? row.stock_quantity ?? stock);
        if (!Number.isInteger(submittedStock) || submittedStock < 0) throw new Error("INVALID_VARIANTS");
        if (isAliExpressApiImport && (verifiedAliExpressVariant?.stock === null || verifiedAliExpressVariant?.stock === undefined || submittedStock !== verifiedAliExpressVariant.stock)) throw new Error("INVALID_ALIEXPRESS_SOURCE_VARIANT");
        const verifiedAliExpressShipping = verifiedAliExpressVariant?.shippingOptions?.find(option => option.code === shippingQuoteCode);
        if (isAliExpressApiImport && submittedStock > 0
          && (!verifiedAliExpressShipping
            || verifiedAliExpressShipping.currency !== currency
            || Math.abs(Number(verifiedAliExpressShipping.shippingCost) - Number(variantShipping)) > 0.0001)) {
          throw new Error("ALIEXPRESS_SHIPPING_QUOTE_CHANGED");
        }
        const quoteProof = row.shippingQuoteProof;
        const quoteRecord = quoteProof && typeof quoteProof === "object" && !Array.isArray(quoteProof) ? quoteProof as Record<string, unknown> : null;
        const sourceWarehouseId = String(row.sourceWarehouseId ?? row.source_warehouse_id ?? "").trim().slice(0, 40);
        const sourceWarehouseCountry = String(row.sourceWarehouseCountry ?? row.source_warehouse_country ?? "").trim().toUpperCase();
        const cjQuoteVerified = isCjApiImport && quoteProof !== null && quoteProof !== undefined
          ? verifyCjShippingQuote(quoteProof, { variantId: sourceVariantId, warehouseId: sourceWarehouseId, costUsd: variantShipping })
          : false;
        const variantStock = isCjApiImport ? (cjQuoteVerified ? Number(quoteRecord?.stockQuantity) : 0) : isAliExpressApiImport ? verifiedAliExpressVariant?.stock ?? 0 : submittedStock;
        const quoteVerified = isAliExpressApiImport ? Boolean(verifiedAliExpressShipping && submittedStock > 0) : cjQuoteVerified;
        if (isCjApiImport && submittedStock > 0 && (!cjQuoteVerified || !sourceWarehouseId || quoteRecord?.originCountry !== sourceWarehouseCountry || quoteRecord?.warehouseName == null)) throw new Error("INVALID_CJ_SHIPPING_QUOTE");
        return {
          name: { ar: variantName, en: String(row.nameEn ?? row.name_en ?? variantName).trim().slice(0, 120) },
          source_variant_id: sourceVariantId || null,
          source_warehouse_id: sourceWarehouseId || null,
          source_warehouse_country: sourceWarehouseCountry || null,
          sku: String(providerVariant?.variantSku ?? row.sku ?? "").trim().slice(0, 80) || null,
          sale_price: result.sellingPriceEgp, stock_quantity: variantStock, is_available: variantStock > 0 && row.isAvailable !== false,
          source_cost_snapshot: {
            supplier_cost: profitAdjustedVariantCost, shipping: variantShipping, fx_rate: variantFx, known_fees: variantFees,
            landed_cost: result.landedCostEgp, sale_price: result.sellingPriceEgp, source_index: index,
            shipping_quote_verified: quoteVerified,
            shipping_quote_code: isAliExpressApiImport ? shippingQuoteCode || null : null,
            shipping_quote_method: isAliExpressApiImport ? verifiedAliExpressShipping?.method ?? (quoteVerified ? String(quoteRecord?.method ?? "").trim().slice(0, 120) || null : null) : null,
            shipping_quote_origin: quoteVerified ? String(quoteRecord?.originCountry ?? "") : null,
            warehouse_id: sourceWarehouseId || null,
            warehouse_country: sourceWarehouseCountry || null,
            warehouse_name: quoteVerified ? String(quoteRecord?.warehouseName ?? "").trim().slice(0, 100) || null : null,
          },
        };
      });
    }
    if (isAliExpressApiImport && verifiedAliExpressProduct?.variants.length && variants.length !== verifiedAliExpressProduct.variants.length) throw new Error("ALIEXPRESS_SOURCE_VARIANTS_CHANGED");
    if (isAliExpressApiImport && !variants.length) {
      if (verifiedAliExpressProduct?.stock === null || verifiedAliExpressProduct?.stock === undefined || stock !== verifiedAliExpressProduct.stock) throw new Error("ALIEXPRESS_SOURCE_STOCK_CHANGED");
      const shippingQuoteCode = text(form, "shipping_quote_code", 120);
      const verifiedShipping = verifiedAliExpressProduct.shippingOptions?.find(option => option.code === shippingQuoteCode);
      if (stock > 0 && (!verifiedShipping
        || verifiedShipping.currency !== currency
        || Math.abs(Number(verifiedShipping.shippingCost) - Number(internationalShipping)) > 0.0001)) {
        throw new Error("ALIEXPRESS_SHIPPING_QUOTE_CHANGED");
      }
    }
    const lowestVariant = variants.length ? variants.reduce((min, row) => Number(row.sale_price) < Number(min.sale_price) ? row : min, variants[0]) : null;
    const baseVariantCost = lowestVariant?.source_cost_snapshot as Record<string, unknown> | undefined;
    const baseSale = lowestVariant ? String(lowestVariant.sale_price) : price.sellingPriceEgp;
    const finalStock = variants.length ? variants.reduce((sum, row) => sum + Number(row.stock_quantity), 0) : stock;
    const importImages = images.map((storedUrl, index) => ({
      source_url: verifiedAliExpressProduct?.images[index] ?? storedUrl,
      stored_url: storedUrl,
      sort_order: index,
      is_primary: index === 0,
    }));
    const importVariants = variants.map((variant, index) => {
      const sourceCost = variant.source_cost_snapshot as Record<string, unknown> | undefined;
      const externalVariantId = String(variant.source_variant_id ?? `option-${index + 1}`);
      return {
        external_variant_id: externalVariantId,
        name: variant.name,
        sku: variant.sku,
        stock_quantity: variant.stock_quantity,
        is_available: variant.is_available,
        supplier_currency: currency,
        supplier_price: String(sourceCost?.supplier_cost ?? supplierCost),
        supplier_shipping: String(sourceCost?.shipping ?? internationalShipping),
        original_payload: verifiedAliExpressProduct?.variants.find(item => item.id === externalVariantId) ?? {},
      };
    });
    const importPrice = {
      currency,
      supplier_cost: String(baseVariantCost?.supplier_cost ?? supplierCost),
      shipping_cost: String(baseVariantCost?.shipping ?? internationalShipping),
      fx_rate: String(baseVariantCost?.fx_rate ?? fxRate),
      landed_cost_egp: String(baseVariantCost?.landed_cost ?? price.landedCostEgp),
      sale_price_egp: baseSale,
      margin_percent: selectedRule?.method === "percentage" ? selectedRule.value : margin,
      pricing_snapshot: selectedRule ? { id: selectedRule.id, scope: selectedRule.scope, method: selectedRule.method, value: selectedRule.value } : { method: manual ? "manual" : "percentage", value: manual || margin },
    };
    const createArgs = { p_input: {
      provider_id: providerId, supplier_id: supplierId, external_product_id: externalProductId,
      source_type: isCjApiImport || isAliExpressApiImport ? "official_api" : "manual",
      source_url: sourceUrl || null, name: { ar: arabicName, en: englishName || arabicName },
      description: { ar: arabicDescription, en: englishDescription || arabicDescription },
      original_name: { source: englishName || arabicName }, original_description: { source: englishDescription || arabicDescription },
      original_payload: originalPayload, images, category_id: categoryId,
      supplier_currency: currency, supplier_cost: String(baseVariantCost?.supplier_cost ?? supplierCost),
      international_shipping_cost: String(baseVariantCost?.shipping ?? internationalShipping),
      fx_rate: String(baseVariantCost?.fx_rate ?? fxRate), known_fees: String(baseVariantCost?.known_fees ?? knownFees),
      margin_percent: selectedRule?.method === "percentage" ? selectedRule.value : selectedRule ? "0" : margin,
      pricing_rule_snapshot: selectedRule ? { id: selectedRule.id, scope: selectedRule.scope, method: selectedRule.method, value: selectedRule.value, allow_loss: selectedRule.allowLoss, loss_approval_note: selectedRule.allowLoss ? lossApprovalNote : null } : { scope: "manual_input", method: manual ? "manual" : "percentage", value: manual || margin, allow_loss: allowLoss, loss_approval_note: allowLoss ? lossApprovalNote : null },
      allow_loss: lossAllowed,
      loss_approval_note: lossAllowed ? lossApprovalNote : null,
      sale_price: baseSale, stock_quantity: finalStock, eta_days_min: etaMin, eta_days_max: etaMax,
      return_policy: { ar: text(form, "return_policy_ar", 1000), en: text(form, "return_policy_en", 1000) }, variants,
    }, p_images: importImages, p_variants: importVariants, p_price: importPrice,
      p_idempotency_key: `global-import:${providerId}:${externalProductId}` };
    const { data: productId, error } = importListId
      ? await db.rpc("create_global_catalog_product_with_metadata_to_list", {
        ...createArgs,
        p_list_id: importListId,
        p_localized_payload: localizedPayload,
        p_translation_status: translationStatus,
      })
      : await db.rpc("create_global_catalog_product_with_metadata", createArgs);
    if (error || !productId) {
      const errorCode = error?.code ?? "PRODUCT_ID_MISSING";
      const databaseMessage = error?.message ?? "";
      if (errorCode === "23505" && importListId) {
        const { data: existingSource } = await db.from("global_product_sources")
          .select("product_id,supplier_id").eq("provider_id", providerId).eq("external_product_id", externalProductId).maybeSingle();
        if (existingSource?.product_id && existingSource.supplier_id === supplierId) {
          const { data: linked, error: linkError } = await db.rpc("link_global_product_to_import_list", {
            p_list_id: importListId,
            p_product_id: existingSource.product_id,
          });
          if (!linkError) {
            await db.rpc("record_global_product_import_attempt", {
              p_list_id: importListId, p_provider_id: providerId, p_external_product_id: externalProductId,
              p_product_id: existingSource.product_id, p_status: "duplicate", p_error_code: null,
            });
            revalidatePath("/admin/dropshipping/products");
            return { ok: true, duplicate: true, message: linked === true
              ? "المنتج موجود مسبقًا؛ أُضيف إلى القائمة المختارة دون إنشاء نسخة أخرى."
              : "المنتج موجود مسبقًا في القائمة المختارة؛ لم تُنشأ نسخة إضافية." };
          }
        }
      }
      const reportErrorCode = /^[A-Z0-9_]{1,80}$/.test(errorCode) ? errorCode : "IMPORT_FAILED";
      const { error: failedAttemptError } = await db.rpc("record_global_product_import_attempt", {
        p_list_id: importListId || null, p_provider_id: providerId, p_external_product_id: externalProductId,
        p_product_id: null, p_status: errorCode === "23505" ? "duplicate" : "failed", p_error_code: reportErrorCode,
      });
      if (failedAttemptError) console.error("matjark_global_product_import_report", JSON.stringify({ operation: "record_failed_import_attempt", provider: providerId, dbCode: failedAttemptError.code ?? "UNKNOWN" }));
      console.error("matjark_global_product_import", JSON.stringify({ operation: "create_global_catalog_product", provider: providerId, dbCode: errorCode }));
      const safeDatabaseMessage = databaseMessage.replace(/[\r\n\t]+/g, " ").slice(0, 180);
      const databaseValidationMessage = databaseMessage.includes("Original source payload")
        ? "بيانات المصدر تجاوزت حد الحفظ الآمن."
        : databaseMessage.includes("Global product images")
          ? "روابط الصور ليست من مساحة صور المنتجات المعتمدة."
          : databaseMessage.includes("Global product input")
            ? "إحدى القيم الأساسية للمنتج غير صالحة."
            : databaseMessage.includes("Global variant price or source cost")
              ? "سعر المورد أو تكلفة الشحن أو سعر الخيار غير صالح."
              : databaseMessage.includes("Global product variant")
                ? "بيانات أحد خيارات المنتج غير صالحة."
                : databaseMessage.includes("Supplier is not active")
                  ? "المورد المحدد غير نشط لهذه المنصة؛ اختر موردًا نشطًا."
                  : databaseMessage.includes("Global category is inactive")
                    ? "التصنيف المحدد غير نشط؛ اختر تصنيفًا آخر."
                    : databaseMessage.includes("Sale price is below landed cost")
                      ? "سعر البيع أقل من التكلفة الواصلة دون اعتماد خسارة."
                      : databaseMessage.includes("An explicit loss approval note")
                        ? "يلزم تسجيل ملاحظة اعتماد قبل السماح بسعر أقل من التكلفة."
                        : null;
      const message = errorCode === "23505"
        ? "هذا المنتج مستورد مسبقًا من المصدر نفسه؛ لم تُنشأ نسخة إضافية."
        : errorCode === "2201B"
          ? "فشل تحقق رابط المصدر في قاعدة البيانات (2201B). لم يُسجّل المنتج أو متجره؛ طبّق Migration 0120 ثم أعد الاستيراد."
        : error?.message?.includes("below landed cost")
          ? "سعر البيع أقل من التكلفة الواصلة؛ فعّل موافقة الخسارة فقط بقرار إداري موثق."
          : databaseValidationMessage
            ? databaseValidationMessage
          : errorCode === "PGRST202" || errorCode === "42883"
            ? "قاعدة البيانات لا تعرض دالة حفظ المنتجات الجديدة؛ أعد تطبيق ترحيل 0115 ثم حدّث مخطط PostgREST."
            : errorCode === "42501"
              ? "حسابك لا يملك صلاحية إدارة الكتالوج أو الكتابة إلى مصدر المنتجات."
              : errorCode === "23503"
                ? "المورد أو التصنيف المحدد لم يعد موجودًا أو نشطًا. أعد اختيارهما."
                : errorCode === "23514" || errorCode === "22023"
                  ? `رفضت قاعدة البيانات بيانات المنتج (${errorCode})${safeDatabaseMessage ? `: ${safeDatabaseMessage}` : ". راجع السعر والصور والخيارات والتصنيف والمخزون."}`
                  : `تعذر حفظ المنتج في قاعدة البيانات (رمز ${errorCode}). لم يُسجّل كمنتج مستورد.`;
      return { ok: false, message };
    }
    let reportSaved = true;
    const { error: attemptError } = await db.rpc("record_global_product_import_attempt", {
      p_list_id: importListId || null, p_provider_id: providerId, p_external_product_id: externalProductId,
      p_product_id: productId, p_status: translationStatus === "complete" ? "imported" : "needs_review", p_error_code: null,
    });
    if (attemptError) {
      reportSaved = false;
      console.error("matjark_global_product_import_report", JSON.stringify({ operation: "record_import_attempt", provider: providerId, dbCode: attemptError.code ?? "UNKNOWN" }));
    }
    keepCopiedAliExpressImages = true;
    revalidatePath("/admin/dropshipping"); revalidatePath("/admin/dropshipping/products"); revalidatePath("/admin/dropshipping/stores");
    revalidatePath("/api/global-products"); revalidatePath("/api/global-stores");
    return { ok: true, duplicate: false, message: `حُفظ المنتج للمراجعة في القائمة المختارة مع سجل السعر والصور والخيارات. لم يُنشر للعميل بعد.${reportSaved ? "" : " تعذر حفظ سجل التقرير؛ أعد تحميل الصفحة وتحقق من Migration 0126."}` };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (providerId && externalProductId) {
      const { error: failedAttemptError } = await db.rpc("record_global_product_import_attempt", {
        p_list_id: importListId || null, p_provider_id: providerId, p_external_product_id: externalProductId,
        p_product_id: null, p_status: "failed", p_error_code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "IMPORT_FAILED",
      });
      if (failedAttemptError) console.error("matjark_global_product_import_report", JSON.stringify({ operation: "record_failed_import_attempt", provider: providerId, dbCode: failedAttemptError.code ?? "UNKNOWN" }));
    }
    const message = code === "INVALID_LOSS_APPROVAL"
      ? "أدخل سببًا واضحًا لا يقل عن خمسة أحرف قبل اعتماد سعر دون التكلفة."
      : code === "INVALID_SOURCE_JSON_TOO_LARGE"
        ? "بيانات المصدر المرسلة أكبر من الحد؛ أعد جلب المنتج، وسيُتحقق من بياناته كاملة على الخادم."
        : code === "INVALID_SOURCE_JSON"
          ? "بيانات المصدر غير صالحة أو مبتورة؛ أعد جلب تفاصيل المنتج من المورد ثم أعد المحاولة."
        : code === "INVALID_LOCALIZED_JSON_TOO_LARGE" || code === "INVALID_LOCALIZED_JSON"
          ? "بيانات الترجمة غير صالحة أو تتجاوز الحد المسموح؛ راجع المحتوى قبل الحفظ."
          : code === "INVALID_VARIANTS_TOO_LARGE"
            ? "بيانات الخيارات أكبر من الحد؛ قلّل الخيارات المختارة وأعد الاستيراد."
            : code === "INVALID_VARIANTS"
              ? "بيانات خيارات المورد غير مكتملة أو غير صالحة. أعد جلب تفاصيل المنتج وخياراته."
              : code === "INVALID_IMAGES"
                ? "لم تُقبل صور المنتج. أعد نسخ الصور إلى تخزين صور المنتجات ثم أعد المحاولة."
                : code === "INVALID_STOCK_OR_ETA"
                  ? "قيمة المخزون أو مدة التوصيل التي أعادها المورد غير صالحة. حدّث بيانات المنتج."
                  : code === "INVALID_CJ_SOURCE_PRODUCT"
                    ? "معرّف المنتج لا يطابق استجابة CJ الرسمية؛ أعد البحث وجلب التفاصيل."
                    : code === "INVALID_CJ_SOURCE_VARIANT"
                      ? "أحد معرّفات الخيارات لا يطابق بيانات CJ الرسمية؛ أعد جلب الخيارات."
      : code === "CJ_API_IMPORT_REQUIRED"
        ? "يجب جلب منتج CJ من البحث الرسمي داخل مركز الاستيراد قبل حفظه."
        : code === "ALIEXPRESS_API_IMPORT_REQUIRED"
          ? "يجب جلب المنتج من واجهة AliExpress الرسمية داخل مركز الاستيراد."
          : code.startsWith("ALIEXPRESS_")
            ? "تغيرت بيانات المنتج لدى AliExpress أو تعذر التحقق منها. أعد جلب التفاصيل قبل الاستيراد."
        : code === "INVALID_CJ_SHIPPING_QUOTE"
          ? "انتهى عرض الشحن أو لم يطابق الخيار والمستودع المختارين. حدّث المخزون واطلب تقديرًا جديدًا."
          : code.startsWith("CJ_API_") || code.startsWith("CJ_")
            ? "تعذر إعادة التحقق من المنتج لدى CJ. تحقق من الاتصال والصلاحيات ثم أعد جلب تفاصيل المنتج."
            : code.startsWith("INVALID_CJ_")
              ? "بيانات المنتج أو الخيارات لا تطابق ما أعادته CJ. أعد جلب تفاصيل المنتج بدل تعديل JSON يدويًا."
              : code.startsWith("INVALID_")
                ? `فشل التحقق من بيانات المنتج (${code}). أعد جلب تفاصيل المنتج وأرسل هذا الرمز للدعم.`
                : "تعذر حفظ المنتج. راجع بيانات المورد والاتصال ثم أعد المحاولة.";
    return { ok: false, message };
  } finally {
    if (!keepCopiedAliExpressImages && copiedAliExpressImages.length) {
      await cleanupUnusedAliExpressImportImages(copiedAliExpressImages);
    }
  }
}

export async function recordGlobalProductImportFailure(listId: string, externalProductId: string, errorCode: string) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products/new");
  const safeListId = String(listId ?? "");
  const safeProductId = String(externalProductId ?? "").trim().slice(0, 200);
  const safeCode = String(errorCode ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(safeListId) || !safeProductId || !/^[A-Z0-9_]{1,80}$/.test(safeCode)) {
    return { ok: false, message: "بيانات سجل فشل الاستيراد غير صالحة." };
  }
  const { error } = await db.rpc("record_global_product_import_attempt", {
    p_list_id: safeListId, p_provider_id: "aliexpress", p_external_product_id: safeProductId,
    p_product_id: null, p_status: "failed", p_error_code: safeCode,
  });
  if (error) {
    console.error("matjark_global_product_import_report", JSON.stringify({ operation: "record_batch_failure", provider: "aliexpress", dbCode: error.code ?? "UNKNOWN" }));
    return { ok: false, message: "تعذر حفظ سجل فشل الاستيراد." };
  }
  revalidatePath("/admin/dropshipping/products");
  return { ok: true, message: "حُفظ سبب الفشل لإعادة المحاولة لاحقًا." };
}

export async function createGlobalImportList(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const name = text(form, "name", 100);
  if (!name) return { ok: false, message: "اكتب اسمًا للقائمة قبل إنشائها." };
  const { error } = await db.rpc("create_global_import_list", { p_name: name });
  if (error) {
    return { ok: false, message: error.code === "23505"
      ? "توجد قائمة بهذا الاسم بالفعل. اختر اسمًا مختلفًا."
      : error.code === "PGRST202" || error.code === "42883"
        ? "إدارة قوائم الاستيراد غير متاحة حتى تطبيق Migration 0126."
        : "تعذر إنشاء القائمة. تحقق من الاسم وصلاحية إدارة الكتالوج." };
  }
  revalidatePath("/admin/dropshipping/products");
  revalidatePath("/admin/dropshipping/products/new");
  return { ok: true, message: "تم إنشاء قائمة الاستيراد وحفظها في قاعدة البيانات." };
}

export async function renameGlobalImportList(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const listId = text(form, "list_id", 40);
  const name = text(form, "name", 100);
  if (!/^[0-9a-f-]{36}$/i.test(listId) || !name) return { ok: false, message: "تحقق من معرّف القائمة واسمها." };
  const { error } = await db.rpc("rename_global_import_list", { p_list_id: listId, p_name: name });
  if (error) return { ok: false, message: error.code === "23505" ? "توجد قائمة بهذا الاسم بالفعل." : "تعذر تحديث اسم القائمة." };
  revalidatePath("/admin/dropshipping/products");
  revalidatePath("/admin/dropshipping/products/new");
  return { ok: true, message: "تم تحديث اسم القائمة." };
}

export async function deleteGlobalImportList(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const listId = text(form, "list_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(listId)) return { ok: false, message: "معرّف القائمة غير صالح." };
  const { error } = await db.rpc("delete_global_import_list", { p_list_id: listId });
  if (error) return { ok: false, message: "تعذر حذف القائمة. المنتجات نفسها تبقى محفوظة في الكتالوج والقوائم الأخرى." };
  revalidatePath("/admin/dropshipping/products");
  revalidatePath("/admin/dropshipping/products/new");
  return { ok: true, message: "حُذفت القائمة وروابطها فقط؛ المنتجات والقوائم الأخرى لم تتغير." };
}

export async function setGlobalImportListStatus(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const listId = text(form, "list_id", 40);
  const status = text(form, "status", 20);
  if (!/^[0-9a-f-]{36}$/i.test(listId) || !["active", "archived"].includes(status)) {
    return { ok: false, message: "بيانات حالة القائمة غير صالحة." };
  }
  const { error } = await db.rpc("set_global_import_list_status", { p_list_id: listId, p_status: status });
  if (error) return { ok: false, message: error.code === "PGRST202" || error.code === "42883" ? "طبّق Migration 0126 لتحديث حالة القائمة." : "تعذر تحديث حالة القائمة." };
  revalidatePath("/admin/dropshipping/products");
  revalidatePath("/admin/dropshipping/products/new");
  return { ok: true, message: status === "archived" ? "أُرشفت القائمة؛ بقيت المنتجات وسجل الاستيراد محفوظين." : "أُعيد تفعيل القائمة." };
}

export async function removeGlobalProductFromImportList(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const listId = text(form, "list_id", 40);
  const productId = text(form, "product_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(listId) || !/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "معرّف القائمة أو المنتج غير صالح." };
  const { error } = await db.rpc("unlink_global_product_from_import_list", { p_list_id: listId, p_product_id: productId });
  if (error) return { ok: false, message: "تعذر حذف المنتج من القائمة المحددة." };
  revalidatePath("/admin/dropshipping/products");
  return { ok: true, message: "أُزيل المنتج من القائمة المحددة فقط." };
}

export async function moveGlobalProductBetweenImportLists(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const fromListId = text(form, "from_list_id", 40);
  const toListId = text(form, "to_list_id", 40);
  const productId = text(form, "product_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(fromListId) || !/^[0-9a-f-]{36}$/i.test(toListId)
    || !/^[0-9a-f-]{36}$/i.test(productId) || fromListId === toListId) {
    return { ok: false, message: "اختر قائمة مختلفة ومعرّف منتج صالحًا." };
  }
  const { error } = await db.rpc("move_global_product_between_import_lists", {
    p_product_id: productId, p_from_list_id: fromListId, p_to_list_id: toListId,
  });
  if (error) return { ok: false, message: "تعذر نقل المنتج. لم تتغير بيانات المنتج أو قوائم أخرى." };
  revalidatePath("/admin/dropshipping/products");
  return { ok: true, message: "نُقل المنتج بين القائمتين مع الحفاظ على سجل المنتج." };
}

export async function setGlobalProductStatus(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const productId = text(form, "product_id", 40);
  const status = text(form, "status", 20);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "معرّف المنتج غير صالح." };
  if (status === "published") {
    const { data: source, error: translationError } = await db.from("global_product_sources")
      .select("translation_status").eq("product_id", productId).maybeSingle();
    if (translationError) {
      return { ok: false, message: "تعذر التحقق من حالة التعريب. لم يتم نشر المنتج." };
    }
    if (source?.translation_status !== "complete") {
      try {
        const result = await translateGlobalProductRow(db, productId);
        if (result.status !== "complete") {
          const message = result.status === "failed"
            ? "تعذرت الترجمة الآلية للمنتج. تحقق من إعداد DeepL ثم أعد محاولة النشر."
            : "تعذر اكتمال الترجمة الآلية قبل النشر. راجع بيانات المصدر وحاول النشر مجددًا.";
          return { ok: false, message };
        }
      } catch (error) {
        console.error("matjark_global_product_publish_translation", JSON.stringify({
          operation: "auto_translate_before_publish",
          code: error instanceof Error ? error.message.slice(0, 80) : "TRANSLATION_FAILED",
        }));
        return { ok: false, message: "تعذر إكمال ترجمة المنتج آليًا قبل النشر. لم يتم نشره." };
      }
    }
    const { data: translatedSource, error: translatedSourceError } = await db.from("global_product_sources")
      .select("translation_status").eq("product_id", productId).maybeSingle();
    if (translatedSourceError || translatedSource?.translation_status !== "complete") {
      return { ok: false, message: "لم تكتمل ترجمة الاسم والوصف والخيارات والمواصفات العربية. لم يتم النشر." };
    }
  }
  const { error } = await db.rpc("set_global_product_status", { p_product_id: productId, p_status: status });
  if (error) return { ok: false, message: status === "published" ? "تعذر النشر؛ تحقق من المخزون والصلاحيات وحالة المصدر." : "تعذر تحديث حالة المنتج." };
  const { data: product } = await db.from("products").select("slug").eq("id", productId).maybeSingle();
  revalidatePath("/admin/dropshipping/products"); revalidatePath("/admin/dropshipping/stores");
  revalidatePath("/api/global-products"); revalidatePath("/api/global-stores");
  if (product?.slug) revalidatePath(`/api/global-products/${encodeURIComponent(product.slug)}`);
  return { ok: true, message: "تم تحديث حالة المنتج العالمي." };
}

export async function setGlobalCategoryStoreStatus(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/stores");
  const storeId = text(form, "store_id", 40);
  const status = text(form, "status", 20);
  if (!/^[0-9a-f-]{36}$/i.test(storeId) || !["active", "paused", "archived"].includes(status)) {
    return { ok: false, message: "معرّف المتجر أو حالته غير صالحين." };
  }
  const { error } = await db.rpc("set_global_category_store_status", { p_store_id: storeId, p_status: status });
  if (error) return { ok: false, message: "تعذر تحديث حالة متجر المنتجات العالمية. تحقق من Migration 0117 وصلاحية إدارة الكتالوج." };
  revalidatePath("/admin/dropshipping/stores");
  revalidatePath(`/admin/dropshipping/stores/${storeId}`);
  revalidatePath("/api/global-stores");
  revalidatePath("/api/global-products");
  return { ok: true, message: "تم تحديث حالة متجر التصنيف العالمي." };
}

export async function updateGlobalProductPresentation(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const productId = text(form, "product_id", 40);
  const { data: previousProduct } = await db
    .from("products")
    .select("slug,global_store_id")
    .eq("id", productId)
    .maybeSingle();
  const nameAr = text(form, "name_ar", 160);
  const nameEn = text(form, "name_en", 160);
  const descriptionAr = text(form, "description_ar", 12000);
  const descriptionEn = text(form, "description_en", 12000);
  const categoryId = text(form, "category_id", 40);
  const imageUrls = text(form, "images", 24000).split(/\r?\n|,/).map(value => value.trim()).filter(Boolean);
  const rawDiscountPrice = text(form, "discount_price", 40);
  const etaMin = Number(text(form, "eta_days_min", 4));
  const etaMax = Number(text(form, "eta_days_max", 4));
  let variantNames: Array<{ id: string; name: { ar: string; en: string } }> = [];
  let localizedPayload: Record<string, unknown> = {};
  if (!/^[0-9a-f-]{36}$/i.test(productId) || nameAr.length < 2 || !nameEn
    || !/^[0-9a-f-]{36}$/i.test(categoryId) || imageUrls.length < 1 || imageUrls.length > 12
    || !Number.isInteger(etaMin) || !Number.isInteger(etaMax) || etaMin < 0 || etaMax < etaMin) {
    return { ok: false, message: "أكمل الاسم والتصنيف والصور ومدة التوصيل ببيانات صالحة." };
  }
  try {
    const rawVariants = text(form, "variant_names_json", 24000);
    const rawLocalized = text(form, "localized_payload_json", 64000);
    if (rawVariants) {
      const parsed: unknown = JSON.parse(rawVariants);
      if (!Array.isArray(parsed) || parsed.length > 100) return { ok: false, message: "قائمة خيارات المنتج غير صالحة؛ أعد تحميل الصفحة." };
      variantNames = parsed.map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("INVALID_VARIANT_NAMES");
        const row = entry as Record<string, unknown>;
        const name = row.name && typeof row.name === "object" && !Array.isArray(row.name) ? row.name as Record<string, unknown> : {};
        const id = String(row.id ?? "");
        const ar = String(name.ar ?? "").trim().slice(0, 120);
        const en = String(name.en ?? "").trim().slice(0, 120);
        if (!/^[0-9a-f-]{36}$/i.test(id) || !ar || !en) throw new Error("INVALID_VARIANT_NAMES");
        return { id, name: { ar, en } };
      });
    }
    if (rawLocalized) {
      const parsed: unknown = JSON.parse(rawLocalized);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("INVALID_LOCALIZED_PAYLOAD");
      localizedPayload = parsed as Record<string, unknown>;
    }
    const localizedSpecifications = Array.isArray(localizedPayload.specifications) ? localizedPayload.specifications : [];
    const specificationsComplete = localizedSpecifications.every(item => {
      const row = item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
      const originalName = String(row.source_name ?? row.name ?? "");
      const originalValue = String(row.source_value ?? row.value ?? "");
      return (!originalName && !originalValue) || (hasArabicText(String(row.name_ar ?? "")) && hasArabicText(String(row.value_ar ?? "")));
    });
    const translationStatus = hasArabicText(nameAr)
      && (!descriptionEn || hasArabicText(descriptionAr))
      && variantNames.every(variant => hasArabicText(variant.name.ar))
      && specificationsComplete
      ? "complete" : "needs_review";
    const salePrice = decimal(text(form, "sale_price", 40), "SALE_PRICE");
    const parsedDiscountPrice = rawDiscountPrice ? decimal(rawDiscountPrice, "DISCOUNT_PRICE") : null;
    const discountPrice = parsedDiscountPrice && Number(parsedDiscountPrice) > 0 ? parsedDiscountPrice : null;
    const { error } = await db.rpc("update_global_product_presentation_with_localization", {
      p_product_id: productId,
      p_name: { ar: nameAr, en: nameEn },
      p_description: { ar: descriptionAr, en: descriptionEn },
      p_category_id: categoryId,
      p_images: imageUrls,
      p_sale_price: salePrice,
      p_discount_price: discountPrice,
      p_eta_min: etaMin,
      p_eta_max: etaMax,
      p_return_policy: { ar: text(form, "return_policy_ar", 1000), en: text(form, "return_policy_en", 1000) },
      p_variant_names: variantNames,
      p_localized_payload: localizedPayload,
      p_translation_status: translationStatus,
    });
    if (error) {
      console.error("matjark_global_product_presentation", JSON.stringify({
        operation: "update_global_product_presentation",
        dbCode: error.code,
      }));
      const databaseMessage = error.message ?? "";
      const message = error.code === "23514"
        ? databaseMessage.includes("below landed cost")
          ? "لا يمكن أن يقل سعر البيع أو الخصم عن التكلفة الواصلة دون اعتماد خسارة مسجل."
          : databaseMessage.includes("category")
            ? "التصنيف المحدد غير نشط أو غير متاح؛ اختر تصنيفًا نشطًا."
            : "رفضت قاعدة البيانات بيانات العرض بسبب قيد للمنتج أو السعر."
        : error.code === "22023"
          ? "بيانات العرض غير صالحة؛ تحقق من الاسم والتصنيف والصور والأسعار ومدد التوصيل."
          : error.code === "23503"
            ? "المنتج أو التصنيف لم يعد موجودًا؛ أعد تحميل الصفحة واختر تصنيفًا نشطًا."
            : error.code === "42501"
              ? "لا تملك صلاحية تعديل المنتجات العالمية."
              : error.code === "PGRST202"
              ? "قاعدة Control لا تعرض دالة تحديث المنتج في مخطط PostgREST. Migration 0151 من Control تعيد الدالتين وتحدّث المخطط."
              : error.code === "42883"
                ? "قاعدة Control تفتقد دالة العرض الأساسية التي تستدعيها ترجمة المنتج. Migration 0151 من Control تعيد الدالتين وتحدّث المخطط."
                : `تعذر تحديث بيانات العرض (رمز قاعدة البيانات ${error.code}). لم تُحفظ التغييرات.`;
      return { ok: false, message };
    }
    const { data: product } = await db.from("products").select("slug").eq("id", productId).maybeSingle();
    revalidatePath("/admin/dropshipping/products");
    revalidatePath(`/admin/dropshipping/products/${productId}`);
    if (previousProduct?.global_store_id) {
      revalidatePath(`/admin/dropshipping/stores/${previousProduct.global_store_id}`);
    }
    revalidatePath("/admin/dropshipping/stores");
    revalidatePath("/api/global-products");
    revalidatePath("/api/global-stores");
    if (product?.slug) revalidatePath(`/api/global-products/${encodeURIComponent(product.slug)}`);
    return { ok: true, message: "تم تحديث بيانات العرض وحفظ نسخة جديدة من السعر. تكلفة المورد لم تتغير." };
  } catch {
    return { ok: false, message: "تحقق من سعر البيع والخصم وبيانات العرض والخيارات المترجمة." };
  }
}

type JsonRecord = Record<string, unknown>;

function asJsonRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function fieldText(value: unknown, key: string) {
  const candidate = asJsonRecord(value)[key];
  return typeof candidate === "string" ? candidate.trim() : "";
}

function hasArabicText(value: string) {
  return /[\u0600-\u06ff]/u.test(value);
}

function originalSourceText(value: unknown, fallback: string) {
  return fieldText(value, "source") || fieldText(value, "en") || fallback;
}

function sourceSpecifications(value: unknown) {
  const record = asJsonRecord(value);
  const raw = record.product_specs ?? record.product_specification ?? record.specifications
    ?? record.attributes ?? record.product_attributes ?? record.product_properties;
  const rows = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && !Array.isArray(raw)
      ? Object.entries(raw as JsonRecord).map(([name, val]) => ({ name, value: val }))
      : [];
  return rows.flatMap(item => {
    const row = asJsonRecord(item);
    const name = String(row.name ?? row.attr_name ?? row.attribute_name ?? row.property_name ?? row.key ?? row.label ?? "").trim();
    const val = row.value ?? row.attr_value ?? row.attribute_value ?? row.property_value ?? row.val;
    const valueText = typeof val === "string" || typeof val === "number" ? String(val).trim() : "";
    return name && valueText ? [{ source_name: name.slice(0, 300), source_value: valueText.slice(0, 2000), name_ar: "", value_ar: "" }] : [];
  }).slice(0, 100);
}

async function translateGlobalProductRow(db: Awaited<ReturnType<typeof requireAdminPermission>>["db"], productId: string) {
  const { data: claimed, error: claimError } = await db.rpc("claim_global_product_translation", { p_product_id: productId });
  if (claimError) throw new Error(claimError.code === "PGRST202" || claimError.code === "42883" ? "TRANSLATION_MIGRATION_REQUIRED" : "TRANSLATION_CLAIM_FAILED");
  const row = Array.isArray(claimed) ? claimed[0] : claimed;
  if (!row || typeof row !== "object") return { status: "skipped" as const };
  const claimedData = row as JsonRecord;
  const productIdFromDb = String(claimedData.product_id ?? "");
  if (productIdFromDb !== productId) throw new Error("TRANSLATION_CLAIM_INVALID");

  const currentName = asJsonRecord(claimedData.name);
  const currentDescription = asJsonRecord(claimedData.description);
  const originalName = originalSourceText(claimedData.original_name, fieldText(currentName, "en") || fieldText(currentName, "ar"));
  const originalDescription = originalSourceText(claimedData.original_description, fieldText(currentDescription, "en"));
  const keepNameAr = hasArabicText(fieldText(currentName, "ar"));
  const keepDescriptionAr = hasArabicText(fieldText(currentDescription, "ar"));

  const { data: productVariants, error: variantsError } = await db.from("product_variants")
    .select("id,name").eq("product_id", productId).order("sort_order");
  if (variantsError) throw new Error("TRANSLATION_VARIANTS_READ_FAILED");
  const sourceVariantRows = Array.isArray(claimedData.source_variants) ? claimedData.source_variants : [];
  const variantInputs = (productVariants ?? []).map((variant, index) => {
    const source = asJsonRecord(sourceVariantRows[index]);
    const sourceName = fieldText(source.name, "en") || fieldText(variant.name, "en") || fieldText(variant.name, "ar");
    return { id: variant.id, sourceName, current: asJsonRecord(variant.name), currentAr: fieldText(variant.name, "ar") };
  });
  const localPayload = asJsonRecord(claimedData.localized_payload);
  const priorSpecs = Array.isArray(localPayload.specifications)
    ? localPayload.specifications.flatMap(item => {
      const spec = asJsonRecord(item);
      const sourceName = String(spec.source_name ?? spec.name ?? "").trim();
      const sourceValue = String(spec.source_value ?? spec.value ?? "").trim();
      return sourceName && sourceValue ? [{
        source_name: sourceName,
        source_value: sourceValue,
        name_ar: String(spec.name_ar ?? "").trim(),
        value_ar: String(spec.value_ar ?? "").trim(),
      }] : [];
    })
    : [];
  const productPayload = asJsonRecord(claimedData.original_payload);
  const rawProduct = asJsonRecord(productPayload.product);
  const specifications = priorSpecs.length ? priorSpecs : sourceSpecifications(rawProduct);
  const needsTranslation = !keepNameAr
    || (Boolean(originalDescription) && !keepDescriptionAr)
    || variantInputs.some(variant => !hasArabicText(variant.currentAr))
    || specifications.some(spec => !hasArabicText(spec.name_ar) || !hasArabicText(spec.value_ar));

  const unchangedVariantNames = variantInputs.map(variant => ({
    id: variant.id,
    name: { ...variant.current, ar: variant.currentAr || variant.sourceName || "خيار", en: fieldText(variant.current, "en") || variant.sourceName || "Option" },
  }));
  if (!needsTranslation) {
    const { error } = await db.rpc("save_global_product_translation", {
      p_product_id: productId,
      p_name: currentName,
      p_description: currentDescription,
      p_variant_names: unchangedVariantNames,
      p_localized_payload: localPayload,
      p_status: "complete",
      p_error_code: null,
    });
    if (error) throw new Error("TRANSLATION_SAVE_FAILED");
    return { status: "complete" as const };
  }

  try {
    const translation = await translateProductContent({
      title: originalName,
      description: originalDescription,
      variants: variantInputs.map(variant => ({ id: variant.id, name: variant.sourceName })),
      specifications: specifications.map(spec => ({ name: spec.source_name, value: spec.source_value })),
    });
    const translatedVariants = variantInputs.map((variant, index) => ({
      id: variant.id,
      name: {
        ...variant.current,
        ar: hasArabicText(variant.currentAr) ? variant.currentAr : translation.variants[index]?.name || variant.sourceName || "خيار",
        en: fieldText(variant.current, "en") || variant.sourceName || "Option",
      },
    }));
    const translatedSpecifications = specifications.map((spec, index) => ({
      ...spec,
      name_ar: hasArabicText(spec.name_ar) ? spec.name_ar : translation.specifications[index]?.name_ar ?? spec.source_name,
      value_ar: hasArabicText(spec.value_ar) ? spec.value_ar : translation.specifications[index]?.value_ar ?? spec.source_value,
    }));
    const nextName = {
      ...currentName,
      ar: keepNameAr ? fieldText(currentName, "ar") : translation.title,
      en: fieldText(currentName, "en") || originalName,
    };
    const nextDescription = {
      ...currentDescription,
      ar: keepDescriptionAr ? fieldText(currentDescription, "ar") : translation.description,
      en: fieldText(currentDescription, "en") || originalDescription,
    };
    const complete = hasArabicText(String(nextName.ar ?? ""))
      && (!originalDescription || hasArabicText(String(nextDescription.ar ?? "")))
      && translatedVariants.every(variant => hasArabicText(String(variant.name.ar ?? "")))
      && translatedSpecifications.every(spec => hasArabicText(spec.name_ar) && hasArabicText(spec.value_ar));
    const nextPayload = {
      ...localPayload,
      provider: "deepl",
      source_language: translation.detectedLanguages,
      specifications: translatedSpecifications,
      translated_at: new Date().toISOString(),
    };
    const { error } = await db.rpc("save_global_product_translation", {
      p_product_id: productId,
      p_name: nextName,
      p_description: nextDescription,
      p_variant_names: translatedVariants,
      p_localized_payload: nextPayload,
      p_status: complete ? "complete" : "partial",
      p_error_code: null,
    });
    if (error) throw new Error("TRANSLATION_SAVE_FAILED");
    return { status: complete ? "complete" as const : "partial" as const };
  } catch (error) {
    const code = error instanceof ProductTranslationError ? error.code : error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : "TRANSLATION_FAILED";
    const { error: saveError } = await db.rpc("save_global_product_translation", {
      p_product_id: productId,
      p_name: { ...currentName, ar: fieldText(currentName, "ar") || fieldText(currentName, "en") || originalName, en: fieldText(currentName, "en") || originalName },
      p_description: { ...currentDescription, ar: fieldText(currentDescription, "ar") || fieldText(currentDescription, "en") || originalDescription, en: fieldText(currentDescription, "en") || originalDescription },
      p_variant_names: unchangedVariantNames,
      p_localized_payload: localPayload,
      p_status: "failed",
      p_error_code: code,
    });
    if (saveError) throw new Error("TRANSLATION_SAVE_FAILED");
    return { status: "failed" as const, errorCode: code };
  }
}

export async function translateLegacyGlobalProductsBatch(mode: "pending" | "failed" = "pending") {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/localization");
  const allowedStatuses = mode === "failed" ? ["failed"] : ["needs_review", "pending", "partial"];
  const { data: rows, error } = await db.from("global_product_sources").select("product_id")
    .in("translation_status", allowedStatuses).order("created_at", { ascending: true }).limit(2);
  if (error) return { ok: false, message: "تعذر تحميل دفعة الترجمة. تحقق من Migration 0126 وصلاحية الكتالوج.", processed: 0, complete: 0, partial: 0, failed: 0 };
  let complete = 0;
  let partial = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of rows ?? []) {
    try {
      const result = await translateGlobalProductRow(db, row.product_id);
      if (result.status === "complete") complete += 1;
      else if (result.status === "partial") partial += 1;
      else if (result.status === "failed") failed += 1;
      else skipped += 1;
    } catch (failure) {
      const errorCode = failure instanceof Error && /^[A-Z0-9_]{1,80}$/.test(failure.message) ? failure.message : "TRANSLATION_BATCH_FAILED";
      const { error: releaseError } = await db.rpc("fail_global_product_translation_claim", { p_product_id: row.product_id, p_error_code: errorCode });
      if (releaseError) console.error("matjark_global_product_translation", JSON.stringify({ operation: "release_failed_claim", dbCode: releaseError.code ?? "UNKNOWN" }));
      console.error("matjark_global_product_translation", JSON.stringify({ operation: "legacy_batch", dbCode: errorCode }));
      failed += 1;
    }
  }
  revalidatePath("/admin/dropshipping/localization");
  revalidatePath("/admin/dropshipping/products");
  return { ok: true, message: rows?.length ? `انتهت الدفعة: ${complete} مكتمل، ${partial} جزئي، ${failed} فشل، ${skipped} تخطٍ.` : "لا توجد منتجات إضافية في هذه الدفعة.", processed: rows?.length ?? 0, complete, partial, failed };
}

export async function translateLegacyGlobalProduct(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/localization");
  const productId = text(form, "product_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "معرّف المنتج غير صالح." };
  try {
    const result = await translateGlobalProductRow(db, productId);
    revalidatePath("/admin/dropshipping/localization");
    revalidatePath(`/admin/dropshipping/products/${productId}`);
    return { ok: result.status !== "failed", message: result.status === "complete" ? "اكتملت الترجمة مع الحفاظ على الحقول العربية الموجودة." : result.status === "partial" ? "حُفظت ترجمة جزئية؛ أعد المحاولة بعد معالجة الحقول المتبقية." : result.status === "failed" ? "تعذرت الترجمة؛ بقي الأصل محفوظًا ويمكن إعادة المحاولة." : "المنتج يجري ترجمته حاليًا أو اكتملت ترجمته." };
  } catch (error) {
    const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : "TRANSLATION_FAILED";
    const { error: releaseError } = await db.rpc("fail_global_product_translation_claim", { p_product_id: productId, p_error_code: code });
    if (releaseError) console.error("matjark_global_product_translation", JSON.stringify({ operation: "release_failed_claim", dbCode: releaseError.code ?? "UNKNOWN" }));
    return { ok: false, message: code === "TRANSLATION_MIGRATION_REQUIRED" ? "طبّق Migration 0126 أولًا." : "تعذر ترجمة المنتج. لم تُحذف بيانات المصدر." };
  }
}

export async function saveProductTranslationSettings(form: FormData) {
  const { user } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/localization");
  const admin = createAdminClient();
  const key = text(form, "deepl_auth_key", 512);
  const endpoint = text(form, "endpoint", 200);
  if (!admin) return { ok: false, message: "خدمة إعدادات الترجمة الآمنة غير متاحة." };
  if (key.length < 8 || /[\r\n\u0000]/u.test(key)
    || !["https://api.deepl.com/v2/translate", "https://api-free.deepl.com/v2/translate"].includes(endpoint)) {
    return { ok: false, message: "أدخل مفتاح DeepL صالحًا واختر نقطة نهاية معتمدة." };
  }
  try {
    const ciphertext = encryptProviderSecret(key);
    if (!ciphertext) return { ok: false, message: "لم يُحفظ المفتاح لأنه فارغ." };
    const { error } = await admin.from("global_translation_settings").upsert({
      id: "product_localization",
      ciphertext: `\\x${ciphertext.toString("hex")}`,
      endpoint,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error) {
      console.error("matjark_product_translation_settings", JSON.stringify({ operation: "save_settings", dbCode: error.code ?? "UNKNOWN" }));
      return { ok: false, message: error.code === "42P01" || error.code === "PGRST205" ? "طبّق Migration 0126 قبل حفظ بيانات مزود الترجمة." : "تعذر حفظ بيانات الترجمة المشفرة." };
    }
    revalidatePath("/admin/dropshipping/localization");
    return { ok: true, message: "حُفظ مفتاح DeepL مشفرًا على الخادم. لن يظهر المفتاح مرة أخرى في الواجهة." };
  } catch (error) {
    const code = error instanceof Error && /^DROPSHIPPING_ENCRYPTION_KEY_[A-Z]+$/.test(error.message) ? error.message : "TRANSLATION_SETTINGS_SAVE_FAILED";
    return { ok: false, message: code === "DROPSHIPPING_ENCRYPTION_KEY_MISSING" || code === "DROPSHIPPING_ENCRYPTION_KEY_INVALID" ? "لا يمكن حفظ المفتاح قبل ضبط مفتاح تشفير التكاملات على الخادم." : "تعذر حفظ إعدادات الترجمة المشفرة." };
  }
}

export async function removeProductTranslationSettings() {
  await requireAdminPermission("catalog.manage", "/admin/dropshipping/localization");
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة إعدادات الترجمة الآمنة غير متاحة." };
  const { error } = await admin.from("global_translation_settings").delete().eq("id", "product_localization");
  if (error) return { ok: false, message: "تعذر حذف مفتاح DeepL المخزن. إعداد البيئة يبقى متاحًا كبديل." };
  revalidatePath("/admin/dropshipping/localization");
  return { ok: true, message: "حُذف المفتاح المشفر من قاعدة البيانات. سيُستخدم مفتاح البيئة إن كان مضبوطًا." };
}

export async function updateGlobalProductSupplyCosts(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const productId = text(form, "product_id", 40);
  const shippingRaw = text(form, "international_shipping_cost", 40);
  const fxRaw = text(form, "fx_rate", 40);
  const profitRaw = text(form, "profit_percent", 40);
  const saleRaw = text(form, "sale_price", 40);
  const priceMode = text(form, "price_mode", 20);
  if (!/^[0-9a-f-]{36}$/i.test(productId)
    || !/^(?:\d{1,10}(?:\.\d{1,4})?|\.\d{1,4})$/.test(shippingRaw)
    || !/^(?:\d{1,10}(?:\.\d{1,8})?|\.\d{1,8})$/.test(fxRaw)
    || !/^-?(?:\d{1,6}(?:\.\d{1,4})?|\.\d{1,4})$/.test(profitRaw)
    || !/^(?:\d{1,10}(?:\.\d{1,2})?|\.\d{1,2})$/.test(saleRaw)
    || !["margin", "sale_price"].includes(priceMode)
    || Number(shippingRaw) < 0 || Number(fxRaw) <= 0 || Number(saleRaw) <= 0
    || Number(profitRaw) <= -100 || Number(profitRaw) > 9999.9999) {
    return { ok: false, message: "تحقق من الشحن وسعر الصرف ونسبة الربح وسعر البيع." };
  }

  const { error } = await db.rpc("update_global_product_pricing_and_supply_costs", {
    p_product_id: productId,
    p_shipping_cost: decimal(shippingRaw, "INTERNATIONAL_SHIPPING"),
    p_fx_rate: decimal(fxRaw, "FX_RATE"),
    p_profit_percent: profitRaw,
    p_sale_price: decimal(saleRaw, "SALE_PRICE"),
    p_price_mode: priceMode,
  });
  if (error) {
    console.error("matjark_global_product_supply_costs", JSON.stringify({
      operation: "update_global_product_supply_costs",
      dbCode: error.code,
    }));
    const message = error.code === "23514"
      ? error.message.includes("loss")
        ? "سعر البيع أقل من التكلفة الواصلة ولا يوجد اعتماد خسارة لهذا المنتج."
        : "التكلفة أو سعر البيع لا يناسب أحد خيارات المنتج؛ راجع السعر والربح."
      : error.code === "22023"
        ? "تعذر التعديل لأن قيم التكلفة أو الربح أو سعر البيع غير صالحة."
        : error.code === "42501"
          ? "لا تملك صلاحية تعديل تكاليف التوريد."
          : error.code === "PGRST202" || error.code === "42883"
            ? "ميزة تعديل السعر والتكلفة غير متاحة في قاعدة البيانات؛ يلزم تطبيق Migration 0124."
            : `تعذر حفظ تكاليف التوريد (رمز قاعدة البيانات ${error.code}). لم تُحفظ التغييرات.`;
    return { ok: false, message };
  }

  const { data: product } = await db.from("products").select("slug").eq("id", productId).maybeSingle();
  revalidatePath("/admin/dropshipping/products");
  revalidatePath(`/admin/dropshipping/products/${productId}`);
  revalidatePath("/admin/dropshipping/stores");
  revalidatePath("/api/global-products");
  revalidatePath("/api/global-stores");
  if (product?.slug) revalidatePath(`/api/global-products/${encodeURIComponent(product.slug)}`);
  return { ok: true, message: "تم تحديث التكلفة الواصلة وسعر البيع والربح لجميع الخيارات وحفظ سجل جديد للسعر." };
}

export async function syncGlobalSupplierPrice(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const productId = text(form, "product_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) {
    return { ok: false, message: "معرّف المنتج غير صالح." };
  }

  const { data: source, error: sourceError } = await db
    .from("global_product_sources")
    .select("provider_id,external_product_id,source_variants")
    .eq("product_id", productId)
    .maybeSingle();
  if (sourceError || !source) {
    return { ok: false, message: "تعذر تحميل مصدر المنتج للمزامنة." };
  }
  if (source.provider_id !== "cj") {
    return { ok: false, message: "المزامنة التلقائية للسعر متاحة حاليًا للمورد المتصل رسميًا عبر CJ فقط." };
  }

  try {
    const stored = await readCjCredentials();
    if (!stored) throw new Error("CJ_CREDENTIALS_MISSING");
    const auth = await ensureCjAccessToken(stored);
    const verifiedProduct = await getCjProduct(auth.token, source.external_product_id);
    if (auth.changed) await persistCjCredentials(auth.credentials);
    if (String(verifiedProduct.pid ?? "") !== source.external_product_id
      || !Array.isArray(verifiedProduct.variants)
      || !verifiedProduct.variants.length) {
      throw new Error("CJ_SOURCE_PRODUCT_CHANGED");
    }

    const sourceVariants = Array.isArray(source.source_variants) ? source.source_variants : [];
    const cjVariants = new Map(
      verifiedProduct.variants
        .flatMap(variant => variant.vid ? [[String(variant.vid), variant] as const] : []),
    );
    const variantCosts: Array<{ external_variant_id: string; supplier_cost: string }> = [];
    let lowestCost: number | null = null;
    for (const sourceVariantValue of sourceVariants) {
      const sourceVariant = sourceVariantValue && typeof sourceVariantValue === "object"
        ? sourceVariantValue as Record<string, unknown>
        : null;
      const externalVariantId = String(sourceVariant?.source_variant_id ?? "").trim();
      const cjVariant = cjVariants.get(externalVariantId);
      if (!externalVariantId || !cjVariant) continue;
      const supplierCost = Number(cjVariant.variantSellPrice);
      if (!Number.isFinite(supplierCost) || supplierCost < 0) continue;
      lowestCost = lowestCost === null ? supplierCost : Math.min(lowestCost, supplierCost);
      variantCosts.push({
        external_variant_id: externalVariantId,
        supplier_cost: supplierCost.toFixed(8),
      });
    }
    if (!variantCosts.length || lowestCost === null) {
      throw new Error("CJ_SOURCE_VARIANTS_CHANGED");
    }

    const { error } = await db.rpc("sync_global_supplier_prices", {
      p_product_id: productId,
      p_supplier_cost: lowestCost.toFixed(8),
      p_variant_supplier_costs: variantCosts,
    });
    if (error) {
      console.error("matjark_supplier_price_sync", JSON.stringify({
        operation: "sync_global_supplier_price",
        provider: "cj",
        dbCode: error.code,
      }));
      return {
        ok: false,
        message: error.code === "23514"
          ? "تغير سعر المورد لكن نسبة الربح الحالية تجعل البيع أقل من التكلفة. راجع نسبة الربح أو اعتمد الخسارة بقرار موثق."
          : error.code === "PGRST202"
            ? "Migration 0125 غير مطبقة؛ يلزم تطبيق مزامنة سعر المورد أولًا."
            : "تعذر حفظ مزامنة سعر المورد في قاعدة البيانات.",
      };
    }

    revalidatePath("/admin/dropshipping/products");
    revalidatePath(`/admin/dropshipping/products/${productId}`);
    revalidatePath("/admin/dropshipping/stores");
    revalidatePath("/api/global-products");
    revalidatePath("/api/global-stores");
    return { ok: true, message: "تغيرت تكلفة المورد في المتجر، وأُعيد حساب سعر البيع مع الحفاظ على نسبة الربح المضافة." };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "CJ_CREDENTIALS_MISSING") {
      return { ok: false, message: "بيانات CJ غير محفوظة. اختبر اتصال المورد أولًا." };
    }
    if (code === "CJ_SOURCE_VARIANTS_CHANGED") {
      return { ok: false, message: "تغيرت خيارات المنتج لدى CJ ولم تُطابق النسخة المستوردة؛ راجع الخيارات وأعد الاستيراد." };
    }
    if (code === "CJ_SOURCE_PRODUCT_CHANGED") {
      return { ok: false, message: "لم تعد بيانات المنتج المصدر متاحة لدى CJ أو تغير معرّف المنتج." };
    }
    return { ok: false, message: "تعذر مزامنة سعر المورد من CJ الآن." };
  }
}

export async function reviewGlobalPurchase(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const id = text(form, "fulfillment_id", 40);
  const approve = text(form, "decision", 20) === "approve";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "معرّف التوريد غير صالح." };
  const { data: fulfillment, error: lookupError } = await db.from("global_fulfillments")
    .select("provider_id").eq("id", id).maybeSingle();
  if (lookupError || !fulfillment) return { ok: false, message: "تعذر التحقق من منصة التوريد قبل الاعتماد." };
  const { error } = await db.rpc("review_global_purchase", { p_fulfillment_id: id, p_approve: approve, p_note: text(form, "note", 500) });
  if (error) return { ok: false, message: error.message.includes("Supplier purchase has already") ? "تم اعتماد شراء المورد أو بدؤه. استخدم مسار الإرجاع والتسوية بدل إلغاء الطلب." : "تعذر تحديث قرار الشراء؛ قد تكون حالة الطلب أو التوريد تغيرت." };
  if (approve && fulfillment.provider_id === "cj") {
    const submission = await submitApprovedCjSupplierOrder(db, id);
    revalidatePath("/admin/dropshipping/orders"); revalidatePath("/orders");
    return submission.ok
      ? { ok: true, message: submission.message }
      : { ok: false, message: `تم حفظ الاعتماد، لكن تعذر إنشاء طلب CJ غير المدفوع: ${submission.message} يمكنك إعادة المحاولة من سجل التوريد.` };
  }
  revalidatePath("/admin/dropshipping/orders"); revalidatePath("/orders");
  return { ok: true, message: approve ? "اعتمد الشراء اليدوي. منصة التوريد هذه لا تملك حاليًا API شراء رسميًا متصلًا." : "أُلغي طلب التوريد وأعيد المخزون. إذا كان العميل قد دفع، سجّل الاسترداد من لوحة المدفوعات." };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function cjOrderFailureMessage(error: unknown) {
  if (error instanceof CjApiError) {
    if (error.kind === "credentials") return "بيانات اتصال CJ غير صالحة أو منتهية.";
    if (error.kind === "permission") return "حساب CJ لا يملك صلاحية إنشاء الطلب غير المدفوع.";
    if (error.kind === "rate_limit") return "تجاوزت طلبات CJ الحد المسموح؛ أعد المحاولة لاحقًا.";
    if (error.kind === "network") return "انقطع الاتصال بـCJ؛ أعد المحاولة، وسيُستخدم رقم الطلب الثابت لمنع التكرار.";
    return "رفض CJ إنشاء الطلب. راجع المنتجات والشحن والإعدادات لدى CJ.";
  }
  if (error instanceof Error && error.message.startsWith("CJ_")) return "تعذر تجهيز الطلب من بيانات المنتج أو عنوان التوصيل. راجع مصدر المنتج وبيانات العنوان.";
  return "تعذر الاتصال الآمن بـCJ أو تسجيل نتيجة الطلب.";
}

async function submitApprovedCjSupplierOrder(db: Awaited<ReturnType<typeof requireAdminPermission>>["db"], fulfillmentId: string) {
  const admin = createAdminClient();
  if (!admin) return { ok: false, message: "خدمة Supabase الآمنة غير متاحة." };

  const { data: fulfillment, error: fulfillmentError } = await admin.from("global_fulfillments")
    .select("id,order_id,supplier_id,provider_id,status,idempotency_key,items_snapshot,origin_country_snapshot")
    .eq("id", fulfillmentId).maybeSingle();
  if (fulfillmentError || !fulfillment) return { ok: false, message: "تعذر تحميل بيانات التوريد." };
  if (fulfillment.provider_id !== "cj" || fulfillment.status !== "purchase_approved") {
    return { ok: false, message: "هذا التوريد ليس طلب CJ معتمدًا." };
  }
  const { data: previousSubmission, error: submissionError } = await admin.from("global_supplier_order_submissions")
    .select("external_order_id").eq("fulfillment_id", fulfillmentId).maybeSingle();
  if (submissionError) return { ok: false, message: "تحقق من تطبيق Migration 0123 قبل إرسال طلب المورد." };
  if (previousSubmission) return { ok: true, message: "طلب CJ غير المدفوع مسجل مسبقًا؛ لم يُرسل طلب مكرر." };

  const [{ data: provider, error: providerError }, { data: supplier, error: supplierError }, { data: order, error: orderError }] = await Promise.all([
    admin.from("global_dropship_providers").select("integration_status").eq("id", "cj").maybeSingle(),
    admin.from("global_dropship_suppliers").select("provider_id,status").eq("id", fulfillment.supplier_id).maybeSingle(),
    admin.from("orders").select("id,customer_id,address_id").eq("id", fulfillment.order_id).maybeSingle(),
  ]);
  if (providerError || supplierError || orderError || !provider || !supplier || !order) {
    return { ok: false, message: "تعذر التحقق من اتصال CJ أو المورد أو طلب العميل." };
  }
  if (provider.integration_status !== "connected" || supplier.provider_id !== "cj" || supplier.status !== "active") {
    return { ok: false, message: "اختبر اتصال CJ وتأكد من أن المورد نشط قبل إعادة الإرسال." };
  }

  const items = Array.isArray(fulfillment.items_snapshot) ? fulfillment.items_snapshot : [];
  if (!items.length || items.length > 20) return { ok: false, message: "عدد عناصر التوريد غير صالح لطلب CJ." };
  const productIds = [...new Set(items.map(item => String(asRecord(item)?.product_id ?? "")).filter(Boolean))];
  const variantIds = [...new Set(items.map(item => String(asRecord(item)?.variant_id ?? "")).filter(Boolean))];
  if (!productIds.length) return { ok: false, message: "لا يحتوي سجل التوريد على منتجات صالحة." };

  const [{ data: sources, error: sourceError }, { data: variants, error: variantsError }, { data: address, error: addressError }, { data: profile, error: profileError }] = await Promise.all([
    admin.from("global_product_sources").select("product_id,provider_id,supplier_id,source_variants").in("product_id", productIds),
    variantIds.length
      ? admin.from("product_variants").select("id,product_id,sort_order,name").in("id", variantIds)
      : Promise.resolve({ data: [], error: null }),
    admin.from("addresses").select("user_id,line1,line2,city,country,phone").eq("id", order.address_id).eq("user_id", order.customer_id).maybeSingle(),
    admin.from("profiles").select("full_name,email,phone").eq("id", order.customer_id).maybeSingle(),
  ]);
  if (sourceError || variantsError || addressError || profileError || !address || !profile) {
    return { ok: false, message: "تعذر تحميل مصدر المنتجات أو عنوان العميل المحفوظ." };
  }

  const sourceByProduct = new Map((sources ?? []).map(source => [source.product_id, source]));
  const variantById = new Map((variants ?? []).map(variant => [variant.id, variant]));
  const orderProducts: Array<{ vid: string; quantity: number; storeLineItemId: string; variantOptions?: string }> = [];
  const logistics = new Set<string>();
  const origins = new Set<string>();
  for (const [index, itemValue] of items.entries()) {
    const item = asRecord(itemValue);
    const productId = String(item?.product_id ?? "");
    const source = sourceByProduct.get(productId);
    if (!item || !source || source.provider_id !== "cj" || source.supplier_id !== fulfillment.supplier_id) {
      return { ok: false, message: "تغير مصدر أحد المنتجات؛ لم يُرسل طلب CJ." };
    }
    const variantId = item.variant_id == null ? "" : String(item.variant_id);
    const variant = variantId ? variantById.get(variantId) : null;
    if (variantId && (!variant || variant.product_id !== productId)) {
      return { ok: false, message: "تعذر مطابقة خيار المنتج مع نسخة المورد." };
    }
    const sourceVariants = Array.isArray(source.source_variants) ? source.source_variants : [];
    const sourceVariant = asRecord(sourceVariants[variant?.sort_order ?? 0]);
    const sourceCost = asRecord(sourceVariant?.source_cost_snapshot);
    const supplierVariantId = String(sourceVariant?.source_variant_id ?? "");
    const logisticName = String(sourceCost?.shipping_quote_method ?? "").trim();
    const origin = String(sourceCost?.warehouse_country ?? sourceCost?.warehouseCountry ?? sourceVariant?.source_warehouse_country ?? "").trim().toUpperCase();
    const quantity = Number(item.quantity);
    if (!supplierVariantId || !logisticName || !/^[A-Z]{2}$/.test(origin)
      || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      return { ok: false, message: "بيانات خيار CJ أو إثبات الشحن غير مكتملة؛ لم يُرسل طلب." };
    }
    origins.add(origin);
    logistics.add(logisticName);
    const variantName = asRecord(sourceVariant?.name);
    orderProducts.push({
      vid: supplierVariantId,
      quantity,
      storeLineItemId: `${fulfillment.order_id}:${index}:${variantId || productId}`.slice(0, 125),
      ...(variantName ? { variantOptions: String(variantName.en ?? variantName.ar ?? "").slice(0, 100) } : {}),
    });
  }

  const destinationCountry = String(address.country ?? "").trim().toUpperCase();
  const countryName = destinationCountry === "EG" ? "Egypt" : "";
  const originCountry = String(fulfillment.origin_country_snapshot ?? "").trim().toUpperCase();
  if (!countryName || origins.size !== 1 || !origins.has(originCountry) || logistics.size !== 1) {
    return { ok: false, message: "بلد التوصيل أو المنشأ أو طريقة الشحن غير متوافقة؛ أرسل هذا التوريد يدويًا." };
  }

  let payload;
  try {
    payload = buildCjSupplierOrderPayload({
      orderNumber: fulfillment.idempotency_key,
      shippingCountry: countryName,
      shippingCountryCode: destinationCountry,
      shippingCity: String(address.city ?? ""),
      shippingCustomerName: String(profile.full_name ?? ""),
      shippingAddress: String(address.line1 ?? ""),
      shippingAddress2: String(address.line2 ?? ""),
      shippingPhone: String(address.phone ?? profile.phone ?? ""),
      email: String(profile.email ?? ""),
      logisticName: [...logistics][0],
      fromCountryCode: originCountry,
      products: orderProducts,
    });
  } catch (error) {
    return { ok: false, message: cjOrderFailureMessage(error) };
  }

  try {
    const credentials = await readCjCredentials();
    if (!credentials) return { ok: false, message: "لم تُحفظ بيانات اتصال CJ." };
    const auth = await ensureCjAccessToken(credentials);
    if (auth.changed) await persistCjCredentials(auth.credentials);
    const result = await createCjSupplierOrder(auth.token, payload);
    if (typeof result?.orderId !== "string" || !result.orderId.trim()
      || (result.orderNumber && result.orderNumber !== payload.orderNumber)) {
      throw new Error("CJ_ORDER_RESPONSE_INVALID");
    }
    const { error } = await db.rpc("record_global_cj_order_submission", {
      p_fulfillment_id: fulfillmentId,
      p_provider_order_reference: result.orderId,
    });
    if (error) {
      console.error("matjark_global_cj_order", JSON.stringify({ operation: "record_submission", dbCode: error.code }));
      return { ok: false, message: "أنشأ CJ الطلب غير المدفوع، لكن تعذر تسجيل رقمه. أعد المحاولة؛ رقم الطلب الثابت يمنع إنشاء نسخة أخرى." };
    }
    return { ok: true, message: `أُنشئ طلب CJ غير المدفوع (${result.orderId}). ادفعه من حساب CJ ثم سجّل الشراء والتتبع هنا.` };
  } catch (error) {
    const errorCode = error instanceof CjApiError
      ? `CJ_${error.kind.toUpperCase()}_${error.code ?? "UNKNOWN"}`
      : error instanceof Error && /^CJ_[A-Z0-9_]+$/.test(error.message) ? error.message : "CJ_ORDER_SUBMISSION_FAILED";
    console.error("matjark_global_cj_order", JSON.stringify({ operation: "create_unpaid_order", errorCode }));
    return { ok: false, message: cjOrderFailureMessage(error) };
  }
}

export async function retryGlobalSupplierOrderSubmission(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const fulfillmentId = text(form, "fulfillment_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(fulfillmentId)) return { ok: false, message: "معرّف التوريد غير صالح." };
  const result = await submitApprovedCjSupplierOrder(db, fulfillmentId);
  revalidatePath("/admin/dropshipping/orders");
  return result;
}

export async function recordManualGlobalPurchase(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const fulfillmentId = text(form, "fulfillment_id", 40);
  const externalReference = text(form, "external_purchase_reference", 180);
  const amount = text(form, "actual_cost", 40);
  const currency = text(form, "currency", 3).toUpperCase();
  const purchasedAt = text(form, "purchased_at", 40);
  const documentPath = text(form, "document_path", 500);
  const trackingUrl = text(form, "tracking_url", 1500);
  if (!/^[0-9a-f-]{36}$/i.test(fulfillmentId) || !externalReference || !purchasedAt) return { ok: false, message: "بيانات الشراء اليدوي غير مكتملة." };
  try {
    decimal(amount, "ACTUAL_COST");
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(Date.parse(purchasedAt)) || (trackingUrl && !/^https:\/\//i.test(trackingUrl))) throw new Error("INVALID_MANUAL_PURCHASE");
    const { error } = await db.rpc("record_manual_global_purchase", {
      p_fulfillment_id: fulfillmentId,
      p_external_purchase_reference: externalReference,
      p_actual_cost: amount,
      p_currency: currency,
      p_purchased_at: new Date(purchasedAt).toISOString(),
      p_document_path: documentPath || null,
      p_note: text(form, "note", 1000),
      p_tracking_number: text(form, "tracking_number", 180),
      p_tracking_url: trackingUrl,
      p_carrier_name: text(form, "carrier_name", 120),
      p_origin_country: text(form, "origin_country", 2).toUpperCase(),
      p_destination_country: text(form, "destination_country", 2).toUpperCase(),
      p_estimated_delivery_at: text(form, "estimated_delivery_at", 40) ? new Date(text(form, "estimated_delivery_at", 40)).toISOString() : null,
    });
    if (error) return { ok: false, message: "تعذر تسجيل الشراء اليدوي؛ تحقق من حالة التوريد والبيانات." };
    revalidatePath("/admin/dropshipping/orders");
    return { ok: true, message: "سُجل الشراء اليدوي وتم إنشاء سجل الشحنة الدولية." };
  } catch {
    return { ok: false, message: "تحقق من التكلفة والتاريخ والعملة ورابط التتبع." };
  }
}

export async function updateGlobalTracking(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const id = text(form, "fulfillment_id", 40);
  const status = text(form, "status", 30);
  const trackingUrl = text(form, "tracking_url", 1500);
  if (!/^[0-9a-f-]{36}$/i.test(id) || (trackingUrl && !/^https:\/\//i.test(trackingUrl))) return { ok: false, message: "بيانات الشحنة غير صالحة." };
  const { error } = await db.rpc("update_global_fulfillment_tracking", {
    p_fulfillment_id: id, p_status: status, p_tracking_number: text(form, "tracking_number", 180),
    p_tracking_url: trackingUrl, p_event_note: text(form, "description", 500),
  });
  if (error) return { ok: false, message: "تعذر حفظ تحديث الشحنة؛ تحقق من انتقال الحالة." };
  revalidatePath("/admin/dropshipping/orders"); revalidatePath("/account/orders"); revalidatePath("/orders");
  return { ok: true, message: "حُفظ تحديث الشحنة الدولية." };
}

export async function recordGlobalFinancialEntry(form: FormData) {
  const { db } = await requireAdminPermission("payments.manage", "/admin/dropshipping/orders");
  const fulfillmentId = text(form, "fulfillment_id", 40);
  const entryType = text(form, "entry_type", 32);
  const amount = text(form, "amount", 40);
  const currency = text(form, "currency", 3).toUpperCase();
  const fx = text(form, "fx_rate", 40);
  const reference = text(form, "reference", 160);
  const key = text(form, "idempotency_key", 100);
  try {
    decimal(amount, "AMOUNT"); decimal(fx, "FX");
    if (!/^[0-9a-f-]{36}$/i.test(fulfillmentId) || !/^[A-Z]{3}$/.test(currency) || !key) return { ok: false, message: "بيانات القيد المالي غير صالحة." };
    const { error } = await db.rpc("record_global_financial_entry", {
      p_fulfillment_id: fulfillmentId, p_entry_type: entryType, p_amount: amount, p_currency: currency,
      p_fx_rate: fx, p_reference: reference, p_notes: text(form, "notes", 500), p_idempotency_key: key,
    });
    if (error) return { ok: false, message: "تعذر تسجيل القيد المالي أو أن مفتاح العملية مستخدم." };
    revalidatePath("/admin/dropshipping/orders");
    return { ok: true, message: "سُجل القيد المالي في سجل التوريد." };
  } catch { return { ok: false, message: "تحقق من المبلغ وسعر الصرف." }; }
}

export async function retryGlobalJob(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping");
  const id = text(form, "job_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "معرّف المهمة غير صالح." };
  const { error } = await db.rpc("retry_global_dropshipping_job", { p_job_id: id });
  if (error) return { ok: false, message: "تعذر إعادة المهمة. قد تكون اكتملت محاولاتها أو لم تعد قابلة للإعادة." };
  revalidatePath("/admin/dropshipping");
  return { ok: true, message: "أعيدت المهمة إلى الطابور؛ سيبقى تنفيذ المورد متوقفًا حتى اعتماد قدرة API." };
}
