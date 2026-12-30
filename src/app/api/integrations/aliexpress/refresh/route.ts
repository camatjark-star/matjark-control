import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { refreshAliExpressToken } from "@/lib/integrations/aliexpress/token-manager";
import type { AliExpressCredentials } from "@/lib/integrations/aliexpress/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function decode(value: string) { return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64"); }

export async function POST(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/admin/dropshipping", request.url));
  const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || !["admin", "super_admin"].includes(profile.role)) return NextResponse.redirect(new URL("/admin/dropshipping?integration=denied", request.url));
  if (profile.role !== "super_admin") {
    const { data: allowed } = await db.rpc("has_staff_permission", { p_permission: "catalog.manage" });
    if (allowed !== true) return NextResponse.redirect(new URL("/admin/dropshipping?integration=denied", request.url));
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.redirect(new URL("/admin/dropshipping?integration=service-unavailable", request.url));
  const { data: account } = await admin.from("global_supplier_accounts").select("id,ciphertext").eq("provider_id", "aliexpress").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (!account?.ciphertext) return NextResponse.redirect(new URL("/admin/dropshipping?integration=no-account", request.url));
  try {
    const credentials = JSON.parse(decryptProviderSecret(decode(account.ciphertext)) || "{}") as AliExpressCredentials;
    const refreshed = await refreshAliExpressToken(credentials);
    const encrypted = encryptProviderSecret(JSON.stringify(refreshed));
    if (!encrypted) throw new Error("credential encryption failed");
    const { error } = await admin.from("global_supplier_accounts").update({ ciphertext: `\\x${encrypted.toString("hex")}`, status: "connected", expires_at: refreshed.accessTokenExpiresAt, refresh_expires_at: refreshed.refreshTokenExpiresAt, updated_by: user.id, updated_at: new Date().toISOString() }).eq("id", account.id);
    if (error) throw error;
    await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "oauth_refresh", outcome: "success", metadata: {} });
    return NextResponse.redirect(new URL("/admin/dropshipping?integration=refreshed", request.url));
  } catch (error) {
    await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "oauth_refresh", outcome: "failure", metadata: { code: error instanceof Error ? error.message : "unknown" } });
    return NextResponse.redirect(new URL("/admin/dropshipping?integration=refresh-failed", request.url));
  }
}
