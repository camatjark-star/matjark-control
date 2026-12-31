import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/admin/integrations", request.url));
  const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || !["admin", "super_admin"].includes(profile.role)) return NextResponse.redirect(new URL("/admin/integrations?integration=denied", request.url));
  if (profile.role !== "super_admin") {
    const { data: allowed } = await db.rpc("has_staff_permission", { p_permission: "system.manage" });
    if (allowed !== true) return NextResponse.redirect(new URL("/admin/integrations?integration=denied", request.url));
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.redirect(new URL("/admin/integrations?integration=service-unavailable", request.url));
  const { error } = await admin.from("global_supplier_accounts").update({ status: "revoked", deleted_at: new Date().toISOString(), ciphertext: null, updated_by: user.id, updated_at: new Date().toISOString() }).eq("provider_id", "aliexpress").is("deleted_at", null);
  await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "oauth_disconnect", outcome: error ? "failure" : "revoked", metadata: {} });
  await admin.from("global_dropship_providers").update({ integration_status: error ? "error" : "awaiting_access", public_status_message: error ? "تعذر فصل حساب AliExpress" : "تم فصل حساب AliExpress من Matjark؛ يلزم تفويض جديد للاستخدام." }).eq("id", "aliexpress");
  return NextResponse.redirect(new URL(error ? "/admin/integrations?integration=disconnect-failed" : "/admin/integrations?integration=disconnected", request.url));
}
