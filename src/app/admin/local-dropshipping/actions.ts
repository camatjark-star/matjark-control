"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { requireAdminPermission, requireMerchant } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { appOrigins } from "@/lib/app-origins";
import { encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { createSafkaClient, normalizeSafkaProduct, SafkaApiError, validateSafkaApiKeyInput } from "@/lib/integrations/local-suppliers/safka";
import { readSafkaApiKey } from "@/lib/integrations/local-suppliers/credentials";
import { parsePendingLocalSupplierCredential } from "@/lib/integrations/local-suppliers/adapter";
import { getLocalSupplierDispatchBlockReason } from "@/lib/integrations/local-suppliers/dispatch-eligibility";
import { isLocalSupplierVariantAvailable, resolveLocalSupplierVariantCost } from "@/lib/integrations/local-suppliers/publication";
import { hydrateSafkaProducts, matchLocalCategoryId, mergeReviewedVariantCosts, providerProductUpsertRow, resolveLocalCategoryId } from "@/lib/integrations/local-suppliers/catalog";
import { readMsweqCredentials } from "@/lib/integrations/local-suppliers/credentials";
import { createMsweqClient, normalizeMsweqProduct, validateMsweqCredentials, MsweqApiError } from "@/lib/integrations/local-suppliers/msweq";

function field(form: FormData, name: string, max = 500) {
  return String(form.get(name) ?? "").trim().slice(0, max);
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeNumber(raw: string, name: string, allowBlank = false) {
  if (!raw && allowBlank) return null;
  if (!/^(?:\d{1,10})(?:\.\d{1,2})?$/.test(raw)) throw new Error(`${name}_invalid`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name}_invalid`);
  return value;
}

function safePercent(raw: string) {
  if (!/^(?:\d{1,4})(?:\.\d{1,4})?$/.test(raw)) throw new Error("profit_percent_invalid");
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 9999.9999) throw new Error("profit_percent_invalid");
  return value;
}

function localPublicationFailureResult(error: { code: string; message: string } | null) {
  if (!error) return { result: "publish-rpc-failed", constraint: null };
  if (error.code === "PGRST202" || error.code === "42883") return { result: "publish-migration-missing", constraint: null };
  if (error.code === "42501") return { result: "publish-permission-denied", constraint: null };
  if (error.code !== "23514") return { result: "publish-rpc-failed", constraint: null };
  if (error.message.toLowerCase().includes("verified cost, stock, and availability")) return { result: "product-needs-cost-or-availability", constraint: null };
  if (error.message.toLowerCase().includes("verified positive supplier cost")) return { result: "product-needs-cost-or-availability", constraint: null };
  if (error.message.toLowerCase().includes("active main category")) return { result: "publish-category-invalid", constraint: null };
  if (error.message.includes("active category store")) return { result: "publish-category-store-invalid", constraint: null };
  if (
    error.message.includes("A product must belong to a store category")
    || error.message.includes("A product must belong to a category")
    || error.message.includes("Product category must be assigned to its store")
  ) {
    return { result: "publish-legacy-category-guard", constraint: null };
  }
  const constraint = error.message.match(/constraint\s+["']?([a-z0-9_]+)/i)?.[1] ?? null;
  if (/local_dropship_platform_store_variants.*sale_price_snapshot/i.test(error.message)) {
    return { result: "publish-variant-price-invalid", constraint };
  }
  return {
    result: constraint === "products_catalog_scope_owner_check" ? "publish-products-scope-migration" : "publish-database-check-failed",
    constraint,
  };
}

function localCategoryAssignmentFailureResult(error: { code: string } | null) {
  if (!error) return "category-assignment-failed";
  if (error.code === "PGRST202" || error.code === "42883") return "category-assignment-migration-missing";
  if (error.code === "42501") return "category-assignment-permission-denied";
  return "category-assignment-failed";
}

function adminUnavailableRedirect(code: string): never {
  redirect(`/admin/local-dropshipping?result=${encodeURIComponent(code)}`);
}

function connectionResultRedirect(form: FormData, code: string): never {
  if (field(form, "return_to", 20) === "integrations") {
    redirect(`/admin/integrations?local_result=${encodeURIComponent(code)}`);
  }
  adminUnavailableRedirect(code);
}

function localProductResultRedirect(form: FormData, productId: string, code: string, constraint?: string | null): never {
  const requestedPath = field(form, "return_to", 200);
  const productPath = `/admin/local-dropshipping/products/${productId}`;
  const path = requestedPath === productPath ? productPath : "/admin/local-dropshipping";
  const params = new URLSearchParams({ result: code });
  if (constraint && /^[a-z0-9_]{1,63}$/i.test(constraint)) params.set("constraint", constraint);
  redirect(`${path}?${params.toString()}`);
}

async function returnFailedLocalPublicationToReview(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  productId: string,
) {
  const { data, error } = await admin.from("local_dropship_products")
    .update({ source_status: "review", approved_by: null, approved_at: null, updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("source_status", "published")
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Local supplier publication rollback failed", { productId, code: error.code });
    return false;
  }
  if (data) return true;

  const { data: latest, error: readError } = await admin.from("local_dropship_products")
    .select("source_status")
    .eq("id", productId)
    .maybeSingle();
  if (readError) {
    console.error("Local supplier publication rollback verification failed", { productId, code: readError.code });
    return false;
  }
  return latest?.source_status !== "published";
}

async function syncSafkaShippingRates(admin: NonNullable<ReturnType<typeof createAdminClient>>, api: ReturnType<typeof createSafkaClient>) {
  const first = await api.listShippingPrices(1, 50);
  const rows = [...first.items];
  for (let page = 2; page <= Math.min(first.pages, 100); page += 1) rows.push(...(await api.listShippingPrices(page, 50)).items);
  const normalized = rows.flatMap((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return [];
    const item = row as Record<string, unknown>;
    const id = typeof item._id === "string" ? item._id.trim() : "";
    const governorate = typeof item.governorateName === "string" ? item.governorateName.trim() : "";
    const price = Number(item.price);
    if (!id || !governorate || !Number.isFinite(price) || price < 0) return [];
    const cities = Array.isArray(item.cities) ? item.cities.flatMap((city) => {
      if (!city || typeof city !== "object" || Array.isArray(city)) return [];
      const entry = city as Record<string, unknown>;
      const cityId = typeof entry.id === "string" || typeof entry.id === "number" ? String(entry.id) : "";
      if (!cityId) return [];
      return [{ id: cityId, city_name_ar: typeof entry.city_name_ar === "string" ? entry.city_name_ar.slice(0, 180) : "", city_name_en: typeof entry.city_name_en === "string" ? entry.city_name_en.slice(0, 180) : "" }];
    }) : [];
    return [{ provider_id: "safka", external_id: id, governorate_name: governorate.slice(0, 180), governorate_name_ar: typeof item.governorateNameAr === "string" ? item.governorateNameAr.slice(0, 180) : "", price, cities, is_active: item.is_active !== false, last_synced_at: new Date().toISOString() }];
  });
  if (!normalized.length) throw new Error("safka_shipping_prices_empty");
  const { error } = await admin.from("local_dropship_shipping_prices").upsert(normalized, { onConflict: "provider_id,external_id" });
  if (error) throw new Error("safka_shipping_prices_save_failed");
  const activeIds = new Set(normalized.filter((row) => row.is_active).map((row) => row.external_id));
  const { data: existing, error: readError } = await admin.from("local_dropship_shipping_prices").select("id,external_id,is_active").eq("provider_id", "safka");
  if (readError) throw new Error("safka_shipping_prices_read_failed");
  for (const stale of existing ?? []) {
    if (stale.is_active && !activeIds.has(stale.external_id)) await admin.from("local_dropship_shipping_prices").update({ is_active: false }).eq("id", stale.id);
  }
  return normalized.length;
}

export async function startSafkaConnection(form: FormData) {
  const returnToIntegrations = field(form, "return_to", 20) === "integrations";
  const { user } = await requireAdminPermission("system.manage", returnToIntegrations ? "/admin/integrations" : "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  const webhookToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(webhookToken).digest("hex");
  const { error } = await admin.from("local_dropship_webhook_tokens").upsert({ provider_id: "safka", token_hash: tokenHash, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "provider_id" });
  if (error) connectionResultRedirect(form, "webhook-setup-failed");
  const callback = new URL("/api/integrations/safka/callback", appOrigins.control);
  callback.searchParams.set("token", webhookToken);
  const products = new URL("/api/integrations/safka/products", appOrigins.control);
  products.searchParams.set("token", webhookToken);
  const orders = new URL("/api/integrations/safka/orders", appOrigins.control);
  orders.searchParams.set("token", webhookToken);
  const connect = new URL("https://aff.safka-eg.com/intergations/apiSafkaKeys/connect");
  connect.searchParams.set("name", "Matjark Control");
  connect.searchParams.set("redirectUrl", `${appOrigins.control}${returnToIntegrations ? "/admin/integrations?local_result=safka-connected" : "/admin/local-dropshipping?result=safka-connected"}`);
  connect.searchParams.set("productHook", products.toString());
  connect.searchParams.set("orderHook", orders.toString());
  connect.searchParams.set("callbackAPI", callback.toString());
  redirect(connect.toString());
}

export async function saveSafkaApiKey(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const secret = validateSafkaApiKeyInput(form.get("api_key"));
  if (!secret) connectionResultRedirect(form, "credential-invalid");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  let encrypted: Buffer;
  try {
    encrypted = encryptProviderSecret(secret) ?? Buffer.alloc(0);
    if (encrypted.length === 0) throw new Error("empty");
  } catch {
    connectionResultRedirect(form, "encryption-unavailable");
  }
  const { error } = await admin.from("local_dropship_credentials").upsert({
    provider_id: "safka",
    api_key_ciphertext: encrypted.toString("base64"),
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_id" });
  if (error) connectionResultRedirect(form, "credential-save-failed");
  await admin.from("local_dropship_providers").update({ integration_status: "needs_configuration", public_status_message: "حُفظ مفتاح API مشفر؛ لم يُختبر الاتصال بعد.", last_error_code: null, updated_at: new Date().toISOString() }).eq("id", "safka");
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, "credential-saved");
}

export async function saveMsweqCredentials(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const credentials = validateMsweqCredentials(form.get("api_key"), form.get("signing_secret"));
  if (!credentials) connectionResultRedirect(form, "msweq-credential-invalid");
  const webhookUrl = appOrigins.control + "/api/integrations/msweq/webhook";
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  let encrypted: Buffer;
  try {
    encrypted = encryptProviderSecret(JSON.stringify({ ...credentials, webhookUrl })) ?? Buffer.alloc(0);
    if (!encrypted.length) throw new Error("empty");
  } catch {
    connectionResultRedirect(form, "encryption-unavailable");
  }
  const { error } = await admin.from("local_dropship_credentials").upsert({
    provider_id: "msweq",
    api_key_ciphertext: encrypted.toString("base64"),
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_id" });
  if (error) connectionResultRedirect(form, "msweq-credential-save-failed");
  await admin.from("local_dropship_providers").update({
    integration_status: "needs_configuration",
    public_status_message: "حُفظت مفاتيح Msweq مشفرة؛ يلزم اختبار /me وإعداد عنوان Webhook.",
    last_error_code: null,
    updated_at: new Date().toISOString(),
  }).eq("id", "msweq");
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, "msweq-credentials-saved");
}

export async function testMsweqConnection(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  const startedAt = performance.now();
  try {
    const credentials = await readMsweqCredentials();
    const api = createMsweqClient(credentials);
    const [me, zones, stock, products] = await Promise.all([
      api.getMe(),
      api.getShippingZones(),
      api.getStock(),
      api.listProducts(1),
    ]);
    const connection = me?.connection && typeof me.connection === "object" ? me.connection as Record<string, unknown> : null;
    if (!connection || typeof connection.connection_id !== "string" && typeof connection.connection_id !== "number") {
      throw new MsweqApiError("msweq_connection_response_invalid", false);
    }
    const { data: verifiedProvider, error: providerUpdateError } = await admin.from("local_dropship_providers").update({
      integration_status: "connected",
      public_status_message: `اتصال موثق · Msweq نشط بوضع ${connection.mode === "live" ? "التشغيل" : "التجربة"}؛ الشحن والمخزون متاحان للاختبار.`,
      last_verified_at: new Date().toISOString(),
      last_error_code: null,
      updated_at: new Date().toISOString(),
    }).eq("id", "msweq").select("id").maybeSingle();
    if (providerUpdateError || !verifiedProvider) throw new MsweqApiError("msweq_connection_status_save_failed", false);
    await admin.from("local_dropship_sync_runs").insert({
      provider_id: "msweq",
      operation: "connection_test",
      status: "completed",
      imported_count: 0,
      updated_count: 0,
      error_count: 0,
      response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      metadata: {
        mode: typeof connection.mode === "string" ? connection.mode : null,
        stock_items: stock.length,
        shipping_zones: zones.length,
        first_page_products: products.products.length,
        webhook_url: credentials.webhookUrl,
      },
      requested_by: user.id,
      completed_at: new Date().toISOString(),
    });
  } catch (error) {
    const code = error instanceof MsweqApiError ? error.code : error instanceof Error ? error.message : "msweq_connection_failed";
    await admin.from("local_dropship_providers").update({
      integration_status: "error",
      public_status_message: "تعذر اختبار اتصال Msweq.",
      last_error_code: code.slice(0, 80),
      updated_at: new Date().toISOString(),
    }).eq("id", "msweq");
    await admin.from("local_dropship_sync_runs").insert({
      provider_id: "msweq",
      operation: "connection_test",
      status: "failed",
      error_count: 1,
      response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      safe_error_code: code.slice(0, 80),
      requested_by: user.id,
      completed_at: new Date().toISOString(),
    });
    connectionResultRedirect(form, "msweq-connection-failed");
  }
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, "msweq-connection-ok");
}

export async function syncMsweqCatalog(form: FormData) {
  const { db, user } = await requireAdminPermission("catalog.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  const startedAt = performance.now();
  try {
    const credentials = await readMsweqCredentials();
    const api = createMsweqClient(credentials);
    const stockItems = await api.getStock();
    const stockBySku = new Map(stockItems.map((item) => [item.sku, item.available]));
    const products: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page = await api.listProducts(100, cursor ?? undefined);
      products.push(...page.products);
      cursor = page.nextCursor;
    } while (cursor);
    const normalized = products.map(normalizeMsweqProduct).filter((product): product is NonNullable<typeof product> => Boolean(product));
    const zones = await api.getShippingZones();
    const shippingRows = zones.map((zone) => ({
      provider_id: "msweq",
      external_id: zone.code,
      governorate_name: zone.name_en || zone.name,
      governorate_name_ar: zone.name,
      price: Number(zone.fee),
      cities: [],
      is_active: Number.isFinite(Number(zone.fee)) && Number(zone.fee) >= 0,
      last_synced_at: new Date().toISOString(),
    })).filter((row) => Number.isFinite(row.price));
    if (shippingRows.length) {
      const { error } = await admin.from("local_dropship_shipping_prices").upsert(shippingRows, { onConflict: "provider_id,external_id" });
      if (error) throw new Error("MSWEQ_SHIPPING_SAVE_FAILED");
    }

    const { data: categories, error: categoriesError } = await admin.from("categories")
      .select("id,name,slug").eq("is_active", true).is("parent_id", null);
    if (categoriesError) throw new Error("MSWEQ_CATEGORIES_READ_FAILED");
    let imported = 0;
    let updated = 0;
    for (const product of normalized) {
      const stock = stockBySku.size
        ? product.variants.reduce((sum, variant) => sum + (stockBySku.get(variant._id) ?? variant.stock_quantity ?? 0), 0)
        : product.manual_stock_quantity;
      const variants = product.variants.map((variant) => ({
        ...variant,
        stock_quantity: stockBySku.get(variant._id) ?? variant.stock_quantity ?? 0,
        is_available: (stockBySku.get(variant._id) ?? 0) > 0,
      }));
      const categoryId = resolveLocalCategoryId(null, null, product.category_name, categories ?? []);
      const { data: existing } = await admin.from("local_dropship_products")
        .select("id,supplier_cost_egp,manual_stock_quantity,variants,source_payload,source_status")
        .eq("provider_id", "msweq").eq("external_product_id", product.external_product_id).maybeSingle();
      const merged = {
        ...product,
        manual_stock_quantity: stock,
        variants,
        category_id: categoryId,
        provider_available: variants.some((variant) => variant.is_available),
        source_payload: {
          ...product.source_payload,
          stock_synced_at: new Date().toISOString(),
        },
      };
      const { data: saved, error } = await admin.from("local_dropship_products")
        .upsert({
          ...merged,
          supplier_cost_egp: existing?.supplier_cost_egp ?? merged.supplier_cost_egp,
          source_status: existing?.source_status === "published" ? "published" : "review",
        }, { onConflict: "provider_id,external_product_id" })
        .select("id").maybeSingle();
      if (error || !saved) throw new Error("MSWEQ_CATALOG_SAVE_FAILED");
      if (existing) updated += 1;
      else imported += 1;
      if (categoryId) await db.rpc("set_local_dropship_product_category", { p_source_product_id: saved.id, p_category_id: categoryId });
    }
    const { data: verifiedProvider, error: providerUpdateError } = await admin.from("local_dropship_providers").update({
      integration_status: "connected",
      last_sync_at: new Date().toISOString(),
      last_verified_at: new Date().toISOString(),
      public_status_message: "اتصال موثق · اكتملت مزامنة كتالوج ومخزون Msweq؛ راجع واعتمد التكلفة والتوفر.",
      last_error_code: null,
      updated_at: new Date().toISOString(),
    }).eq("id", "msweq").select("id").maybeSingle();
    if (providerUpdateError || !verifiedProvider) throw new Error("MSWEQ_CONNECTION_STATUS_SAVE_FAILED");
    await admin.from("local_dropship_sync_runs").insert({
      provider_id: "msweq",
      operation: "product_sync",
      status: "completed",
      imported_count: imported,
      updated_count: updated,
      error_count: 0,
      response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      metadata: { product_count: normalized.length, stock_items: stockItems.length, shipping_zones: shippingRows.length },
      requested_by: user.id,
      completed_at: new Date().toISOString(),
    });
  } catch (error) {
    const code = error instanceof MsweqApiError ? error.code : error instanceof Error ? error.message : "msweq_catalog_sync_failed";
    await admin.from("local_dropship_sync_runs").insert({
      provider_id: "msweq",
      operation: "product_sync",
      status: "failed",
      error_count: 1,
      safe_error_code: code.slice(0, 80),
      requested_by: user.id,
      completed_at: new Date().toISOString(),
    });
    connectionResultRedirect(form, "msweq-sync-failed");
  }
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/local-dropshipping/products");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, "msweq-sync-ok");
}

export async function savePendingLocalSupplierCredential(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const credential = parsePendingLocalSupplierCredential(form.get("provider_id"), form.get("api_key"));
  if (!credential) connectionResultRedirect(form, "provider-credential-invalid");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  let encrypted: Buffer;
  try {
    encrypted = encryptProviderSecret(credential.credential) ?? Buffer.alloc(0);
    if (encrypted.length === 0) throw new Error("empty");
  } catch {
    connectionResultRedirect(form, "encryption-unavailable");
  }
  const { error: credentialError } = await admin.from("local_dropship_credentials").upsert({
    provider_id: credential.providerId,
    api_key_ciphertext: encrypted.toString("base64"),
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "provider_id" });
  if (credentialError) connectionResultRedirect(form, "provider-credential-save-failed");
  const { error: providerError } = await admin.from("local_dropship_providers").update({
    integration_status: "access_required",
    public_status_message: "حُفظت بيانات الربط مشفرة. اختبار الاتصال والمزامنة متوقفان حتى اعتماد API رسمي.",
    last_error_code: null,
    updated_at: new Date().toISOString(),
  }).eq("id", credential.providerId);
  if (providerError) connectionResultRedirect(form, "provider-status-save-failed");
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, "provider-credential-saved");
}

export async function testSafkaConnection(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  const startedAt = performance.now();
  let status: "completed" | "failed" = "failed";
  let errorCode: string | null = null;
  let productCount = 0;
  try {
    const api = createSafkaClient(await readSafkaApiKey());
    const page = await api.listProducts(1, 1);
    productCount = page.totalItems;
    status = "completed";
    const { data: verifiedProvider, error: providerUpdateError } = await admin.from("local_dropship_providers").update({ integration_status: "connected", public_status_message: "اتصال موثق · نجح طلب قراءة المنتجات الرسمي؛ لم يُرسل أي طلب شراء.", last_verified_at: new Date().toISOString(), last_error_code: null, updated_at: new Date().toISOString() }).eq("id", "safka").select("id").maybeSingle();
    if (providerUpdateError || !verifiedProvider) throw new Error("safka_connection_status_save_failed");
  } catch (error) {
    errorCode = error instanceof SafkaApiError ? error.code : error instanceof Error ? error.message : "safka_connection_failed";
    if (!/^(SAFKA_CREDENTIALS_|LOCAL_SUPPLIER_)/.test(errorCode)) errorCode = "safka_connection_failed";
    await admin.from("local_dropship_providers").update({ integration_status: errorCode === "SAFKA_CREDENTIALS_MISSING" ? "needs_configuration" : "error", public_status_message: "تعذر اختبار اتصال Safka؛ راجع المفتاح وصلاحية Public API.", last_error_code: errorCode, updated_at: new Date().toISOString() }).eq("id", "safka");
  }
  await admin.from("local_dropship_sync_runs").insert({
    provider_id: "safka", operation: "connection_test", status, imported_count: 0, updated_count: 0,
    error_count: status === "completed" ? 0 : 1, response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)),
    safe_error_code: errorCode, metadata: { listed_product_count: status === "completed" ? productCount : null }, requested_by: user.id, completed_at: new Date().toISOString(),
  });
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  connectionResultRedirect(form, status === "completed" ? "connection-ok" : "connection-failed");
}

export async function syncSafkaProducts() {
  const { db, user } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) adminUnavailableRedirect("service-unavailable");
  const startedAt = performance.now();
  let imported = 0;
  let updated = 0;
  let errorCode: string | null = null;
  let detailUnavailableCount = 0;
  let shippingCount = 0;
  let shippingErrorCode: string | null = null;
  try {
    const api = createSafkaClient(await readSafkaApiKey());
    const firstPage = await api.listProducts(1, 50);
    const pages = Math.min(firstPage.pages, 100);
    const payloads = [...firstPage.products];
    for (let page = 2; page <= pages; page += 1) payloads.push(...(await api.listProducts(page, 50)).products);
    const hydrated = await hydrateSafkaProducts(payloads, api.getProduct, 4);
    detailUnavailableCount = hydrated.filter((entry) => entry.detailUnavailable).length;
    const normalized = hydrated.map((entry) => entry.product);
    const { data: categories, error: categoryError } = await admin.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null);
    if (categoryError) throw new Error("local_categories_read_failed");
    for (let offset = 0; offset < normalized.length; offset += 100) {
      const batch = normalized.slice(offset, offset + 100);
      const externalIds = batch.map((product) => product.external_product_id);
      const { data: existing, error: readError } = await admin.from("local_dropship_products").select("external_product_id,category_id,variants,supplier_cost_egp,manual_stock_quantity,source_payload").eq("provider_id", "safka").in("external_product_id", externalIds);
      if (readError) throw new Error("local_catalog_read_failed");
      const existingRows = new Map((existing ?? []).map((row) => [row.external_product_id, row]));
      const existingIds = new Set(existingRows.keys());
      const categoryByExternalId = new Map<string, string>();
      const providerProducts = batch.map((product) => {
        const previous = existingRows.get(product.external_product_id);
        const categoryId = resolveLocalCategoryId(null, previous?.category_id, product.category_name, categories ?? []);
        if (categoryId) categoryByExternalId.set(product.external_product_id, categoryId);
        return {
          ...providerProductUpsertRow(mergeReviewedVariantCosts(product, previous)),
        };
      });
      const { data: savedProducts, error } = await admin.from("local_dropship_products")
        .upsert(providerProducts, { onConflict: "provider_id,external_product_id" })
        .select("id,external_product_id");
      if (error || savedProducts?.length !== providerProducts.length) throw new Error("local_catalog_sync_failed");
      for (const savedProduct of savedProducts) {
        const categoryId = categoryByExternalId.get(savedProduct.external_product_id);
        if (!categoryId) continue;
        const { data: assignedStoreId, error: categoryError } = await db.rpc("set_local_dropship_product_category", {
          p_source_product_id: savedProduct.id,
          p_category_id: categoryId,
        });
        if (categoryError || !assignedStoreId) {
          const result = localCategoryAssignmentFailureResult(categoryError);
          console.error("Local supplier sync category assignment failed", {
            productId: savedProduct.id,
            code: categoryError?.code ?? "empty_result",
            databaseMessage: categoryError?.message.replace(/\s+/g, " ").slice(0, 240) ?? null,
            result,
          });
          throw new Error(result);
        }
      }
      imported += batch.filter((product) => !existingIds.has(product.external_product_id)).length;
      updated += batch.filter((product) => existingIds.has(product.external_product_id)).length;
    }
    try {
      shippingCount = await syncSafkaShippingRates(admin, api);
    } catch (error) {
      shippingErrorCode = error instanceof SafkaApiError ? error.code : error instanceof Error && /^(SAFKA_CREDENTIALS_|LOCAL_SUPPLIER_)/.test(error.message) ? error.message : "safka_shipping_price_sync_failed";
    }
    await admin.from("local_dropship_sync_runs").insert({
      provider_id: "safka", operation: "shipping_price_sync", status: shippingErrorCode ? (shippingCount ? "partial" : "failed") : "completed",
      imported_count: shippingCount, updated_count: 0, error_count: shippingErrorCode ? 1 : 0,
      response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)), safe_error_code: shippingErrorCode,
      metadata: { auto_synced_with_products: true }, requested_by: user.id, completed_at: new Date().toISOString(),
    });
    await admin.from("local_dropship_providers").update({ last_sync_at: new Date().toISOString(), integration_status: "connected", public_status_message: "اكتملت مزامنة كتالوج Safka؛ راجع التكلفة والتوفر قبل النشر.", last_error_code: null, updated_at: new Date().toISOString() }).eq("id", "safka");
  } catch (error) {
    errorCode = error instanceof SafkaApiError ? error.code : "safka_product_sync_failed";
    if (error instanceof Error && /^(SAFKA_CREDENTIALS_|LOCAL_SUPPLIER_)/.test(error.message)) errorCode = error.message;
  }
  const productSyncStatus = errorCode ? (imported || updated ? "partial" : "failed") : detailUnavailableCount ? "partial" : "completed";
  await admin.from("local_dropship_sync_runs").insert({
    provider_id: "safka", operation: "product_sync", status: productSyncStatus, imported_count: imported, updated_count: updated,
    error_count: (errorCode ? 1 : 0) + detailUnavailableCount, response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)),
    safe_error_code: errorCode ?? (detailUnavailableCount ? "safka_product_details_incomplete" : null),
    metadata: { provider: "safka", detail_unavailable_count: detailUnavailableCount }, requested_by: user.id, completed_at: new Date().toISOString(),
  });
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  revalidatePath("/merchant/supplier-products");
  adminUnavailableRedirect(errorCode || shippingErrorCode ? "sync-failed" : detailUnavailableCount ? "sync-partial" : `sync-ok-${imported}-${updated}`);
}

export async function importSafkaProducts(form: FormData) {
  const { db, user } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping/import");
  const requested = form.getAll("external_product_id").map((value) => String(value).trim()).filter(Boolean);
  const query = field(form, "q", 180);
  if (!requested.length || requested.length > 50 || requested.some((id) => id.length > 180)) {
    redirect(`/admin/local-dropshipping/import?result=select-products&q=${encodeURIComponent(query)}`);
  }
  const admin = createAdminClient();
  if (!admin) redirect("/admin/local-dropshipping/import?result=service-unavailable");
  const startedAt = performance.now();
  let imported = 0;
  let updated = 0;
  let errorCode: string | null = null;
  try {
    const api = createSafkaClient(await readSafkaApiKey());
    const { data: categories, error: categoryError } = await admin.from("categories").select("id,name,slug").eq("is_active", true).is("parent_id", null);
    if (categoryError) throw new Error("local_categories_read_failed");
    const externalIds = [...new Set(requested)];
    const categoryIds = new Set((categories ?? []).map((category) => category.id));
    const manualCategoryIds = new Map<string, string | null>();
    for (const externalId of externalIds) {
      const manualCategoryId = field(form, `category_id_${externalId}`, 40);
      if (manualCategoryId && (!/^[0-9a-f-]{36}$/i.test(manualCategoryId) || !categoryIds.has(manualCategoryId))) {
        throw new Error("local_category_selection_invalid");
      }
      manualCategoryIds.set(externalId, manualCategoryId || null);
    }
    const preparedProducts: Array<{
      product: NonNullable<ReturnType<typeof normalizeSafkaProduct>>;
      current: Record<string, unknown> | null;
      categoryId: string;
    }> = [];
    for (const externalId of externalIds) {
      const detail = await api.getProduct(externalId);
      const normalized = normalizeSafkaProduct(detail);
      if (!normalized || normalized.external_product_id !== externalId) throw new Error("safka_product_detail_invalid");
      const { data: current, error: readError } = await admin.from("local_dropship_products")
        .select("id,category_id,variants,supplier_cost_egp,manual_stock_quantity,source_payload").eq("provider_id", "safka").eq("external_product_id", externalId).maybeSingle();
      if (readError) throw new Error("local_catalog_read_failed");
      const categoryId = resolveLocalCategoryId(
        manualCategoryIds.get(externalId) ?? null,
        null,
        normalized.category_name,
        categories ?? [],
      );
      if (!categoryId) throw new Error("local_category_selection_required");
      preparedProducts.push({ product: normalized, current, categoryId });
    }
    for (const { product, current, categoryId } of preparedProducts) {
      const row = {
        ...providerProductUpsertRow(mergeReviewedVariantCosts(product, current)),
      };
      const { data: savedProduct, error } = await admin.from("local_dropship_products")
        .upsert(row, { onConflict: "provider_id,external_product_id" })
        .select("id")
        .single();
      if (error || !savedProduct) throw new Error("local_catalog_import_failed");
      const { data: assignedStoreId, error: categoryError } = await db.rpc("set_local_dropship_product_category", {
        p_source_product_id: savedProduct.id,
        p_category_id: categoryId,
      });
      if (categoryError || !assignedStoreId) {
        const result = localCategoryAssignmentFailureResult(categoryError);
        console.error("Local supplier import category assignment failed", {
          productId: savedProduct.id,
          code: categoryError?.code ?? "empty_result",
          databaseMessage: categoryError?.message.replace(/\s+/g, " ").slice(0, 240) ?? null,
          result,
        });
        throw new Error(result);
      }
      if (current) updated += 1;
      else imported += 1;
    }
    await admin.from("local_dropship_providers").update({
      last_sync_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_error_code: null,
    }).eq("id", "safka");
  } catch (error) {
    errorCode = error instanceof SafkaApiError ? error.code : error instanceof Error && /^(SAFKA_CREDENTIALS_|LOCAL_SUPPLIER_|local_category_selection_invalid$|local_category_selection_required$|category-assignment-)/.test(error.message) ? error.message : "safka_import_failed";
  }
  await admin.from("local_dropship_sync_runs").insert({
    provider_id: "safka", operation: "product_sync", status: errorCode ? (imported + updated ? "partial" : "failed") : "completed",
    imported_count: imported, updated_count: updated, error_count: errorCode ? 1 : 0,
    response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)), safe_error_code: errorCode,
    metadata: { mode: "selected_import", requested_count: requested.length }, requested_by: user.id, completed_at: new Date().toISOString(),
  });
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/local-dropshipping/import");
  revalidatePath("/merchant/supplier-products");
  const result = errorCode === "local_category_selection_invalid" || errorCode === "local_category_selection_required" || errorCode?.startsWith("category-assignment-")
    ? errorCode
    : errorCode ? "import-failed" : `imported-${imported}-${updated}`;
  redirect(`/admin/local-dropshipping/import?result=${result}&q=${encodeURIComponent(query)}`);
}

export async function saveSafkaCodPolicy(form: FormData) {
  const { user } = await requireAdminPermission("system.manage", field(form, "return_to", 20) === "integrations" ? "/admin/integrations" : "/admin/local-dropshipping");
  const enabled = form.get("customer_cod_supported") === "on";
  const terms = field(form, "customer_cod_terms", 1000);
  if (enabled && terms.length < 12) connectionResultRedirect(form, "cod-terms-required");
  const admin = createAdminClient();
  if (!admin) connectionResultRedirect(form, "service-unavailable");
  const { error } = await admin.from("local_dropship_providers").update({
    customer_cod_supported: enabled,
    customer_cod_terms: enabled ? terms : "",
    customer_cod_verified_by: enabled ? user.id : null,
    customer_cod_verified_at: enabled ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq("id", "safka");
  if (error) connectionResultRedirect(form, "cod-policy-save-failed");
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/integrations");
  revalidatePath("/merchant/supplier-products");
  connectionResultRedirect(form, enabled ? "cod-enabled" : "cod-disabled");
}

export async function syncSafkaShippingPrices() {
  const { user } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping");
  const admin = createAdminClient();
  if (!admin) adminUnavailableRedirect("service-unavailable");
  const startedAt = performance.now();
  let count = 0;
  let errorCode: string | null = null;
  try {
    const api = createSafkaClient(await readSafkaApiKey());
    count = await syncSafkaShippingRates(admin, api);
  } catch (error) {
    errorCode = error instanceof SafkaApiError ? error.code : error instanceof Error && /^(SAFKA_CREDENTIALS_|LOCAL_SUPPLIER_)/.test(error.message) ? error.message : "safka_shipping_price_sync_failed";
  }
  await admin.from("local_dropship_sync_runs").insert({
    provider_id: "safka", operation: "shipping_price_sync", status: errorCode ? (count ? "partial" : "failed") : "completed",
    imported_count: count, updated_count: 0, error_count: errorCode ? 1 : 0,
    response_time_ms: Math.max(0, Math.round(performance.now() - startedAt)), safe_error_code: errorCode,
    metadata: { item_count: count }, requested_by: user.id, completed_at: new Date().toISOString(),
  });
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/admin/local-dropshipping/orders");
  adminUnavailableRedirect(errorCode ? "shipping-prices-failed" : `shipping-prices-ok-${count}`);
}

export async function reviewLocalSupplierProduct(form: FormData) {
  const { db, user } = await requireAdminPermission("catalog.manage", "/admin/local-dropshipping");
  const id = field(form, "product_id", 40);
  const status = field(form, "source_status", 20);
  const categoryId = field(form, "category_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["review", "published", "paused", "archived"].includes(status)) localProductResultRedirect(form, id, "product-input-invalid");
  const admin = createAdminClient();
  if (!admin) localProductResultRedirect(form, id, "service-unavailable");
  let supplierCost: number | null;
  let stock: number | null;
  let shippingCost: number;
  let profitPercent: number;
  let salePrice: number | null;
  try {
    supplierCost = safeNumber(field(form, "supplier_cost_egp", 32), "supplier_cost", true);
    const rawStock = field(form, "manual_stock_quantity", 16);
    stock = rawStock ? Number(rawStock) : null;
    if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000)) throw new Error("stock_invalid");
    shippingCost = safeNumber(field(form, "pricing_shipping_cost_egp", 32), "shipping_cost") ?? 0;
    profitPercent = safePercent(field(form, "pricing_profit_percent", 32) || "0");
    salePrice = safeNumber(field(form, "pricing_sale_price_egp", 32), "sale_price", true);
    if (salePrice !== null && supplierCost !== null) {
      if (salePrice + 0.01 < supplierCost) throw new Error("sale_price_below_cost");
      const platformSale = supplierCost * (1 + profitPercent / 100);
      if (Math.abs(salePrice - platformSale) > 0.02) throw new Error("sale_price_margin_mismatch");
    }
  } catch {
    localProductResultRedirect(form, id, "product-input-invalid");
  }
  const { data: current, error: readError } = await admin.from("local_dropship_products").select("provider_id,name,description,images,category_name,category_id,source_status,provider_available,manual_stock_quantity,variants,source_payload,platform_product_id").eq("id", id).maybeSingle();
  if (readError || !current) localProductResultRedirect(form, id, "product-not-found");
  const shippingExternalId = field(form, "pricing_shipping_id", 180);
  if (shippingExternalId) {
    const { data: shippingRate, error: shippingReadError } = await admin.from("local_dropship_shipping_prices")
      .select("price").eq("provider_id", current.provider_id).eq("external_id", shippingExternalId).eq("is_active", true).maybeSingle();
    if (shippingReadError || !shippingRate || Math.abs(Number(shippingRate.price) - shippingCost) > 0.01) localProductResultRedirect(form, id, "product-input-invalid");
  }
  if (status === "published") {
    const { data: provider, error: providerError } = await admin.from("local_dropship_providers")
      .select("integration_status").eq("id", current.provider_id).maybeSingle();
    if (providerError || provider?.integration_status !== "connected") localProductResultRedirect(form, id, "provider-not-connected");
  }
  const requestedCategoryId = /^[0-9a-f-]{36}$/i.test(categoryId) ? categoryId : null;
  if (categoryId && !requestedCategoryId) localProductResultRedirect(form, id, "product-input-invalid");
  const { data: activeCategories, error: activeCategoriesError } = await db.from("categories")
    .select("id,name,slug")
    .eq("is_active", true)
    .is("parent_id", null);
  if (activeCategoriesError) localProductResultRedirect(form, id, "category-list-failed");
  const supplierMatchedCategoryId = matchLocalCategoryId(current.category_name, activeCategories ?? []);
  const activeCategoryIds = new Set((activeCategories ?? []).map((category) => category.id));
  const existingCategoryId = typeof current.category_id === "string" && activeCategoryIds.has(current.category_id)
    ? current.category_id
    : null;
  const selectedCategoryId = requestedCategoryId
    ?? existingCategoryId
    ?? supplierMatchedCategoryId;
  if (requestedCategoryId && !activeCategoryIds.has(requestedCategoryId)) localProductResultRedirect(form, id, "product-input-invalid");
  if (!supplierMatchedCategoryId && !selectedCategoryId) localProductResultRedirect(form, id, "product-category-required");
  if (status === "published" && !selectedCategoryId) localProductResultRedirect(form, id, "product-category-required");
  if (status === "published" && (!current.provider_available || supplierCost === null || supplierCost <= 0 || stock === null || stock < 1)) localProductResultRedirect(form, id, "product-needs-cost-or-availability");
  const productName = field(form, "product_name", 500);
  if (form.has("product_name") && !productName) localProductResultRedirect(form, id, "product-input-invalid");
  const productDescription = field(form, "product_description", 10_000);
  const productImages = form.has("product_images")
    ? field(form, "product_images", 8_000).split(/\r?\n/).map((image) => image.trim()).filter(Boolean)
    : null;
  if (productImages && (productImages.length > 20 || productImages.some((image) => {
    try {
      const url = new URL(image);
      return url.protocol !== "https:" || Boolean(url.username || url.password);
    } catch {
      return true;
    }
  }))) localProductResultRedirect(form, id, "product-input-invalid");
  let variants = Array.isArray(current.variants) ? current.variants as Array<Record<string, unknown>> : [];
  try {
    variants = variants.map((variant) => {
      const externalId = typeof variant._id === "string" ? variant._id : "";
      const submitted = externalId ? field(form, `variant_cost_${externalId}`, 32) : "";
      const variantCostCandidate = submitted ? safeNumber(submitted, "variant_cost") : safeNumber(String(variant.supplier_cost_egp ?? ""), "variant_cost", true);
      const rawVariantStock = externalId ? field(form, `variant_stock_${externalId}`, 16) : "";
      const variantStock = rawVariantStock ? Number(rawVariantStock) : (typeof variant.stock_quantity === "number" ? variant.stock_quantity : null);
      if (variantStock !== null && (!Number.isInteger(variantStock) || variantStock < 0 || variantStock > 1_000_000)) throw new Error("variant_stock_invalid");
      const variantAvailable = isLocalSupplierVariantAvailable(variant.is_available === true, variantStock, stock);
      const variantCost = resolveLocalSupplierVariantCost(variantCostCandidate, variantAvailable, supplierCost);
      return { ...variant, supplier_cost_egp: variantCost, stock_quantity: variantStock };
    });
  } catch {
    localProductResultRedirect(form, id, "product-input-invalid");
  }
  if (status === "published" && variants.some((variant) => variant.is_available === true && (typeof variant.stock_quantity !== "number" || variant.stock_quantity > 0) && (typeof variant._id !== "string" || typeof variant.supplier_cost_egp !== "number" || variant.supplier_cost_egp <= 0))) localProductResultRedirect(form, id, "product-needs-cost-or-availability");
  const currentSourcePayload = current.source_payload && typeof current.source_payload === "object" && !Array.isArray(current.source_payload)
    ? current.source_payload as Record<string, unknown>
    : {};
  const pricingReference = salePrice === null ? currentSourcePayload.pricing_reference : {
    shipping_provider_id: current.provider_id,
    shipping_external_id: shippingExternalId || null,
    shipping_cost_egp: shippingCost,
    supplier_cost_egp: supplierCost,
    landed_cost_egp: Number(supplierCost!.toFixed(2)),
    profit_percent: profitPercent,
    sale_price_egp: salePrice,
    expected_profit_egp: Number((salePrice - supplierCost!).toFixed(2)),
    updated_at: new Date().toISOString(),
  };
  const productUpdate: Record<string, unknown> = {
    supplier_cost_egp: supplierCost,
    manual_stock_quantity: stock,
    variants,
    source_payload: { ...currentSourcePayload, ...(pricingReference ? { pricing_reference: pricingReference } : {}) },
    source_status: status,
    approved_by: status === "published" ? user.id : null,
    approved_at: status === "published" ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  if (form.has("product_name")) productUpdate.name = { ...objectValue(current.name), ar: productName };
  if (form.has("product_description")) productUpdate.description = { ...objectValue(current.description), ar: productDescription };
  if (productImages) productUpdate.images = productImages;
  const { data: assignedStoreId, error: categoryError } = await db.rpc("set_local_dropship_product_category", {
    p_source_product_id: id,
    p_category_id: selectedCategoryId,
  });
  if (categoryError || !assignedStoreId) {
    const result = localCategoryAssignmentFailureResult(categoryError);
    console.error("Local supplier category assignment failed", {
      productId: id,
      code: categoryError?.code ?? "empty_result",
      databaseMessage: categoryError?.message.replace(/\s+/g, " ").slice(0, 240) ?? null,
      result,
    });
    localProductResultRedirect(form, id, result);
  }
  const { error } = await admin.from("local_dropship_products").update(productUpdate).eq("id", id);
  if (error) {
    console.error("Local supplier product save failed", { productId: id, code: error.code });
    if (status === "published" && current.source_status === "published" && !current.platform_product_id) {
      const rolledBack = await returnFailedLocalPublicationToReview(admin, id);
      if (!rolledBack) localProductResultRedirect(form, id, "publish-rollback-failed");
    }
    localProductResultRedirect(form, id, "product-source-save-failed");
  }
  if (status === "published") {
    const { data: platformProductId, error: publishError } = await db.rpc("publish_local_dropship_product", {
      p_source_product_id: id,
      p_category_id: selectedCategoryId,
    });
    if (publishError || !platformProductId) {
      const failure = localPublicationFailureResult(publishError ? { code: publishError.code, message: publishError.message } : null);
      console.error("Local supplier publication RPC failed", {
        productId: id,
        code: publishError?.code ?? "empty_result",
        databaseMessage: publishError?.message.replace(/\s+/g, " ").slice(0, 240) ?? null,
        reason: failure.result,
        constraint: failure.constraint,
      });
      const rolledBack = await returnFailedLocalPublicationToReview(admin, id);
      if (!rolledBack) localProductResultRedirect(form, id, "publish-rollback-failed");
      localProductResultRedirect(form, id, failure.result, failure.constraint);
    }
    const { error: restoreVisibilityError } = await admin.from("products")
      .update({ admin_deleted_at: null })
      .eq("id", platformProductId);
    if (restoreVisibilityError) {
      console.error("Local supplier product visibility restore failed", { productId: id, code: restoreVisibilityError.code });
      const rolledBack = await returnFailedLocalPublicationToReview(admin, id);
      localProductResultRedirect(form, id, rolledBack ? "publish-verification-failed" : "publish-rollback-failed");
    }
    const [{ data: platformProduct, error: platformProductError }, { data: sourceLink, error: sourceLinkError }, { data: mapping, error: mappingError }] = await Promise.all([
      admin.from("products")
        .select("id,vendor_id,catalog_scope,local_store_id,category_id,is_available,admin_deleted_at")
        .eq("id", platformProductId)
        .maybeSingle(),
      admin.from("local_dropship_products")
        .select("platform_product_id,category_id")
        .eq("id", id)
        .maybeSingle(),
      admin.from("local_dropship_platform_store_products")
        .select("product_id,source_status")
        .eq("source_product_id", id)
        .maybeSingle(),
    ]);
    const { data: localStore, error: localStoreError } = platformProduct?.local_store_id
      ? await admin.from("local_category_stores").select("id,store_slug,category_id,status").eq("id", platformProduct.local_store_id).maybeSingle()
      : { data: null, error: null };
    if (platformProductError || sourceLinkError || mappingError || localStoreError) {
      console.error("Local supplier publication verification query failed", {
        productId: id,
        platformProductCode: platformProductError?.code ?? null,
        sourceLinkCode: sourceLinkError?.code ?? null,
        mappingCode: mappingError?.code ?? null,
        storeCode: localStoreError?.code ?? null,
      });
      const rolledBack = await returnFailedLocalPublicationToReview(admin, id);
      localProductResultRedirect(form, id, rolledBack ? "publish-verification-failed" : "publish-rollback-failed");
    }
    if (
      !platformProduct || !sourceLink || !mapping || !localStore
      || platformProduct.vendor_id !== null || platformProduct.catalog_scope !== "local"
      || platformProduct.category_id !== selectedCategoryId || localStore.category_id !== selectedCategoryId
      || localStore.store_slug === "local-products"
      || localStore.status !== "active" || !platformProduct.is_available
      || platformProduct.admin_deleted_at !== null
      || sourceLink.platform_product_id !== platformProductId || sourceLink.category_id !== selectedCategoryId
      || mapping.product_id !== platformProductId || mapping.source_status !== "active"
    ) {
      console.error("Local supplier publication relationship verification failed", {
        productId: id,
        hasPlatformProduct: Boolean(platformProduct),
        hasSourceLink: Boolean(sourceLink),
        hasMapping: Boolean(mapping),
        hasLocalStore: Boolean(localStore),
      });
      const rolledBack = await returnFailedLocalPublicationToReview(admin, id);
      localProductResultRedirect(form, id, rolledBack ? "publish-link-invalid" : "publish-rollback-failed");
    }
  } else if (status === "paused" || status === "archived") {
    await admin.from("local_dropship_platform_store_products").update({ source_status: "paused", updated_at: new Date().toISOString() }).eq("source_product_id", id);
  }
  await admin.from("local_dropship_product_events").insert({ product_id: id, event_type: status === "published" ? "published" : status === "paused" ? "paused" : "reviewed", previous_status: current.source_status, next_status: status, created_by: user.id });
  revalidatePath("/admin/local-dropshipping");
  revalidatePath("/api/local-products");
  revalidatePath("/merchant/supplier-products");
  localProductResultRedirect(form, id, "product-saved");
}

export async function addLocalSupplierProductToStore(form: FormData) {
  const { db } = await requireMerchant("/merchant/supplier-products");
  const productId = field(form, "product_id", 40);
  const markupRaw = field(form, "markup_egp", 32);
  const priceRaw = field(form, "sale_price", 32);
  const categoryId = field(form, "category_id", 40);
  if (!/^[0-9a-f-]{36}$/i.test(productId) || !/^[0-9a-f-]{36}$/i.test(categoryId)) redirect("/merchant/supplier-products?result=invalid");
  let markup: number;
  let salePrice: number;
  try {
    markup = safeNumber(markupRaw, "markup") ?? 0;
    salePrice = safeNumber(priceRaw, "sale_price") ?? 0;
    if (salePrice <= 0) throw new Error("sale_price_invalid");
  } catch {
    redirect("/merchant/supplier-products?result=invalid");
  }
  const { error } = await db.rpc("add_local_dropship_product_to_store", { p_source_product_id: productId, p_markup_egp: markup, p_sale_price: salePrice, p_category_id: categoryId });
  if (error) {
    const result = error.code === "23505" ? "already-added" : error.code === "42501" ? "store-unavailable" : "not-available";
    redirect(`/merchant/supplier-products?result=${result}`);
  }
  revalidatePath("/merchant/products");
  revalidatePath("/merchant/supplier-products");
  redirect("/merchant/supplier-products?result=added");
}

export async function recordLocalSupplierSettlement(form: FormData) {
  const { user } = await requireAdminPermission("payments.manage", "/admin/local-dropshipping/orders");
  const supplierOrderId = field(form, "supplier_order_id", 40);
  const settlementType = field(form, "settlement_type", 32);
  let amount: number | null;
  try { amount = safeNumber(field(form, "amount", 32), "amount"); } catch { adminUnavailableRedirect("settlement-invalid"); }
  if (!/^[0-9a-f-]{36}$/i.test(supplierOrderId) || !["supplier_payable","supplier_paid","cod_collected","refund","platform_commission"].includes(settlementType) || !amount || amount <= 0) adminUnavailableRedirect("settlement-invalid");
  const admin = createAdminClient();
  if (!admin) adminUnavailableRedirect("service-unavailable");
  const { data: supplierOrder } = await admin.from("local_dropship_orders").select("vendor_id,local_store_id,status").eq("id", supplierOrderId).maybeSingle();
  if (!supplierOrder) adminUnavailableRedirect("supplier-order-not-found");
  const idempotency = `manual:${supplierOrderId}:${settlementType}:${amount}:${field(form, "reference", 100) || "none"}`;
  const { error } = await admin.from("local_dropship_settlements").insert({
    supplier_order_id: supplierOrderId, vendor_id: supplierOrder.vendor_id, local_store_id: supplierOrder.local_store_id, settlement_type: settlementType, amount,
    currency: "EGP", reference: field(form, "reference", 100) || null, note: field(form, "note", 500),
    idempotency_key: idempotency, recorded_by: user.id,
  });
  if (error && error.code !== "23505") adminUnavailableRedirect("settlement-save-failed");
  revalidatePath("/admin/local-dropshipping/orders");
  adminUnavailableRedirect("settlement-saved");
}

export async function dispatchSafkaSupplierOrder(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/local-dropshipping/orders");
  const supplierOrderId = field(form, "supplier_order_id", 40);
  let total: number | null;
  let commission: number | null;
  try {
    total = safeNumber(field(form, "provider_total", 32), "provider_total");
    commission = safeNumber(field(form, "provider_commission", 32), "provider_commission");
  } catch {
    adminUnavailableRedirect("dispatch-input-invalid");
  }
  const governorateId = field(form, "shipping_governorate_id", 80);
  const cityId = field(form, "shipping_city_id", 80);
  if (!/^[0-9a-f-]{36}$/i.test(supplierOrderId) || !governorateId || !cityId || total === null || commission === null) adminUnavailableRedirect("dispatch-input-invalid");

  const [{ data: supplierOrder, error: orderError }, apiKey] = await Promise.all([
    db.from("local_dropship_orders").select("id,order_id,provider_id,status,external_order_id").eq("id", supplierOrderId).maybeSingle(),
    readSafkaApiKey(),
  ]);
  if (orderError || !supplierOrder || supplierOrder.provider_id !== "safka") adminUnavailableRedirect("supplier-order-not-found");
  if (supplierOrder.external_order_id || ["accepted", "preparing", "shipped", "delivered", "cancelled", "returned"].includes(supplierOrder.status)) adminUnavailableRedirect("duplicate-send-blocked");

  const admin = createAdminClient();
  if (!admin) adminUnavailableRedirect("service-unavailable");
  const [
    { data: order, error: orderReadError },
    { data: items, error: itemsError },
    { data: provider, error: providerError },
  ] = await Promise.all([
    admin.from("orders").select("id,customer_id,address_id,order_number,notes,status,payment_status,payment_method").eq("id", supplierOrder.order_id).maybeSingle(),
    admin.from("local_dropship_order_items").select("external_product_id,external_variant_id,quantity").eq("supplier_order_id", supplierOrder.id),
    admin.from("local_dropship_providers").select("customer_cod_supported").eq("id", supplierOrder.provider_id).maybeSingle(),
  ]);
  if (orderReadError || itemsError || providerError || !order || !provider || !items?.length || items.some((item) => !item.external_variant_id)) adminUnavailableRedirect("supplier-order-needs-review");
  const dispatchBlockReason = getLocalSupplierDispatchBlockReason({
    orderStatus: order.status,
    paymentStatus: order.payment_status,
    paymentMethod: order.payment_method,
    customerCodSupported: provider.customer_cod_supported,
  });
  if (dispatchBlockReason === "order_cancelled") adminUnavailableRedirect("supplier-order-cancelled");
  if (dispatchBlockReason === "payment_reversed") adminUnavailableRedirect("supplier-order-payment-reversed");
  if (dispatchBlockReason === "payment_not_confirmed") adminUnavailableRedirect("supplier-order-payment-not-confirmed");
  if (dispatchBlockReason === "cash_not_supported") adminUnavailableRedirect("supplier-cod-not-supported");
  const [{ data: customer }, { data: address }] = await Promise.all([
    admin.from("profiles").select("full_name,phone").eq("id", order.customer_id).maybeSingle(),
    order.address_id ? admin.from("addresses").select("line1,line2,city,phone").eq("id", order.address_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const phone = String(address?.phone || customer?.phone || "").trim();
  const addressLine = [address?.line1, address?.line2, address?.city].map((part) => String(part ?? "").trim()).filter(Boolean).join("، ");
  if (!customer?.full_name || phone.length < 7 || addressLine.length < 5) adminUnavailableRedirect("customer-shipping-invalid");

  const api = createSafkaClient(apiKey);
  try {
    const products = [...new Set(items.map((item) => item.external_product_id))];
    for (const productId of products) {
      const product = await api.getProduct(productId);
      if (product.is_active === false) adminUnavailableRedirect("supplier-product-unavailable");
      for (const item of items.filter((line) => line.external_product_id === productId)) {
        const property = Array.isArray(product.properties) ? product.properties.find((entry) => entry && typeof entry === "object" && (entry as { _id?: string })._id === item.external_variant_id) as { is_available?: boolean } | undefined : undefined;
        if (!property || property.is_available !== true) adminUnavailableRedirect("supplier-variant-unavailable");
      }
    }
  } catch (error) {
    if (error instanceof SafkaApiError) adminUnavailableRedirect(error.code === "safka_auth_failed" ? "safka-auth-failed" : "supplier-preflight-failed");
    throw error;
  }
  const { error: claimError } = await db.rpc("claim_local_dropship_order", {
    p_order_id: supplierOrder.id, p_shipping_governorate_id: governorateId, p_shipping_city_id: cityId,
    p_provider_total: total, p_provider_commission: commission,
  });
  if (claimError) adminUnavailableRedirect(claimError.code === "23505" ? "duplicate-send-blocked" : "supplier-order-claim-failed");
  try {
    const result = await api.createOrder({
      client_name: String(customer.full_name).trim(), client_phone1: phone, client_phone2: "", client_address: addressLine,
      shipping_governorate: governorateId, city: cityId, total, commission,
      note: [order.order_number, order.notes].filter(Boolean).join(" · ").slice(0, 1000),
      items: items.map((item) => ({ product: item.external_product_id, property: item.external_variant_id!, qty: item.quantity })),
    });
    const { error } = await db.rpc("finish_local_dropship_order_dispatch", {
      p_order_id: supplierOrder.id, p_external_order_id: result.externalId,
      p_external_serial_number: result.serialNumber, p_response_metadata: { status: result.status },
    });
    if (error) adminUnavailableRedirect("supplier-response-save-failed");
  } catch (error) {
    const uncertain = error instanceof SafkaApiError ? error.uncertain : true;
    const errorCode = error instanceof SafkaApiError ? error.code : "safka_order_dispatch_uncertain";
    await db.rpc("fail_local_dropship_order_dispatch", { p_order_id: supplierOrder.id, p_safe_error_code: errorCode, p_uncertain: uncertain });
    adminUnavailableRedirect(uncertain ? "supplier-dispatch-manual-review" : "supplier-dispatch-rejected");
  }
  revalidatePath("/admin/local-dropshipping/orders");
  revalidatePath(`/merchant/orders/${supplierOrder.order_id}`);
  adminUnavailableRedirect("supplier-order-accepted");
}

export async function dispatchMsweqSupplierOrder(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/local-dropshipping/orders");
  const supplierOrderId = field(form, "supplier_order_id", 40);
  const governorateCode = field(form, "shipping_governorate_code", 60).toUpperCase();
  let shippingFee: number | null;
  try {
    shippingFee = safeNumber(field(form, "provider_total", 32), "provider_total");
  } catch {
    adminUnavailableRedirect("dispatch-input-invalid");
  }
  if (!/^[0-9a-f-]{36}$/i.test(supplierOrderId) || !/^[A-Z]{2,10}$/.test(governorateCode) || shippingFee === null) {
    adminUnavailableRedirect("dispatch-input-invalid");
  }
  const { data: supplierOrder, error: orderError } = await db
    .from("local_dropship_orders")
    .select("id,order_id,provider_id,status,external_order_id")
    .eq("id", supplierOrderId)
    .maybeSingle();
  if (orderError || !supplierOrder || supplierOrder.provider_id !== "msweq") adminUnavailableRedirect("supplier-order-not-found");
  if (supplierOrder.external_order_id || ["accepted", "preparing", "shipped", "delivered", "cancelled", "returned"].includes(supplierOrder.status)) {
    adminUnavailableRedirect("duplicate-send-blocked");
  }
  const admin = createAdminClient();
  if (!admin) adminUnavailableRedirect("service-unavailable");
  const [{ data: order, error: orderReadError }, { data: items, error: itemsError }, { data: provider, error: providerError }] = await Promise.all([
    admin.from("orders").select("id,customer_id,address_id,order_number,notes,status,payment_status,payment_method").eq("id", supplierOrder.order_id).maybeSingle(),
    admin.from("local_dropship_order_items").select("external_product_id,external_variant_id,quantity,customer_unit_price").eq("supplier_order_id", supplierOrder.id),
    admin.from("local_dropship_providers").select("customer_cod_supported").eq("id", "msweq").maybeSingle(),
  ]);
  if (orderReadError || itemsError || providerError || !order || !provider || !items?.length || items.some((item) => !item.external_variant_id)) {
    adminUnavailableRedirect("supplier-order-needs-review");
  }
  const dispatchBlockReason = getLocalSupplierDispatchBlockReason({
    orderStatus: order.status,
    paymentStatus: order.payment_status,
    paymentMethod: order.payment_method,
    customerCodSupported: provider.customer_cod_supported,
  });
  if (dispatchBlockReason) {
    adminUnavailableRedirect(dispatchBlockReason === "order_cancelled" ? "supplier-order-cancelled"
      : dispatchBlockReason === "payment_reversed" ? "supplier-order-payment-reversed"
        : dispatchBlockReason === "payment_not_confirmed" ? "supplier-order-payment-not-confirmed"
          : "supplier-cod-not-supported");
  }
  const [{ data: customer }, { data: address }] = await Promise.all([
    admin.from("profiles").select("full_name,phone").eq("id", order.customer_id).maybeSingle(),
    order.address_id ? admin.from("addresses").select("line1,line2,city,phone").eq("id", order.address_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const phone = String(address?.phone || customer?.phone || "").replace(/[()\s-]/g, "");
  const city = String(address?.city || "").trim();
  const addressLine = [address?.line1, address?.line2, city].map((part) => String(part ?? "").trim()).filter(Boolean).join("، ");
  if (!customer?.full_name || !/^(\+20)?(010|011|012|015)\d{8}$/.test(phone) || city.length < 2 || addressLine.length < 8) {
    adminUnavailableRedirect("customer-shipping-invalid");
  }
  const credentials = await readMsweqCredentials();
  const api = createMsweqClient(credentials);
  let stock;
  try {
    stock = await api.getStock();
  } catch (error) {
    const uncertain = error instanceof MsweqApiError ? error.uncertain : true;
    await db.rpc("fail_local_dropship_order_dispatch", {
      p_order_id: supplierOrder.id,
      p_safe_error_code: error instanceof MsweqApiError ? error.code : "msweq_preflight_uncertain",
      p_uncertain: uncertain,
    });
    adminUnavailableRedirect("supplier-preflight-failed");
  }
  const stockBySku = new Map(stock.map((item) => [item.sku, item.available]));
  if (items.some((item) => (stockBySku.get(item.external_variant_id) ?? 0) < item.quantity)) {
    adminUnavailableRedirect("supplier-stock-unavailable");
  }
  const { error: claimError } = await db.rpc("claim_local_dropship_order", {
    p_order_id: supplierOrder.id,
    p_shipping_governorate_id: governorateCode,
    p_shipping_city_id: city,
    p_provider_total: shippingFee,
    p_provider_commission: 0,
  });
  if (claimError) adminUnavailableRedirect(claimError.code === "23505" ? "duplicate-send-blocked" : "supplier-order-claim-failed");
  const externalId = `MATJARK-${supplierOrder.id}`;
  const lines = items.map((item) => ({
    sku: item.external_variant_id!,
    qty: item.quantity,
    unit_price: Number(item.customer_unit_price).toFixed(2),
  }));
  const itemsTotal = lines.reduce((sum, line) => sum + Number(line.unit_price) * line.qty, 0);
  try {
    const msweqOrder = await api.createOrder({
      external_id: externalId,
      customer_name: customer.full_name.trim(),
      customer_phone: phone,
      governorate: governorateCode,
      city,
      address: addressLine,
      lines,
      shipping_fee: shippingFee.toFixed(2),
      discount: "0",
      paid_online: false,
      total: (itemsTotal + shippingFee).toFixed(2),
      notes: [order.order_number, order.notes].filter(Boolean).join(" · ").slice(0, 300),
    });
    const { error } = await db.rpc("finish_local_dropship_order_dispatch", {
      p_order_id: supplierOrder.id,
      p_external_order_id: msweqOrder.number,
      p_external_serial_number: msweqOrder.external_id,
      p_response_metadata: msweqOrder as unknown as Record<string, unknown>,
    });
    if (error) adminUnavailableRedirect("supplier-response-save-failed");
  } catch (error) {
    const uncertain = error instanceof MsweqApiError ? error.uncertain : true;
    const code = error instanceof MsweqApiError ? error.code : "msweq_order_dispatch_uncertain";
    await db.rpc("fail_local_dropship_order_dispatch", {
      p_order_id: supplierOrder.id,
      p_safe_error_code: code,
      p_uncertain: uncertain,
    });
    adminUnavailableRedirect(uncertain ? "supplier-dispatch-manual-review" : "supplier-dispatch-rejected");
  }
  revalidatePath("/admin/local-dropshipping/orders");
  revalidatePath(`/merchant/orders/${supplierOrder.order_id}`);
  adminUnavailableRedirect("supplier-order-accepted");
}

export async function confirmManualLocalSupplierOrder(form: FormData) {
  const { db } = await requireAdminPermission("orders.manage", "/admin/local-dropshipping/orders");
  const supplierOrderId = field(form, "supplier_order_id", 40);
  const externalOrderId = field(form, "external_order_id", 180);
  const serialNumber = field(form, "external_serial_number", 180);
  if (!/^[0-9a-f-]{36}$/i.test(supplierOrderId) || !externalOrderId) adminUnavailableRedirect("manual-confirmation-invalid");
  const { error } = await db.rpc("record_manual_local_dropship_acceptance", {
    p_order_id: supplierOrderId,
    p_external_order_id: externalOrderId,
    p_external_serial_number: serialNumber || null,
  });
  if (error) adminUnavailableRedirect(error.code === "23505" ? "duplicate-send-blocked" : "manual-confirmation-failed");
  revalidatePath("/admin/local-dropshipping/orders");
  adminUnavailableRedirect("manual-confirmation-saved");
}
