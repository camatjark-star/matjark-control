const production = process.env.NODE_ENV === "production";

function appOrigin(value: string | undefined, development: string, live: string) {
  const candidate = value?.trim() || (production ? live : development);
  return candidate.replace(/\/+$/, "");
}

/** Public base URLs for navigation between the three separately deployed apps. */
export const appOrigins = Object.freeze({
  customer: appOrigin(process.env.NEXT_PUBLIC_CUSTOMER_APP_URL, "http://localhost:3000", "https://matjark.store"),
  control: production ? "https://control.matjark.store" : appOrigin(process.env.NEXT_PUBLIC_CONTROL_APP_URL, "http://localhost:3001", "https://control.matjark.store"),
  driver: appOrigin(process.env.NEXT_PUBLIC_DRIVER_APP_URL, "http://localhost:3002", "https://driver.matjark.store"),
});

export const controlAppRoutes = Object.freeze({
  login: "/login",
  callback: "/auth/callback",
  logout: "/auth/logout",
  admin: "/admin",
  account: "/account",
  merchant: "/merchant",
});

export const protectedControlPrefixes = Object.freeze([
  "/account",
  "/merchant",
  "/admin",
  "/cart",
  "/checkout",
  "/favorites",
] as const);

export function getControlCallbackUrl(requestedNext?: string | null) {
  const callback = new URL(controlAppRoutes.callback, appOrigins.control);
  if (requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//") && !requestedNext.startsWith("/\\")) {
    callback.searchParams.set("next", requestedNext);
  }
  return callback.toString();
}

export function getPostAuthDestination(role: string | null | undefined, requestedNext: string | null) {
  const next = requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//")
    ? requestedNext
    : null;
  if (next === "/account/update-password") return next;
  if (role === "super_admin" || role === "admin") {
    return next?.startsWith("/admin") ? next : controlAppRoutes.admin;
  }
  if (role === "vendor") return controlAppRoutes.merchant;
  if (role === "driver") return `${controlAppRoutes.login}?auth=wrong_app&app=driver`;
  return `${controlAppRoutes.login}?auth=wrong_app&app=customer`;
}
