import { createHmac, createHash } from "node:crypto";

export function signAliExpressParams(params: Record<string, string>, appSecret: string, method: "md5" | "hmac-sha256" = "md5") {
  const entries = Object.entries(params).filter(([, value]) => value !== "").sort(([a], [b]) => a.localeCompare(b));
  const canonical = entries.map(([key, value]) => `${key}${value}`).join("");
  if (method === "hmac-sha256") return createHmac("sha256", appSecret).update(canonical).digest("hex").toUpperCase();
  return createHash("md5").update(`${appSecret}${canonical}${appSecret}`).digest("hex").toUpperCase();
}
