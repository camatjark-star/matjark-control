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
        const { data: existingProfile, error: profileError } = await supabase
          .from("profiles")
          .select("role,is_active")
          .eq("id", user.id)
          .maybeSingle();
        if (profileError) {
          console.error("Google OAuth profile lookup failed.", { code: profileError.code });
          return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
        }
        let profile = existingProfile;
        if (!profile) {
          const admin = createAdminClient();
          if (!admin) {
            console.error("Google OAuth profile could not be initialized because the admin client is unavailable.");
            return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
          }
          const email = user.email?.trim().toLowerCase() ?? "";
          const fullName = typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()
            ? user.user_metadata.full_name.trim()
            : email;
          const { error: createProfileError } = await admin.from("profiles").upsert({
            id: user.id,
            email,
            full_name: fullName,
            role: "customer",
            is_active: true,
          }, { onConflict: "id", ignoreDuplicates: true });
          if (createProfileError) {
            console.error("Google OAuth profile initialization failed.", { code: createProfileError.code });
            return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
          }
          const { data: createdProfile, error: createdProfileError } = await admin
            .from("profiles")
            .select("role,is_active")
            .eq("id", user.id)
            .maybeSingle();
          if (createdProfileError || !createdProfile) {
            console.error("Google OAuth profile could not be verified after initialization.", {
              code: createdProfileError?.code ?? "profile_not_found",
            });
            return NextResponse.redirect(new URL("/login?auth=google_failed", appOrigins.control));
          }
          profile = createdProfile;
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

