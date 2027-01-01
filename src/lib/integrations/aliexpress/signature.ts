import { createHmac, createHash } from "node:crypto";
import { AliExpressIntegrationError } from "./errors";

export function signAliExpressParams(params: Record<string, string>, appSecret: string, method: "md5" | "hmac-sha256" = "md5") {
  const entries = Object.entries(params).filter(([, value]) => value !== "").sort(([a], [b]) => a.localeCompare(b));
  const canonical = entries.map(([key, value]) => `${key}${value}`).join("");
  if (method === "hmac-sha256") return createHmac("sha256", appSecret).update(canonical).digest("hex").toUpperCase();
  return createHash("md5").update(`${appSecret}${canonical}${appSecret}`).digest("hex").toUpperCase();
}

export function signAliExpressSystemParams(apiPath: string, params: Record<string, string>, appSecret: string) {
  if (!appSecret.trim()) throw new AliExpressIntegrationError("ALIEXPRESS_APP_SECRET_MISSING");
  if (!apiPath.startsWith("/")) throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_SIGN_PATH_INVALID");

  const required = ["app_key", "code", "sign_method", "timestamp"];
  const hasRefreshToken = Object.prototype.hasOwnProperty.call(params, "refresh_token");
  if (hasRefreshToken) required[1] = "refresh_token";
  if (required.some((key) => !params[key]?.trim())) {
    throw new AliExpressIntegrationError("ALIEXPRESS_TOKEN_SIGN_PARAMETERS_MISSING");
  }

  const sortedKeys = Object.keys(params).filter((key) => key !== "sign").sort();
  const message = apiPath + sortedKeys.map((key) => `${key}${params[key]}`).join("");
  return createHmac("sha256", appSecret).update(message, "utf8").digest("hex").toUpperCase();
}
