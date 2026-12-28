import test from "node:test";
import assert from "node:assert/strict";
import { safeAuthDestination } from "../src/lib/auth-redirect";

test("safeAuthDestination accepts only local paths", () => {
  assert.equal(safeAuthDestination("/admin/dropshipping", "/account"), "/admin/dropshipping");
  assert.equal(safeAuthDestination("//matjark.store/account", "/account"), "/account");
  assert.equal(safeAuthDestination("https://matjark.store/account", "/account"), "/account");
  assert.equal(safeAuthDestination("/\\evil.example", "/account"), "/account");
});

test("control OAuth callback is exact and has no extra query", async () => {
  const { getControlCallbackUrl } = await import("../src/lib/app-origins");
  const callback = new URL(getControlCallbackUrl());
  assert.equal(callback.pathname, "/auth/callback");
  assert.equal(callback.search, "");
  assert.equal(callback.hash, "");
  assert.equal(callback.origin, process.env.NODE_ENV === "production"
    ? "https://control.matjark.store"
    : "http://localhost:3000");
  const adminCallback = new URL(getControlCallbackUrl("/admin/dropshipping"));
  assert.equal(adminCallback.searchParams.get("next"), "/admin/dropshipping");
});

test("post-auth routing separates admin, merchant, customer and driver roles", async () => {
  const { getPostAuthDestination } = await import("../src/lib/app-origins");
  assert.equal(getPostAuthDestination("super_admin", "/admin/dropshipping"), "/admin/dropshipping");
  assert.equal(getPostAuthDestination("admin", "/admin/orders"), "/admin/orders");
  assert.equal(getPostAuthDestination("admin", "/account"), "/admin");
  assert.equal(getPostAuthDestination("vendor", "/admin"), "/merchant");
  assert.match(getPostAuthDestination("customer", "/admin"), /\/store$/);
  assert.equal(getPostAuthDestination("driver", "/admin"), "http://localhost:3002");
  assert.match(getPostAuthDestination("guest", "/admin"), /\/store$/);
});
