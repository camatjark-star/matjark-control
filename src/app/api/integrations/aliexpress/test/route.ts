import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptProviderSecret } from "@/lib/dropshipping/secret-vault";
import { searchAliExpressProducts } from "@/lib/integrations/aliexpress/products";
import type { AliExpressCredentials } from "@/lib/integrations/aliexpress/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function decode(value: string) {
  return value.startsWith("\\x") ? Buffer.from(value.slice(2), "hex") : Buffer.from(value, "base64");
}

export async function GET(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/admin/integrations", request.url));

  const { data: profile } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || !["admin", "super_admin"].includes(profile.role)) {
    return NextResponse.redirect(new URL("/admin/integrations?integration=denied", request.url));
  }
  if (profile.role !== "super_admin") {
    const { data: allowed } = await db.rpc("has_staff_permission", { p_permission: "system.manage" });
    if (allowed !== true) return NextResponse.redirect(new URL("/admin/integrations?integration=denied", request.url));
  }

  const admin = createAdminClient();
  if (!admin) return NextResponse.redirect(new URL("/admin/integrations?integration=service-unavailable", request.url));
  const { data: account, error: accountError } = await admin.from("global_supplier_accounts").select("id,ciphertext,status,expires_at").eq("provider_id", "aliexpress").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (accountError) return NextResponse.redirect(new URL("/admin/integrations?integration=status-error", request.url));

  if (!account?.ciphertext) {
    return NextResponse.redirect(new URL("/admin/integrations?integration=no-account", request.url));
  }
  if (account.status !== "connected" || (account.expires_at && new Date(account.expires_at).getTime() <= Date.now())) {
    return NextResponse.redirect(new URL("/admin/integrations?integration=no-account", request.url));
  }

  try {
    const credentials = JSON.parse(decryptProviderSecret(decode(account.ciphertext)) || "{}") as AliExpressCredentials;
    if (!credentials.accessToken) throw new Error("ALIEXPRESS_ACCESS_TOKEN_MISSING");
    await searchAliExpressProducts(credentials.accessToken, "phone", 1, 1);
    const { data: provider, error: providerError } = await admin.from("global_dropship_providers").update({
      integration_status: "connected",
      public_status_message: "تم اختبار واجهة AliExpress فعليًا من الخادم.",
      last_verified_at: new Date().toISOString(),
      last_error_code: null,
    }).eq("id", "aliexpress").select("id").maybeSingle();
    if (providerError || !provider) throw new Error("ALIEXPRESS_API_TEST_RESULT_PERSIST_FAILED");
    const { error: auditError } = await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "api_test", outcome: "success", metadata: {} });
    if (auditError) throw new Error("ALIEXPRESS_API_TEST_AUDIT_FAILED");
    return NextResponse.redirect(new URL("/admin/integrations?integration=api-tested", request.url));
  } catch (error) {
    const code = error instanceof Error ? error.message : "ALIEXPRESS_API_TEST_FAILED";
    await admin.from("global_dropship_providers").update({
      integration_status: "error",
      public_status_message: "فشل اختبار AliExpress؛ لم يُعلن استيراد أو شراء جاهز.",
      last_error_code: code.slice(0, 80),
    }).eq("id", "aliexpress");
    await admin.from("global_supplier_integration_audit").insert({ provider_id: "aliexpress", actor_id: user.id, event_type: "api_test", outcome: "failure", metadata: { code: code.slice(0, 80) } });
    return NextResponse.redirect(new URL("/admin/integrations?integration=api-test-failed", request.url));
  }
}
