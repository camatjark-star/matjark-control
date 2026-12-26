"use server";

import { revalidatePath } from "next/cache";
import { requireAdminPermission } from "@/lib/auth";
import { calculateGlobalSellingPrice, type GlobalPriceRule } from "@/lib/dropshipping/pricing";
import { encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { verifyCjShippingQuote } from "@/lib/integrations/suppliers/cj/shipping-quote-proof";

function text(form: FormData, key: string, max = 500) {
  return String(form.get(key) ?? "").trim().slice(0, max);
}

function decimal(value: string, field: string, fallback?: string) {
  const raw = value || fallback || "";
  if (!/^\d+(?:\.\d{1,8})?$/.test(raw)) throw new Error(`INVALID_${field}`);
  return raw;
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

export async function saveGlobalProviderCredentials(form: FormData) {
  const { db } = await requireAdminPermission("system.manage", "/admin/dropshipping");
  const provider = text(form, "provider_id", 20);
  if (!["cj", "alibaba", "dsers"].includes(provider)) return { ok: false, message: "بيانات الربط غير متاحة لهذا الموفر." };
  let parsed: unknown;
  if (provider === "cj") {
    const apiKey = text(form, "cj_api_key", 200);
    if (apiKey.length < 8) return { ok: false, message: "أدخل مفتاح CJ API صالحًا." };
    parsed = { apiKey };
  } else {
    const raw = text(form, "credentials_json", 8000);
    try { parsed = JSON.parse(raw); } catch { return { ok: false, message: "أدخل بيانات الربط بصيغة JSON صحيحة." }; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Object.keys(parsed).length) return { ok: false, message: "بيانات الربط يجب أن تكون كائن JSON غير فارغ." };
  }
  const normalizedRaw = JSON.stringify(parsed);
  try {
    const ciphertext = encryptProviderSecret(normalizedRaw)?.toString("base64");
    if (!ciphertext) return { ok: false, message: "تعذر تشفير بيانات الربط." };
    const { error } = await db.rpc("save_global_provider_credential", { p_provider_id: provider, p_ciphertext: ciphertext });
    if (error) return { ok: false, message: "تعذر حفظ بيانات الربط المشفرة. تحقق من صلاحيات النظام ومفتاح التشفير الخادمي." };
    revalidatePath("/admin/dropshipping");
    return { ok: true, message: provider === "cj" ? "حُفظ مفتاح CJ مشفرًا. اضغط اختبار الاتصال للتحقق الفعلي من صلاحيات الحساب." : "حُفظت بيانات الربط مشفرة. الاتصال لم يُختبر بعد." };
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("DROPSHIPPING_ENCRYPTION_KEY_")
      ? "أضف مفتاح تشفير خادميًا بطول 32 بايت قبل حفظ بيانات الربط."
      : "تعذر تشفير بيانات الربط.";
    return { ok: false, message };
  }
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
  if (publicUrl && !/^https:\/\//i.test(publicUrl)) return { ok: false, message: "رابط المورد يجب أن يبدأ بـ HTTPS." };
  const { error } = await db.rpc("create_global_dropship_supplier", {
    p_provider_id: providerId, p_display_name: name, p_external_supplier_id: externalId || null,
    p_source_country: country || null, p_public_profile_url: publicUrl || null,
  });
  if (error) return { ok: false, message: error.code === "23505" ? "معرّف المورد موجود مسبقًا لهذه المنصة." : "تعذر إضافة المورد. تحقق من صلاحياتك والبيانات." };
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
  const { data: supplier } = await db.from("global_dropship_suppliers").select("id,provider_id,status").eq("id", supplierId).maybeSingle();
  const providerId = supplier?.provider_id ?? "";
  const externalProductId = text(form, "external_product_id", 200);
  const arabicName = text(form, "name_ar", 160);
  const englishName = text(form, "name_en", 160);
  const arabicDescription = text(form, "description_ar", 4000);
  const englishDescription = text(form, "description_en", 4000);
  const sourceUrl = text(form, "source_url", 1200);
  const currency = text(form, "supplier_currency", 3).toUpperCase();
  const allowLoss = form.get("allow_loss") === "on";
  try {
    if (!["aliexpress", "cj", "alibaba", "dsers", "1688", "temu"].includes(providerId) || supplier?.status !== "active" || !supplierId || externalProductId.length < 1 || arabicName.length < 2 || !/^[A-Z]{3}$/.test(currency)) throw new Error("INVALID_PRODUCT");
    if (sourceUrl && !/^https:\/\//i.test(sourceUrl)) throw new Error("INVALID_SOURCE_URL");
    const supplierCost = decimal(text(form, "supplier_cost", 40), "SUPPLIER_COST");
    const internationalShipping = decimal(text(form, "international_shipping_cost", 40) || "0", "INTERNATIONAL_SHIPPING");
    const fxRate = decimal(text(form, "fx_rate", 40), "FX_RATE");
    const knownFees = decimal(text(form, "known_fees", 40) || "0", "KNOWN_FEES");
    const margin = decimal(text(form, "margin_percent", 40) || "0", "MARGIN_PERCENT");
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
    const rawOriginal = text(form, "original_payload_json", 12000);
    if (rawOriginal) { originalPayload = JSON.parse(rawOriginal); if (!originalPayload || typeof originalPayload !== "object" || Array.isArray(originalPayload)) throw new Error("INVALID_SOURCE_JSON"); }
    const sourcePayload = originalPayload as Record<string, unknown>;
    const sourceProduct = sourcePayload.product && typeof sourcePayload.product === "object" && !Array.isArray(sourcePayload.product)
      ? sourcePayload.product as Record<string, unknown> : null;
    const isCjApiImport = providerId === "cj" && sourcePayload.provider === "cj" && sourcePayload.import_method === "cj_api";
    if (isCjApiImport && String(sourceProduct?.pid ?? "") !== externalProductId) throw new Error("INVALID_CJ_SOURCE_PRODUCT");
    const variantsRaw = text(form, "variants_json", 16000);
    let variants: Array<Record<string, unknown>> = [];
    if (variantsRaw) {
      const parsed: unknown = JSON.parse(variantsRaw);
      if (!Array.isArray(parsed) || parsed.length > 100) throw new Error("INVALID_VARIANTS");
      variants = parsed.map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("INVALID_VARIANTS");
        const row = entry as Record<string, unknown>;
        const variantName = String(row.nameAr ?? row.name_ar ?? "").trim().slice(0, 120);
        if (!variantName) throw new Error("INVALID_VARIANTS");
        const variantCost = String(row.supplierCost ?? row.supplier_cost ?? supplierCost);
        const variantShipping = String(row.shippingCost ?? row.shipping_cost ?? internationalShipping);
        const variantFx = String(row.fxRate ?? row.fx_rate ?? fxRate);
        const variantFees = String(row.knownFees ?? row.known_fees ?? knownFees);
        const variantHasMargin = row.marginPercent !== undefined || row.margin_percent !== undefined;
        const variantMargin = String(row.marginPercent ?? row.margin_percent ?? margin);
        const variantRule: GlobalPriceRule = variantHasMargin
          ? { ...ruleModel, percentage: variantMargin, fixedProfitEgp: "0", minimumProfitEgp: "0", manualSellingPriceEgp: null }
          : ruleModel;
        const result = calculateGlobalSellingPrice({ supplierProductCost: variantCost, internationalShipping: variantShipping, exchangeRateToEgp: variantFx, otherCostsEgp: variantFees }, variantRule);
        const variantStock = Number(row.stockQuantity ?? row.stock_quantity ?? stock);
        if (!Number.isInteger(variantStock) || variantStock < 0) throw new Error("INVALID_VARIANTS");
        const sourceVariantId = String(row.sourceVariantId ?? row.source_variant_id ?? "").trim().slice(0, 200);
        const quoteProof = row.shippingQuoteProof;
        const quoteRecord = quoteProof && typeof quoteProof === "object" && !Array.isArray(quoteProof) ? quoteProof as Record<string, unknown> : null;
        const sourceWarehouseId = String(row.sourceWarehouseId ?? row.source_warehouse_id ?? "").trim().slice(0, 40);
        const sourceWarehouseCountry = String(row.sourceWarehouseCountry ?? row.source_warehouse_country ?? "").trim().toUpperCase();
        const quoteVerified = isCjApiImport && variantStock > 0
          ? verifyCjShippingQuote(quoteProof, { variantId: sourceVariantId, costUsd: variantShipping })
          : false;
        if (isCjApiImport && variantStock > 0 && (!quoteVerified || !sourceWarehouseId || quoteRecord?.originCountry !== sourceWarehouseCountry)) throw new Error("INVALID_CJ_SHIPPING_QUOTE");
        return {
          name: { ar: variantName, en: String(row.nameEn ?? row.name_en ?? variantName).trim().slice(0, 120) },
          source_variant_id: sourceVariantId || null,
          source_warehouse_id: sourceWarehouseId || null,
          source_warehouse_country: sourceWarehouseCountry || null,
          sku: String(row.sku ?? "").trim().slice(0, 80) || null,
          sale_price: result.sellingPriceEgp, stock_quantity: variantStock, is_available: row.isAvailable !== false,
          source_cost_snapshot: {
            supplier_cost: variantCost, shipping: variantShipping, fx_rate: variantFx, known_fees: variantFees,
            landed_cost: result.landedCostEgp, sale_price: result.sellingPriceEgp, source_index: index,
            shipping_quote_verified: quoteVerified,
            shipping_quote_method: quoteVerified ? String(quoteRecord?.method ?? "").trim().slice(0, 120) || null : null,
            shipping_quote_origin: quoteVerified ? String(quoteRecord?.originCountry ?? "") : null,
            warehouse_id: sourceWarehouseId || null,
            warehouse_country: sourceWarehouseCountry || null,
            warehouse_name: String(row.sourceWarehouseName ?? row.source_warehouse_name ?? "").trim().slice(0, 100) || null,
          },
        };
      });
    }
    const lowestVariant = variants.length ? variants.reduce((min, row) => Number(row.sale_price) < Number(min.sale_price) ? row : min, variants[0]) : null;
    const baseVariantCost = lowestVariant?.source_cost_snapshot as Record<string, unknown> | undefined;
    const baseSale = lowestVariant ? String(lowestVariant.sale_price) : price.sellingPriceEgp;
    const finalStock = variants.length ? variants.reduce((sum, row) => sum + Number(row.stock_quantity), 0) : stock;
    const { data: productId, error } = await db.rpc("create_global_catalog_product", { p_input: {
      provider_id: providerId, supplier_id: supplierId, external_product_id: externalProductId,
      source_type: isCjApiImport ? "official_api" : "manual",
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
    } });
    if (error || !productId) return { ok: false, message: error?.code === "23505" ? "هذا المنتج مستورد مسبقًا من المصدر نفسه." : error?.message?.includes("below landed cost") ? "سعر البيع أقل من التكلفة الواصلة؛ فعّل موافقة الخسارة فقط بقرار إداري موثق." : "تعذر حفظ المنتج العالمي. راجع سجل الإدخال والمصدر والمورد." };
    revalidatePath("/admin/dropshipping"); revalidatePath("/admin/dropshipping/products");
    return { ok: true, message: `حُفظ المنتج ${String(productId)} للمراجعة. لم يُنشر للعميل بعد.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error && error.message === "INVALID_LOSS_APPROVAL"
      ? "أدخل سببًا واضحًا لا يقل عن خمسة أحرف قبل اعتماد سعر دون التكلفة."
      : error instanceof Error && error.message.startsWith("INVALID_")
        ? "تحقق من الاسم والأرقام والصور وJSON للمتغيرات والمصدر."
        : "تعذر تحليل بيانات المنتج أو حساب سعره." };
  }
}

export async function setGlobalProductStatus(form: FormData) {
  const { db } = await requireAdminPermission("catalog.manage", "/admin/dropshipping/products");
  const productId = text(form, "product_id", 40);
  const status = text(form, "status", 20);
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return { ok: false, message: "معرّف المنتج غير صالح." };
  const { error } = await db.rpc("set_global_product_status", { p_product_id: productId, p_status: status });
  if (error) return { ok: false, message: status === "published" ? "تعذر النشر؛ تحقق من المخزون والصلاحيات وحالة المصدر." : "تعذر تحديث حالة المنتج." };
  revalidatePath("/admin/dropshipping/products"); revalidatePath("/global-products"); revalidatePath("/store");
  return { ok: true, message: "تم تحديث حالة المنتج العالمي." };
}

export async function reviewGlobalPurchase(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/dropshipping/orders");
  const id = text(form, "fulfillment_id", 40);
  const approve = text(form, "decision", 20) === "approve";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: "معرّف التوريد غير صالح." };
  const { error } = await db.rpc("review_global_purchase", { p_fulfillment_id: id, p_approve: approve, p_note: text(form, "note", 500) });
  if (error) return { ok: false, message: error.message.includes("Supplier purchase has already") ? "تم اعتماد شراء المورد أو بدؤه. استخدم مسار الإرجاع والتسوية بدل إلغاء الطلب." : "تعذر تحديث قرار الشراء؛ قد تكون حالة الطلب أو التوريد تغيرت." };
  revalidatePath("/admin/dropshipping/orders"); revalidatePath("/orders");
  return { ok: true, message: approve ? "اعتمد الشراء اليدوي. لم يتم إرسال طلب شراء للمورد تلقائيًا." : "أُلغي طلب التوريد وأعيد المخزون. إذا كان العميل قد دفع، سجّل الاسترداد من لوحة المدفوعات." };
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
