import test from "node:test";
import assert from "node:assert/strict";
import { NextResponse } from "next/server";
import { safeAuthDestination } from "../src/lib/auth-redirect";
import { copyResponseCookies } from "../src/lib/supabase/response-cookies";
import { classifyGoogleOAuthExchangeError, getGoogleOAuthFailureMessage, getGoogleOAuthProviderFailure, getSafeOAuthErrorDetails } from "../src/lib/oauth-callback";

test("safeAuthDestination accepts only local paths", () => {
  assert.equal(safeAuthDestination("/admin/dropshipping", "/account"), "/admin/dropshipping");
  assert.equal(safeAuthDestination("//matjark.store/account", "/account"), "/account");
  assert.equal(safeAuthDestination("https://matjark.store/account", "/account"), "/account");
  assert.equal(safeAuthDestination("/\\evil.example", "/account"), "/account");
  assert.equal(safeAuthDestination("/%252f%252fevil.example", "/account"), "/account");
});

test("control OAuth callback is exact and has no extra query", async () => {
  const { getControlCallbackUrl } = await import("../src/lib/app-origins");
  const callback = new URL(getControlCallbackUrl());
  assert.equal(callback.pathname, "/auth/callback");
  assert.equal(callback.search, "");
  assert.equal(callback.hash, "");
  assert.equal(callback.origin, process.env.NODE_ENV === "production"
    ? "https://control.matjark.store"
    : process.env.NEXT_PUBLIC_CONTROL_APP_URL || "http://localhost:3001");
  const adminCallback = new URL(getControlCallbackUrl("/admin/dropshipping"));
  assert.equal(adminCallback.searchParams.get("next"), "/admin/dropshipping");
});

test("control OAuth callback preserves only a safe internal destination", async () => {
  const { getControlCallbackUrl } = await import("../src/lib/app-origins");
  const requestedNext = "/admin/orders?status=open";
  const callback = new URL(getControlCallbackUrl(requestedNext));

  assert.equal(callback.pathname, "/auth/callback");
  assert.deepEqual([...callback.searchParams.keys()], ["next"]);
  assert.equal(callback.searchParams.get("next"), requestedNext);

  for (const destination of ["//evil.example", "/\\evil.example", "https://evil.example/admin"]) {
    const unsafeCallback = new URL(getControlCallbackUrl(destination));
    assert.equal(unsafeCallback.searchParams.has("next"), false);
    assert.equal(
      new URL(safeAuthDestination(destination, "/admin"), callback.origin).origin,
      callback.origin,
    );
  }
});

test("post-auth routing separates admin, merchant, customer and driver roles", async () => {
  const { getPostAuthDestination } = await import("../src/lib/app-origins");
  assert.equal(getPostAuthDestination("super_admin", "/admin/dropshipping"), "/admin/dropshipping");
  assert.equal(getPostAuthDestination("admin", "/admin/orders"), "/admin/orders");
  assert.equal(getPostAuthDestination("admin", "/account"), "/admin");
  assert.equal(getPostAuthDestination("vendor", "/admin"), "/merchant");
  assert.equal(getPostAuthDestination("customer", "/admin"), "/login?auth=wrong_app&app=customer");
  assert.equal(getPostAuthDestination("driver", "/admin"), "/login?auth=wrong_app&app=driver");
  assert.equal(getPostAuthDestination("guest", "/admin"), "/login?auth=wrong_app&app=customer");
  assert.equal(getPostAuthDestination("customer", "/account/update-password"), "/account/update-password");
});

test("auth cookies survive response recreation and redirects", () => {
  const refreshed = NextResponse.next();
  refreshed.cookies.set("sb-session", "rotated-token", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: true,
  });
  const recreated = copyResponseCookies(refreshed, NextResponse.next());
  const redirected = copyResponseCookies(recreated, NextResponse.redirect("https://control.matjark.store/login"));

  assert.equal(redirected.cookies.get("sb-session")?.value, "rotated-token");
  assert.equal(redirected.cookies.get("sb-session")?.httpOnly, true);
  assert.equal(redirected.cookies.get("sb-session")?.secure, true);
});

test("Google OAuth callback errors identify cancellation, missing code, PKCE, and invalid code", () => {
  assert.equal(getGoogleOAuthProviderFailure(new URLSearchParams("error=access_denied")), "GOOGLE_OAUTH_ACCESS_DENIED");
  assert.equal(getGoogleOAuthProviderFailure(new URLSearchParams("error_description=provider_failure")), "GOOGLE_OAUTH_PROVIDER_REJECTED");
  assert.equal(getGoogleOAuthProviderFailure(new URLSearchParams("state=present")), "GOOGLE_OAUTH_CALLBACK_MISSING_CODE");
  assert.equal(classifyGoogleOAuthExchangeError({ code: "bad_code_verifier", message: "not logged" }), "GOOGLE_OAUTH_PKCE_VERIFIER_MISSING");
  assert.equal(classifyGoogleOAuthExchangeError({ code: "invalid_grant", message: "not logged" }), "GOOGLE_OAUTH_CODE_EXCHANGE_FAILED");
});

test("OAuth server diagnostics omit messages and expose only safe error metadata", () => {
  assert.deepEqual(getSafeOAuthErrorDetails({
    name: "AuthApiError",
    code: "bad_code_verifier",
    status: 400,
    message: "secret text must not be logged",
  }), { errorName: "AuthApiError", errorCode: "bad_code_verifier", status: 400 });
  assert.match(getGoogleOAuthFailureMessage("GOOGLE_OAUTH_SESSION_PERSISTENCE_FAILED"), /تعذر حفظ جلسة الدخول/);
});

