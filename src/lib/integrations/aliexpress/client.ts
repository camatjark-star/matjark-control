import "server-only";
import { requireAliExpressCredentials } from "./auth";
import { signAliExpressParams } from "./signature";
import { AliExpressIntegrationError } from "./errors";

export async function aliexpressRequest(methodName: string, accessToken: string, parameters: Record<string, string | number | boolean> = {}) {
  const config = await requireAliExpressCredentials();
  if (!config.appKey || !config.appSecret) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIALS_MISSING");
  if (!config.apiBaseUrl) throw new AliExpressIntegrationError("ALIEXPRESS_API_BASE_URL_MISSING");
  const params: Record<string, string> = {
    app_key: config.appKey,
    format: "json",
    method: methodName,
    session: accessToken,
    sign_method: "md5",
    timestamp: new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14),
  };
  for (const [key, value] of Object.entries(parameters)) params[key] = String(value);
  params.sign = signAliExpressParams(params, config.appSecret);
  const url = new URL(config.apiBaseUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store" });
  const text = await response.text();
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new AliExpressIntegrationError("ALIEXPRESS_API_RESPONSE_INVALID"); }
  if (!response.ok) throw new AliExpressIntegrationError("ALIEXPRESS_API_REQUEST_FAILED", `AliExpress API returned ${response.status}.`);
  return data;
}
