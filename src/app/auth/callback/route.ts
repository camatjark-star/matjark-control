import { NextResponse, type NextRequest } from "next/server";
import { safeAuthDestination } from "@/lib/auth-redirect";
import { appOrigins, getPostAuthDestination } from "@/lib/app-origins";
import { classifyGoogleOAuthExchangeError, getGoogleOAuthProviderFailure, getSafeOAuthErrorDetails } from "@/lib/oauth-callback";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

function redirectWithoutCaching(destination: URL | string) {
  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Expires", "0");
  response.headers.set("Pragma", "no-cache");
  return response;
}

function callbackFailureUrl(destination: string, reason: string) {
  const recovery = destination === "/account/update-password";
  const failure = new URL(recovery ? "/reset-password" : "/login", appOrigins.control);
  failure.searchParams.set("auth", recovery ? "recovery_failed" : "google_failed");
  failure.searchParams.set("reason", reason);
  if (!recovery) failure.searchParams.set("next", destination);
  return failure;
}

function logCallbackFailure(stage: string, reason: string, returnPath: string, error?: unknown) {
  console.error("Google OAuth callback failed.", {
    app: "control",
    stage,
    reason,
    returnPath,
    ...(error ? getSafeOAuthErrorDetails(error) : {}),
  });
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next");
  const requestedDestination = safeAuthDestination(next, "/account");
  const returnPath = new URL(requestedDestination, appOrigins.control).pathname;
  if (origin !== appOrigins.control || (next && requestedDestination === "/account" && next !== "/account")) {
    const reason = "GOOGLE_OAUTH_INVALID_REDIRECT";
    logCallbackFailure("callback_validation", reason, returnPath);
    return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
  }

  const providerFailure = getGoogleOAuthProviderFailure(searchParams);
  if (providerFailure) {
    logCallbackFailure("provider_callback", providerFailure, returnPath);
    return redirectWithoutCaching(callbackFailureUrl(requestedDestination, providerFailure));
  }

  let cookieWriteCount = 0;
  let cookiePersistenceFailed = false;
  let stage = "client_initialization";
  try {
    const supabase = await createClient({
      onCookieWrite(observation) {
        if (observation.ok) cookieWriteCount += observation.count;
        else cookiePersistenceFailed = true;
      },
    });
    stage = "code_exchange";
    const { data, error } = await supabase.auth.exchangeCodeForSession(code!);
    if (error) {
      const reason = cookiePersistenceFailed
        ? "GOOGLE_OAUTH_SESSION_PERSISTENCE_FAILED"
        : classifyGoogleOAuthExchangeError(error);
      logCallbackFailure(stage, reason, returnPath, error);
      return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
    }
    if (!data.session) {
      const reason = "GOOGLE_OAUTH_SESSION_NOT_CREATED";
      logCallbackFailure("session_creation", reason, returnPath);
      return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
    }
    if (cookiePersistenceFailed || cookieWriteCount === 0) {
      const reason = "GOOGLE_OAUTH_SESSION_PERSISTENCE_FAILED";
      logCallbackFailure("cookie_persistence", reason, returnPath);
      return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
    }

    stage = "session_verification";
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user || user.id !== data.session.user.id) {
      const reason = "GOOGLE_OAUTH_SESSION_NOT_CREATED";
      logCallbackFailure(stage, reason, returnPath, userError);
      return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
    }

    stage = "profile_lookup";
    const { data: existingProfile, error: profileError } = await supabase
      .from("profiles")
      .select("role,is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) {
      const reason = "GOOGLE_OAUTH_PROFILE_LOOKUP_FAILED";
      logCallbackFailure(stage, reason, returnPath, profileError);
      return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
    }
    let profile = existingProfile;
    if (!profile) {
      stage = "profile_initialization";
      const admin = createAdminClient();
      if (!admin) {
        const reason = "GOOGLE_OAUTH_PROFILE_LOOKUP_FAILED";
        logCallbackFailure(stage, reason, returnPath);
        return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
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
        const reason = "GOOGLE_OAUTH_PROFILE_LOOKUP_FAILED";
        logCallbackFailure(stage, reason, returnPath, createProfileError);
        return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
      }
      const { data: createdProfile, error: createdProfileError } = await admin
        .from("profiles")
        .select("role,is_active")
        .eq("id", user.id)
        .maybeSingle();
      if (createdProfileError || !createdProfile) {
        const reason = "GOOGLE_OAUTH_PROFILE_LOOKUP_FAILED";
        logCallbackFailure(stage, reason, returnPath, createdProfileError);
        return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
      }
      profile = createdProfile;
    }
    if (!profile.is_active) {
      const inactive = new URL("/login", appOrigins.control);
      inactive.searchParams.set("denied", "inactive");
      inactive.searchParams.set("next", requestedDestination);
      return redirectWithoutCaching(inactive);
    }

    const destination = getPostAuthDestination(String(profile.role), requestedDestination);
    return redirectWithoutCaching(new URL(destination, appOrigins.control));
  } catch (error) {
    const reason = cookiePersistenceFailed
      ? "GOOGLE_OAUTH_SESSION_PERSISTENCE_FAILED"
      : classifyGoogleOAuthExchangeError(error);
    logCallbackFailure(stage, reason, returnPath, error);
    return redirectWithoutCaching(callbackFailureUrl(requestedDestination, reason));
  }
}

