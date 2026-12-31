"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminPermission } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { CodPartnerApiError } from "@/lib/integrations/codpartner/client";
import {
  getCodPartnerClient,
  storeCodPartnerToken,
  acquireCodPartnerToken,
  withCodPartnerAuthRetry,
} from "@/lib/integrations/codpartner/auth";
import { buildCodPartnerPayload, type MatjarkOrderSource } from "@/lib/integrations/codpartner/order-payload";
import type { CodPartnerAreas, CodPartnerLeadOrderRequest } from "@/lib/integrations/codpartner/types";

const INTEGRATION_PAGE = "/admin/integrations/codpartner";
type UserDatabaseClient = Awaited<ReturnType<typeof createClient>>;

export async function testCodPartnerConnection() {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  try {
    const token = await acquireCodPartnerToken();
    await storeCodPartnerToken(token, user.id);
    const areas = await withCodPartnerAuthRetry((client) => client.getSupportedAreas());
    await saveShippingAreas(areas);
    const { error: updateError } = await admin.from("codpartner_connections").update({
      status: "connected",
      last_tested_at: new Date().toISOString(),
      last_error_code: null,
      updated_by: user.id,
    }).eq("id", 1);
    if (updateError) throw new Error("CODPARTNER_TEST_STATUS_SAVE_FAILED");
    await writeLog(admin, { operation: "connection_test", outcome: "success", actorId: user.id });
  } catch (error) {
    const code = errorCode(error);
    const { error: statusError } = await admin.from("codpartner_connections").upsert({
      id: 1,
      status: "error",
      last_error_code: code,
      last_tested_at: new Date().toISOString(),
      updated_by: user.id,
    }, { onConflict: "id" });
    if (statusError) throw new Error("CODPARTNER_TEST_STATUS_SAVE_FAILED");
    await writeLog(admin, { operation: "connection_test", outcome: "failure", errorCode: code, actorId: user.id });
    redirect(`${INTEGRATION_PAGE}?result=test_failed`);
  }
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=connected`);
}

export async function saveCodPartnerSettings(formData: FormData) {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const country = formText(formData, "customer_country", 100);
  const currency = formText(formData, "currency", 3).toUpperCase();
  if (!country || !/^[A-Z]{3}$/.test(currency)) redirect(`${INTEGRATION_PAGE}?result=settings_invalid`);

  const { data: connection, error: connectionError } = await admin.from("codpartner_connections")
    .select("shipping_areas_synced_at")
    .eq("id", 1)
    .maybeSingle();
  if (connectionError) throw new Error("CODPARTNER_SHIPPING_CACHE_READ_FAILED");
  if (!connection?.shipping_areas_synced_at) redirect(`${INTEGRATION_PAGE}?result=shipping_missing`);
  const { data: area, error: areaError } = await admin.from("codpartner_shipping_areas")
    .select("country_name")
    .eq("country_name", country)
    .eq("fetched_at", connection.shipping_areas_synced_at)
    .limit(1)
    .maybeSingle();
  if (areaError) throw new Error("CODPARTNER_SHIPPING_CACHE_READ_FAILED");
  if (!area) redirect(`${INTEGRATION_PAGE}?result=country_unsupported`);

  const { error } = await admin.from("codpartner_connections").upsert({
    id: 1,
    customer_country: country,
    currency,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) throw new Error("CODPARTNER_SETTINGS_SAVE_FAILED");
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=settings_saved`);
}

export async function saveCodPartnerShippingMapping(formData: FormData) {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const internalCountry = formText(formData, "internal_country", 80);
  const internalCity = formText(formData, "internal_city", 100);
  const partnerCountry = formText(formData, "partner_country", 100);
  const partnerCity = formText(formData, "partner_city", 100);
  const partnerZone = formText(formData, "partner_zone", 100);
  if (!internalCountry || !internalCity || !partnerCountry || !partnerCity) {
    redirect(`${INTEGRATION_PAGE}?result=mapping_invalid`);
  }
  const { data: connection, error: connectionError } = await admin.from("codpartner_connections")
    .select("shipping_areas_synced_at")
    .eq("id", 1)
    .maybeSingle();
  if (connectionError) throw new Error("CODPARTNER_SHIPPING_CACHE_READ_FAILED");
  if (!connection?.shipping_areas_synced_at) redirect(`${INTEGRATION_PAGE}?result=shipping_missing`);
  const { data: area, error: areaError } = await admin.from("codpartner_shipping_areas")
    .select("zones")
    .eq("country_name", partnerCountry)
    .eq("city_name", partnerCity)
    .eq("fetched_at", connection.shipping_areas_synced_at)
    .maybeSingle();
  if (areaError) throw new Error("CODPARTNER_SHIPPING_CACHE_READ_FAILED");
  if (!area) redirect(`${INTEGRATION_PAGE}?result=mapping_city_unsupported`);
  const zones = Array.isArray(area.zones) ? area.zones.filter((zone): zone is string => typeof zone === "string") : [];
  if (partnerZone && !zones.includes(partnerZone)) redirect(`${INTEGRATION_PAGE}?result=mapping_zone_unsupported`);
  const { error } = await admin.from("codpartner_shipping_mappings").upsert({
    internal_country: internalCountry,
    internal_city: internalCity,
    partner_country: partnerCountry,
    partner_city: partnerCity,
    partner_zone: partnerZone || null,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "internal_country,internal_city" });
  if (error) throw new Error("CODPARTNER_SHIPPING_MAPPING_SAVE_FAILED");
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=mapping_saved`);
}

export async function deleteCodPartnerShippingMapping(formData: FormData) {
  await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const internalCountry = formText(formData, "internal_country", 80);
  const internalCity = formText(formData, "internal_city", 100);
  if (!internalCountry || !internalCity) redirect(`${INTEGRATION_PAGE}?result=mapping_invalid`);
  const { error } = await admin.from("codpartner_shipping_mappings")
    .delete()
    .eq("internal_country", internalCountry)
    .eq("internal_city", internalCity);
  if (error) throw new Error("CODPARTNER_SHIPPING_MAPPING_DELETE_FAILED");
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=mapping_deleted`);
}

export async function setCodPartnerEnabled(formData: FormData) {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const enabled = formData.get("enabled") === "true";
  if (enabled) {
    const { data: connection, error } = await admin.from("codpartner_connections")
      .select("status,customer_country,currency,access_token_ciphertext")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw new Error("CODPARTNER_SETTINGS_READ_FAILED");
    if (connection?.status !== "connected" || !connection.customer_country || !connection.currency || !connection.access_token_ciphertext) {
      redirect(`${INTEGRATION_PAGE}?result=configure_first`);
    }
  }
  const { error } = await admin.from("codpartner_connections")
    .update({ enabled, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) throw new Error("CODPARTNER_ENABLE_FAILED");
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=${enabled ? "enabled" : "disabled"}`);
}

export async function disconnectCodPartner() {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const { error } = await admin.from("codpartner_connections").upsert({
    id: 1,
    enabled: false,
    status: "disconnected",
    access_token_ciphertext: null,
    refresh_token_ciphertext: null,
    access_token_expires_at: null,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) throw new Error("CODPARTNER_DISCONNECT_FAILED");
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=disconnected`);
}

export async function syncCodPartnerShippingAreas() {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  try {
    const areas = await withCodPartnerAuthRetry((client) => client.getSupportedAreas());
    await saveShippingAreas(areas);
    await writeLog(admin, { operation: "shipping_sync", outcome: "success", actorId: user.id });
  } catch (error) {
    const code = errorCode(error);
    await writeLog(admin, { operation: "shipping_sync", outcome: "failure", errorCode: code, actorId: user.id });
    redirect(`${INTEGRATION_PAGE}?result=shipping_failed`);
  }
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=shipping_updated`);
}

export async function registerCodPartnerWebhook() {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const webhookUrl = process.env.CODPARTNER_WEBHOOK_URL?.trim();
  const webhookToken = process.env.CODPARTNER_WEBHOOK_TOKEN?.trim();
  if (!webhookUrl || !webhookToken || !webhookUrl.startsWith("https://")) {
    redirect(`${INTEGRATION_PAGE}?result=webhook_config_missing`);
  }
  try {
    await withCodPartnerAuthRetry((client) => client.registerWebhook(webhookUrl, webhookToken));
    const { error } = await admin.from("codpartner_connections").upsert({
      id: 1,
      webhook_registered_at: new Date().toISOString(),
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error) throw new Error("CODPARTNER_WEBHOOK_STATUS_SAVE_FAILED");
    await writeLog(admin, { operation: "webhook_register", outcome: "success", actorId: user.id });
  } catch (error) {
    const code = errorCode(error);
    await writeLog(admin, { operation: "webhook_register", outcome: "failure", errorCode: code, actorId: user.id });
    redirect(`${INTEGRATION_PAGE}?result=webhook_failed`);
  }
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=webhook_registered`);
}

export async function deleteCodPartnerWebhook(formData: FormData) {
  const { user } = await requireAdminPermission("system.manage", INTEGRATION_PAGE);
  const admin = requireServiceClient();
  const rawId = formText(formData, "webhook_id", 10);
  const id = Number(rawId);
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id < 1) {
    redirect(`${INTEGRATION_PAGE}?result=webhook_id_invalid`);
  }
  try {
    await withCodPartnerAuthRetry((client) => client.deleteWebhook(id));
    const { error } = await admin.from("codpartner_connections").update({ webhook_registered_at: null }).eq("id", 1);
    if (error) throw new Error("CODPARTNER_WEBHOOK_STATUS_SAVE_FAILED");
    await writeLog(admin, { operation: "webhook_delete", outcome: "success", actorId: user.id });
  } catch (error) {
    const code = errorCode(error);
    await writeLog(admin, { operation: "webhook_delete", outcome: "failure", errorCode: code, actorId: user.id });
    redirect(`${INTEGRATION_PAGE}?result=webhook_failed`);
  }
  revalidatePath(INTEGRATION_PAGE);
  redirect(`${INTEGRATION_PAGE}?result=webhook_deleted`);
}

export async function sendCodPartnerRecord(formData: FormData) {
  const { db, user } = await requireAdminPermission("orders.manage", `${INTEGRATION_PAGE}/orders`);
  const admin = requireServiceClient();
  const orderIds = [...new Set(formData.getAll("order_id").map(String).filter((value) => /^[0-9a-f-]{36}$/i.test(value)))];
  const kind = formText(formData, "kind", 10);
  if (!orderIds.length || (kind !== "lead" && kind !== "order")) {
    redirect(`${INTEGRATION_PAGE}/orders?result=selection_invalid`);
  }

  const results: string[] = [];
  for (const orderId of orderIds.slice(0, 25)) {
    results.push(await sendOneCodPartnerRecord({ db, admin, actorId: user.id, orderId, kind }));
  }
  revalidatePath(`${INTEGRATION_PAGE}/orders`);
  const result = results.every((value) => value === "sent") ? "sent"
    : results.some((value) => value === "uncertain") ? "uncertain"
      : results.some((value) => value === "failed") ? "failed" : "already_sent";
  redirect(`${INTEGRATION_PAGE}/orders?result=${result}&count=${results.length}`);
}

async function sendOneCodPartnerRecord(input: {
  db: UserDatabaseClient;
  admin: NonNullable<ReturnType<typeof createAdminClient>>;
  actorId: string;
  orderId: string;
  kind: "lead" | "order";
}) {
  const { db, admin, actorId, orderId, kind } = input;
  const { data: connection, error: connectionError } = await admin.from("codpartner_connections")
    .select("enabled,customer_country,currency,status,shipping_areas_synced_at")
    .eq("id", 1)
    .maybeSingle();
  if (connectionError) throw new Error("CODPARTNER_SETTINGS_READ_FAILED");
  if (!connection?.enabled || connection.status !== "connected") {
    return await recordActionFailure(input, "CODPARTNER_NOT_CONNECTED");
  }
  if (!connection.customer_country || !connection.currency || !connection.shipping_areas_synced_at) {
    return await recordActionFailure(input, "CODPARTNER_SETTINGS_INCOMPLETE");
  }

  const { data: order, error: orderError } = await db.from("orders")
    .select("id,order_number,status,created_at,notes,address:addresses(country,city,line1,line2,latitude,longitude),items:order_items(quantity,unit_price,product:products(sku),variant:product_variants(sku))")
    .eq("id", orderId)
    .maybeSingle();
  if (orderError) throw new Error("CODPARTNER_ORDER_READ_FAILED");
  if (!order) return await recordActionFailure(input, "CODPARTNER_ORDER_NOT_FOUND");

  if (kind === "order" && !["accepted", "preparing", "ready"].includes(order.status)) {
    return await recordActionFailure(input, "CODPARTNER_ORDER_NOT_ELIGIBLE");
  }
  if (kind === "lead" && ["cancelled", "refunded", "delivered"].includes(order.status)) {
    return await recordActionFailure(input, "CODPARTNER_ORDER_NOT_ELIGIBLE");
  }

  const { data: contactRows, error: contactError } = await db.rpc("get_admin_order_customer_contacts", { p_order_ids: [orderId] });
  if (contactError) throw new Error("CODPARTNER_CUSTOMER_READ_FAILED");
  const contact = contactRows?.[0];
  if (!contact) return await recordActionFailure(input, "CODPARTNER_CUSTOMER_INCOMPLETE");

  const { data: areaRows, error: areasError } = await admin.from("codpartner_shipping_areas")
    .select("country_name,city_name,zones,fetched_at");
  if (areasError) throw new Error("CODPARTNER_SHIPPING_CACHE_READ_FAILED");
  const areas = areasFromRows((areaRows ?? []).filter((row) =>
    row.fetched_at === connection.shipping_areas_synced_at,
  ));
  const sourceAddress = Array.isArray(order.address) ? order.address[0] ?? null : order.address;
  const { data: mapping, error: mappingError } = sourceAddress?.country && sourceAddress.city
    ? await admin.from("codpartner_shipping_mappings")
      .select("partner_country,partner_city,partner_zone")
      .eq("internal_country", sourceAddress.country)
      .eq("internal_city", sourceAddress.city)
      .maybeSingle()
    : { data: null, error: null };
  if (mappingError) throw new Error("CODPARTNER_SHIPPING_MAPPING_READ_FAILED");
  let payload: CodPartnerLeadOrderRequest;
  try {
    payload = buildCodPartnerPayload({
      ...order,
      address: sourceAddress,
      customer: contact,
      items: order.items ?? [],
    } as MatjarkOrderSource, {
      customer_country: connection.customer_country,
      currency: connection.currency,
      mapping,
    }, areas);
  } catch (error) {
    const code = errorCode(error);
    await persistValidationFailure(admin, orderId, kind, actorId, code);
    await writeLog(admin, { orderId, operation: kind === "lead" ? "lead_create" : "order", outcome: "failure", errorCode: code, actorId });
    return "failed";
  }

  if (kind === "order") {
    const { data: lead, error: leadError } = await admin.from("codpartner_orders")
      .select("status,external_reference")
      .eq("order_id", orderId)
      .eq("kind", "lead")
      .maybeSingle();
    if (leadError) throw new Error("CODPARTNER_LEAD_STATE_READ_FAILED");
    if (lead && (lead.status === "sending" || lead.status === "uncertain" || lead.external_reference)) {
      return await recordActionFailure(input, "CODPARTNER_LEAD_ALREADY_EXISTS");
    }
  }

  const { data: record, error: recordError } = await admin.from("codpartner_orders")
    .select("id,status,external_reference,attempt_count")
    .eq("order_id", orderId)
    .eq("kind", kind)
    .maybeSingle();
  if (recordError) throw new Error("CODPARTNER_ORDER_STATE_READ_FAILED");
  if (kind === "lead" && record?.external_reference
      && ["succeeded", "failed"].includes(record.status)) {
    return await updateExistingLead(input, payload, record);
  }
  if (record?.status === "deleted") return "already_sent";
  if (record?.status === "succeeded" || record?.status === "sending" || record?.status === "uncertain") return "already_sent";

  try {
    await getCodPartnerClient();
  } catch (error) {
    const code = errorCode(error);
    await persistValidationFailure(admin, orderId, kind, actorId, code);
    await writeLog(admin, { orderId, operation: kind === "lead" ? "lead_create" : "order", outcome: "failure", errorCode: code, actorId });
    return "failed";
  }

  const now = new Date().toISOString();
  if (record) {
    const { data: claimed, error } = await admin.from("codpartner_orders").update({
      status: "sending",
      attempt_count: record.attempt_count + 1,
      last_attempt_at: now,
      last_error_code: null,
      updated_at: now,
    }).eq("id", record.id).in("status", ["not_sent", "failed", "deleted"]).select("id").maybeSingle();
    if (error) throw new Error("CODPARTNER_ORDER_CLAIM_FAILED");
    if (!claimed) return "already_sent";
  } else {
    const { error } = await admin.from("codpartner_orders").insert({
      order_id: orderId,
      kind,
      status: "sending",
      attempt_count: 1,
      last_attempt_at: now,
      created_by: actorId,
    });
    if (error?.code === "23505") return "already_sent";
    if (error) throw new Error("CODPARTNER_ORDER_CLAIM_FAILED");
  }

  let response;
  try {
    response = await withCodPartnerAuthRetry((freshClient) =>
      kind === "lead" ? freshClient.createLead(payload) : freshClient.createOrder(payload));
    if (response.success !== true || !response.data?.reference) throw new CodPartnerApiError("CODPARTNER_CREATE_RESPONSE_INVALID");
  } catch (error) {
    const code = errorCode(error);
    const uncertain = !isDefinitiveCodPartnerFailure(error);
    const { error: stateError } = await admin.from("codpartner_orders").update({
      status: uncertain ? "uncertain" : "failed",
      last_error_code: code,
      updated_at: new Date().toISOString(),
    }).eq("order_id", orderId).eq("kind", kind);
    if (stateError) throw new Error("CODPARTNER_ORDER_RESULT_SAVE_FAILED");
    await writeLog(admin, {
      orderId,
      operation: kind === "lead" ? "lead_create" : "order",
      outcome: uncertain ? "uncertain" : "failure",
      errorCode: code,
      actorId,
    });
    return uncertain ? "uncertain" : "failed";
  }

  const reference = response.data.reference;
  const { error: resultError } = await admin.from("codpartner_orders").update({
    status: "succeeded",
    external_reference: reference,
    external_id: response.data.id ?? null,
    sent_at: new Date().toISOString(),
    last_error_code: null,
    updated_at: new Date().toISOString(),
  }).eq("order_id", orderId).eq("kind", kind);
  if (resultError) {
    const { error: uncertainError } = await admin.from("codpartner_orders").update({
      status: "uncertain",
      external_reference: reference,
      external_id: response.data.id ?? null,
      last_error_code: "CODPARTNER_RESULT_SAVE_FAILED",
      updated_at: new Date().toISOString(),
    }).eq("order_id", orderId).eq("kind", kind);
    if (uncertainError) throw new Error("CODPARTNER_ORDER_RESULT_SAVE_FAILED");
    await writeLog(admin, { orderId, operation: kind === "lead" ? "lead_create" : "order", outcome: "uncertain", errorCode: "CODPARTNER_RESULT_SAVE_FAILED", actorId });
    return "uncertain";
  }
  const { error: syncError } = await admin.from("codpartner_connections").update({ last_sync_at: new Date().toISOString() }).eq("id", 1);
  if (syncError) throw new Error("CODPARTNER_LAST_SYNC_SAVE_FAILED");
  await writeLog(admin, { orderId, operation: kind === "lead" ? "lead_create" : "order", outcome: "success", actorId });
  return "sent";
}

async function updateExistingLead(
  input: Parameters<typeof sendOneCodPartnerRecord>[0],
  payload: CodPartnerLeadOrderRequest,
  record: { id: string; status: string; external_reference: string | null; attempt_count: number },
) {
  if (!record.external_reference) return "failed";
  const now = new Date().toISOString();
  const { data: claimed, error: claimError } = await input.admin.from("codpartner_orders").update({
    status: "sending",
    attempt_count: record.attempt_count + 1,
    last_attempt_at: now,
    updated_at: now,
  }).eq("id", record.id).in("status", ["succeeded", "failed"]).select("id").maybeSingle();
  if (claimError) throw new Error("CODPARTNER_LEAD_CLAIM_FAILED");
  if (!claimed) return "already_sent";
  try {
    await withCodPartnerAuthRetry((client) => client.updateLead(record.external_reference!, payload));
  } catch (error) {
    const code = errorCode(error);
    const uncertain = !isDefinitiveCodPartnerFailure(error);
    const { error: stateError } = await input.admin.from("codpartner_orders").update({
      status: uncertain ? "uncertain" : "failed",
      last_error_code: code,
      updated_at: new Date().toISOString(),
    }).eq("id", record.id);
    if (stateError) throw new Error("CODPARTNER_LEAD_RESULT_SAVE_FAILED");
    await writeLog(input.admin, {
      orderId: input.orderId,
      operation: "lead_update",
      outcome: uncertain ? "uncertain" : "failure",
      errorCode: code,
      actorId: input.actorId,
    });
    return uncertain ? "uncertain" : "failed";
  }
  const { error: resultError } = await input.admin.from("codpartner_orders").update({
    status: "succeeded",
    last_error_code: null,
    updated_at: new Date().toISOString(),
  }).eq("id", record.id);
  if (resultError) throw new Error("CODPARTNER_LEAD_RESULT_SAVE_FAILED");
  await writeLog(input.admin, { orderId: input.orderId, operation: "lead_update", outcome: "success", actorId: input.actorId });
  return "sent";
}

function areasFromRows(rows: Array<{ country_name: string; city_name: string; zones: unknown }>): CodPartnerAreas {
  const result: CodPartnerAreas = {};
  for (const row of rows) {
    result[row.country_name] ??= { cities: {} };
    const zones = Array.isArray(row.zones) ? row.zones.filter((zone): zone is string => typeof zone === "string") : [];
    result[row.country_name].cities[row.city_name] = { zones };
  }
  return result;
}

export async function deleteCodPartnerLead(formData: FormData) {
  const { user } = await requireAdminPermission("orders.manage", `${INTEGRATION_PAGE}/orders`);
  const admin = requireServiceClient();
  const orderId = formText(formData, "order_id", 36);
  const { data: record, error } = await admin.from("codpartner_orders")
    .select("id,status,external_reference,attempt_count")
    .eq("order_id", orderId)
    .eq("kind", "lead")
    .maybeSingle();
  if (error) throw new Error("CODPARTNER_LEAD_READ_FAILED");
  if (!record || record.status !== "succeeded" || !record.external_reference) {
    redirect(`${INTEGRATION_PAGE}/orders?result=lead_not_deletable`);
  }
  const { data: claimed, error: claimError } = await admin.from("codpartner_orders").update({
    status: "sending",
    attempt_count: record.attempt_count + 1,
    last_attempt_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", record.id).eq("status", "succeeded").select("id").maybeSingle();
  if (claimError) throw new Error("CODPARTNER_LEAD_CLAIM_FAILED");
  if (!claimed) redirect(`${INTEGRATION_PAGE}/orders?result=already_sent`);
  try {
    await withCodPartnerAuthRetry((client) => client.deleteLead(record.external_reference!));
  } catch (error) {
    const code = errorCode(error);
    const uncertain = !isDefinitiveCodPartnerFailure(error);
    const { error: stateError } = await admin.from("codpartner_orders").update({
      status: uncertain ? "uncertain" : "failed",
      last_error_code: code,
      updated_at: new Date().toISOString(),
    }).eq("id", record.id);
    if (stateError) throw new Error("CODPARTNER_LEAD_RESULT_SAVE_FAILED");
    await writeLog(admin, {
      orderId,
      operation: "lead_delete",
      outcome: uncertain ? "uncertain" : "failure",
      errorCode: code,
      actorId: user.id,
    });
    redirect(`${INTEGRATION_PAGE}/orders?result=${uncertain ? "uncertain" : "failed"}`);
  }
  const { error: deleteStateError } = await admin.from("codpartner_orders").update({
    status: "deleted",
    updated_at: new Date().toISOString(),
  }).eq("id", record.id);
  if (deleteStateError) {
    const { error: uncertainError } = await admin.from("codpartner_orders").update({
      status: "uncertain",
      last_error_code: "CODPARTNER_RESULT_SAVE_FAILED",
      updated_at: new Date().toISOString(),
    }).eq("id", record.id);
    if (uncertainError) throw new Error("CODPARTNER_LEAD_RESULT_SAVE_FAILED");
    await writeLog(admin, { orderId, operation: "lead_delete", outcome: "uncertain", errorCode: "CODPARTNER_RESULT_SAVE_FAILED", actorId: user.id });
    redirect(`${INTEGRATION_PAGE}/orders?result=uncertain`);
  }
  await writeLog(admin, { orderId, operation: "lead_delete", outcome: "success", actorId: user.id });
  redirect(`${INTEGRATION_PAGE}/orders?result=lead_deleted`);
}

export async function rearmUncertainCodPartnerRecord(formData: FormData) {
  const { user } = await requireAdminPermission("orders.manage", `${INTEGRATION_PAGE}/orders`);
  const admin = requireServiceClient();
  const orderId = formText(formData, "order_id", 36);
  const kind = formText(formData, "kind", 10);
  if (kind !== "order") redirect(`${INTEGRATION_PAGE}/orders?result=selection_invalid`);
  const { data, error } = await admin.from("codpartner_orders").update({
    status: "failed",
    last_error_code: "ADMIN_CONFIRMED_NOT_CREATED",
    updated_at: new Date().toISOString(),
  }).eq("order_id", orderId).eq("kind", "order").eq("status", "uncertain").is("external_reference", null).select("id").maybeSingle();
  if (error) throw new Error("CODPARTNER_RETRY_RESOLUTION_FAILED");
  if (!data) redirect(`${INTEGRATION_PAGE}/orders?result=already_sent`);
  await writeLog(admin, { orderId, operation: "order", outcome: "failure", errorCode: "ADMIN_CONFIRMED_NOT_CREATED", actorId: user.id });
  revalidatePath(`${INTEGRATION_PAGE}/orders`);
  redirect(`${INTEGRATION_PAGE}/orders?result=retry_armed`);
}

async function saveShippingAreas(areas: CodPartnerAreas) {
  const admin = requireServiceClient();
  const fetchedAt = new Date().toISOString();
  const rows = Object.entries(areas).flatMap(([country, value]) =>
    Object.entries(value.cities ?? {}).map(([city, detail]) => ({
      country_name: country,
      city_name: city,
      zones: Array.isArray(detail.zones) ? detail.zones : [],
      fetched_at: fetchedAt,
    })),
  );
  if (!rows.length) throw new CodPartnerApiError("CODPARTNER_SHIPPING_RESPONSE_EMPTY");
  for (let start = 0; start < rows.length; start += 200) {
    const { error } = await admin.from("codpartner_shipping_areas")
      .upsert(rows.slice(start, start + 200), { onConflict: "country_name,city_name,fetched_at" });
    if (error) throw new Error("CODPARTNER_SHIPPING_CACHE_WRITE_FAILED");
  }
  const { error } = await admin.from("codpartner_connections").upsert({
    id: 1,
    shipping_areas_synced_at: fetchedAt,
    updated_at: fetchedAt,
  }, { onConflict: "id" });
  if (error) throw new Error("CODPARTNER_SHIPPING_CACHE_WRITE_FAILED");
}

async function writeLog(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  input: {
    operation: string;
    outcome: "success" | "failure" | "uncertain";
    orderId?: string;
    errorCode?: string;
    actorId?: string;
  },
) {
  const { error } = await admin.from("codpartner_sync_logs").insert({
    operation: input.operation,
    outcome: input.outcome,
    order_id: input.orderId ?? null,
    error_code: input.errorCode ?? null,
    created_by: input.actorId ?? null,
  });
  if (error) throw new Error("CODPARTNER_SYNC_LOG_WRITE_FAILED");
}

async function persistValidationFailure(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  orderId: string,
  kind: "lead" | "order",
  actorId: string,
  code: string,
) {
  const { data: existing, error: readError } = await admin.from("codpartner_orders")
    .select("id,status")
    .eq("order_id", orderId)
    .eq("kind", kind)
    .maybeSingle();
  if (readError) throw new Error("CODPARTNER_ORDER_STATE_READ_FAILED");
  if (existing && ["succeeded", "sending", "uncertain"].includes(existing.status)) return;
  const values = {
    order_id: orderId,
    kind,
    status: "failed",
    last_error_code: code,
    created_by: actorId,
    updated_at: new Date().toISOString(),
  };
  const { error } = existing
    ? await admin.from("codpartner_orders").update(values).eq("id", existing.id)
    : await admin.from("codpartner_orders").insert(values);
  if (error) throw new Error("CODPARTNER_ORDER_STATE_WRITE_FAILED");
}

async function recordActionFailure(
  input: Parameters<typeof sendOneCodPartnerRecord>[0],
  code: string,
) {
  await persistValidationFailure(input.admin, input.orderId, input.kind, input.actorId, code);
  await writeLog(input.admin, {
    orderId: input.orderId,
    operation: input.kind === "lead" ? "lead_create" : "order",
    outcome: "failure",
    errorCode: code,
    actorId: input.actorId,
  });
  return "failed";
}

function requireServiceClient() {
  const admin = createAdminClient();
  if (!admin) throw new Error("CODPARTNER_STORAGE_UNAVAILABLE");
  return admin;
}

function formText(formData: FormData, key: string, maxLength: number) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function errorCode(error: unknown) {
  return error instanceof CodPartnerApiError ? error.code : "CODPARTNER_REQUEST_FAILED";
}

function isDefinitiveCodPartnerFailure(error: unknown) {
  return error instanceof CodPartnerApiError
    && (error.code === "CODPARTNER_API_REJECTED"
      || (error.status !== null && error.status >= 400 && error.status < 500));
}
