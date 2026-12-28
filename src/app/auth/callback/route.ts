import { NextResponse, type NextRequest } from "next/server";
import { safeAuthDestination } from "@/lib/auth-redirect";
import { appOrigins, getPostAuthDestination } from "@/lib/app-origins";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next");
  const requestedDestination = safeAuthDestination(next, "/account");

  if (!code || searchParams.has("error")) {
    const providerError = searchParams.get("error")?.trim() || (code ? "" : "missing_code");
    console.error("Google OAuth callback was rejected before session exchange.", { providerError });
    return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("Could not exchange the OAuth authorization code for a session.", error);
    } else {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role,is_active")
          .eq("id", user.id)
          .maybeSingle();
        if (!profile) {
          const admin = createAdminClient();
          if (admin) {
            const email = user.email?.trim().toLowerCase() ?? "";
            const fullName = typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()
              ? user.user_metadata.full_name.trim()
              : email;
            await admin.from("profiles").upsert({
              id: user.id,
              email,
              full_name: fullName,
              role: "customer",
              is_active: true,
            }, { onConflict: "id" });
          }
          const destination = getPostAuthDestination("customer", requestedDestination);
          return NextResponse.redirect(destination.startsWith("http") ? new URL(destination) : new URL(destination, appOrigins.control));
        }
        if (!profile.is_active) {
          return NextResponse.redirect(new URL("/login?denied=inactive", appOrigins.control));
        }
        const destination = getPostAuthDestination(String(profile.role), requestedDestination);
        return NextResponse.redirect(destination.startsWith("http") ? new URL(destination) : new URL(destination, appOrigins.control));
      }
    }
  } catch (error) {
    console.error("Could not complete the OAuth callback.", error);
  }

  return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
}

