import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeUrl, hashOAuthValue, newOAuthState } from "@/lib/integrations/aliexpress/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/admin/dropshipping", request.url));
  const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || !["admin", "super_admin"].includes(profile.role)) {
    return NextResponse.redirect(new URL("/admin/dropshipping?integration=denied", request.url));
  }
  if (profile.role !== "super_admin") {
    const { data: allowed } = await db.rpc("has_staff_permission", { p_permission: "catalog.manage" });
    if (allowed !== true) return NextResponse.redirect(new URL("/admin/dropshipping?integration=denied", request.url));
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.redirect(new URL("/admin/dropshipping?integration=service-unavailable", request.url));
  const startedAt = Date.now();
  const state = newOAuthState();
  const nonce = newOAuthState();
  const { error } = await admin.from("global_supplier_oauth_states").insert({
    provider_id: "aliexpress",
    state_hash: hashOAuthValue(state),
    nonce_hash: hashOAuthValue(nonce),
    initiated_by: user.id,
    redirect_target: "/admin/dropshipping",
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (error) {
    console.error("matjark_aliexpress_oauth_state", JSON.stringify({ operation: "oauth_state_insert", provider: "aliexpress", code: error.code ?? null, durationMs: Date.now() - startedAt }));
    const safeCode = /^[A-Z0-9_]{1,32}$/.test(error.code ?? "") ? error.code : "DB_ERROR";
    return NextResponse.redirect(new URL(`/admin/dropshipping?integration=state-error&db_code=${encodeURIComponent(safeCode)}`, request.url));
  }
  await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "oauth_start", outcome: "started", metadata: {} });
  let authorizationUrl: string;
  try { authorizationUrl = await authorizeUrl(state); }
  catch (error) {
    const code = error instanceof Error && /^[A-Z0-9_]{1,64}$/.test(error.message) ? error.message : "ALIEXPRESS_CREDENTIALS_MISSING";
    console.error("matjark_aliexpress_oauth_start", JSON.stringify({ operation: "authorize_url", code }));
    return NextResponse.redirect(new URL(`/admin/dropshipping?integration=credentials-missing&oauth_code=${encodeURIComponent(code)}`, request.url));
  }
  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set("aliexpress_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/integrations/aliexpress/callback", maxAge: 600 });
  response.cookies.set("aliexpress_oauth_nonce", nonce, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/integrations/aliexpress/callback", maxAge: 600 });
  return response;
}
