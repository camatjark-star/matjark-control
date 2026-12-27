import { NextResponse, type NextRequest } from "next/server";
import { safeAuthDestination } from "@/lib/auth-redirect";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next");
  const destination = safeAuthDestination(next, "/account");

  if (!code || searchParams.has("error")) {
    return NextResponse.redirect(new URL("/login?auth=google_failed", origin));
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("Could not exchange the OAuth authorization code for a session.", error);
    } else {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
        if (!profile) {
          const admin = createAdminClient();
          if (admin) {
            const email = user.email?.trim().toLowerCase() ?? "";
            const fullName = typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()
              ? user.user_metadata.full_name.trim()
              : email;
            const role = ["ca.markode@gmail.com", "ca.matjark@gmail.com"].includes(email) ? "super_admin" : "customer";
            await admin.from("profiles").upsert({
              id: user.id,
              email,
              full_name: fullName,
              role,
              is_active: true,
            }, { onConflict: "id" });
          }
        }
      }
      return NextResponse.redirect(new URL(destination, origin));
    }
  } catch (error) {
    console.error("Could not complete the OAuth callback.", error);
  }

  return NextResponse.redirect(new URL("/login?auth=google_failed", origin));
}

