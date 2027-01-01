import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { aliExpressOAuthCookieOptions, exchangeAliExpressCode, hashOAuthValue, isAliExpressOAuthStateValid } from "@/lib/integrations/aliexpress/auth";
import { AliExpressIntegrationError } from "@/lib/integrations/aliexpress/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();
  const oauthError = url.searchParams.get("error")?.trim();
  const redirect = (result: string) => NextResponse.redirect(new URL(`/admin/integrations?integration=${result}`, request.url));
  const clearOAuthCookies = (response: NextResponse) => {
    const options = aliExpressOAuthCookieOptions(request.url);
    response.cookies.set("aliexpress_oauth_state", "", { ...options, maxAge: 0 });
    response.cookies.set("aliexpress_oauth_nonce", "", { ...options, maxAge: 0 });
    return response;
  };
  if (!state || !code) return clearOAuthCookies(redirect(oauthError ? "provider-denied" : "invalid-request"));
  const cookieState = request.cookies.get("aliexpress_oauth_state")?.value;
  const cookieNonce = request.cookies.get("aliexpress_oauth_nonce")?.value;
  if (!cookieState || !cookieNonce) return clearOAuthCookies(redirect("state-mismatch"));

  const admin = createAdminClient();
  if (!admin) return clearOAuthCookies(redirect("service-unavailable"));
  const stateHash = hashOAuthValue(state);
  const { data: pending } = await admin.from("global_supplier_oauth_states")
    .select("id,initiated_by,nonce_hash,expires_at,consumed_at")
    .eq("provider_id", "aliexpress").eq("state_hash", stateHash).maybeSingle();
  if (!pending || !isAliExpressOAuthStateValid({ state, cookieState, cookieNonce, pending })) {
    return clearOAuthCookies(redirect("state-invalid"));
  }

  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (user && user.id !== pending.initiated_by) return clearOAuthCookies(redirect("session-denied"));
  let authorized = false;
  if (user) {
    const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
    authorized = Boolean(profile?.is_active && ["admin", "super_admin"].includes(profile.role));
    if (authorized && profile?.role !== "super_admin") {
      const { data: allowed } = await db.rpc("has_staff_permission", { p_permission: "system.manage" });
      authorized = allowed === true;
    }
  } else {
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("role,is_active,staff_permissions_enforced").eq("id", pending.initiated_by).maybeSingle();
    authorized = Boolean(!profileError && profile?.is_active && ["admin", "super_admin"].includes(profile.role));
    if (authorized && profile?.role === "admin" && profile.staff_permissions_enforced) {
      const { data: grant, error: grantError } = await admin.from("staff_permission_grants")
        .select("profile_id").eq("profile_id", pending.initiated_by).eq("permission_key", "system.manage").maybeSingle();
      authorized = Boolean(!grantError && grant);
    }
  }
  if (!authorized) return clearOAuthCookies(redirect("session-denied"));
  const actorId = pending.initiated_by;
  const { data: consumed, error: consumeError } = await admin.from("global_supplier_oauth_states")
    .update({ consumed_at: new Date().toISOString() }).eq("id", pending.id).is("consumed_at", null)
    .select("id").maybeSingle();
  if (consumeError || !consumed) return clearOAuthCookies(redirect("state-consume-error"));

  try {
    const credentials = await exchangeAliExpressCode(code);
    const encrypted = encryptProviderSecret(JSON.stringify(credentials));
    if (!encrypted) throw new Error("credential encryption failed");
    const accountPayload = {
      provider_id: "aliexpress",
      external_account_id: credentials.accountId || null,
      account_label: credentials.accountId ? `AliExpress · ${credentials.accountId}` : "AliExpress",
      ciphertext: `\\x${encrypted.toString("hex")}`,
      key_version: "v1",
      status: "connected",
      expires_at: credentials.accessTokenExpiresAt,
      refresh_expires_at: credentials.refreshTokenExpiresAt,
      metadata: {},
      deleted_at: null,
      created_by: actorId,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    };
    const { data: existingAccount, error: existingAccountError } = await admin.from("global_supplier_accounts").select("id").eq("provider_id", "aliexpress").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (existingAccountError) throw existingAccountError;
    const accountResult = existingAccount
      ? await admin.from("global_supplier_accounts").update(accountPayload).eq("id", existingAccount.id)
      : await admin.from("global_supplier_accounts").insert(accountPayload);
    const accountError = accountResult.error;
    if (accountError) throw accountError;
    const { data: savedProvider, error: providerSaveError } = await admin.from("global_dropship_providers").update({
      integration_status: "credentials_saved",
      public_status_message: "اكتمل OAuth وحُفظ التوكن؛ لم يُختبر Product API بعد.",
      last_verified_at: null,
      last_error_code: null,
    }).eq("id", "aliexpress").select("id").maybeSingle();
    if (providerSaveError || !savedProvider) throw providerSaveError ?? new Error("ALIEXPRESS_PROVIDER_STATUS_ROW_MISSING");
    const { error: auditError } = await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: actorId, event_type: "oauth_callback", outcome: "success", metadata: {} });
    const integrationResult = auditError ? "oauth-saved-audit-failed" : "oauth-saved";
    const response = user
      ? redirect(integrationResult)
      : NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(`/admin/integrations?integration=${integrationResult}`)}`, request.url));
    return clearOAuthCookies(response);
  } catch (error) {
    const code = error instanceof AliExpressIntegrationError
      ? error.code
      : error instanceof Error && /^[A-Z0-9_]{1,64}$/.test(error.message)
        ? error.message
        : "ALIEXPRESS_TOKEN_EXCHANGE_FAILED";
    const requestId = error instanceof AliExpressIntegrationError ? error.requestId : undefined;
    const traceId = error instanceof AliExpressIntegrationError ? error.traceId : undefined;
    const details = error instanceof AliExpressIntegrationError ? error.details : undefined;
    await admin.from("global_supplier_integration_audit").insert({
      provider_id: "aliexpress",
      actor_id: actorId,
      event_type: "oauth_callback",
      outcome: "failure",
      metadata: {
        code,
        http_status: details?.httpStatus,
        provider_code: details?.providerCode,
        provider_message: details?.providerMessage,
        content_type: details?.contentType,
        request_id: requestId,
        trace_id: traceId,
      },
    });
    const destination = `/admin/integrations?integration=token-exchange-failed&oauth_code=${encodeURIComponent(code)}`;
    const providerCode = details?.providerCode && /^[A-Z0-9_.:-]{1,64}$/i.test(details.providerCode)
      ? `&provider_code=${encodeURIComponent(details.providerCode)}`
      : "";
    const providerMessage = details?.providerMessage
      ? `&provider_message=${encodeURIComponent(details.providerMessage)}`
      : "";
    const diagnosticDestination = `${destination}${providerCode}${providerMessage}`;
    const response = user ? NextResponse.redirect(new URL(diagnosticDestination, request.url))
      : NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(diagnosticDestination)}`, request.url));
    return clearOAuthCookies(response);
  }
}
