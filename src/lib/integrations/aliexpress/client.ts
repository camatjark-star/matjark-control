import "server-only";
import { requireAliExpressCredentials } from "./auth";
import { AliExpressIntegrationError } from "./errors";
import { inspectAliExpressProductResponse } from "./normalize";
import { buildAliExpressSignedParams } from "./request-params";

export async function aliexpressRequest(
  methodName: string,
  accessToken: string,
  parameters: Record<string, string | number | boolean> = {},
  diagnosticId?: string,
) {
  const config = await requireAliExpressCredentials();
  if (!config.appKey || !config.appSecret) throw new AliExpressIntegrationError("ALIEXPRESS_CREDENTIALS_MISSING");
  if (!config.apiBaseUrl) throw new AliExpressIntegrationError("ALIEXPRESS_API_BASE_URL_MISSING");
  const params = buildAliExpressSignedParams({
    appKey: config.appKey,
    appSecret: config.appSecret,
    methodName,
    accessToken,
    timestamp: Date.now().toString(),
    parameters,
  });
  let url: URL;
  try {
    url = new URL(config.apiBaseUrl);
  } catch {
    throw new AliExpressIntegrationError("ALIEXPRESS_API_BASE_URL_INVALID");
  }
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if ("keyWord" in params || "pageIndex" in params) {
    console.info("matjark_aliexpress_product_search_request", JSON.stringify({
      endpoint: `${url.host}${url.pathname}`,
      method: methodName,
      diagnosticId,
      parameterNames: Object.keys(params).filter(key => key !== "sign").sort(),
      keywordLength: params.keyWord?.length ?? 0,
      pageIndex: params.pageIndex ?? null,
      signaturePresent: Boolean(params.sign),
    }));
  }
  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new AliExpressIntegrationError("ALIEXPRESS_API_NETWORK_ERROR");
  }
  const text = await response.text();
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new AliExpressIntegrationError("ALIEXPRESS_API_RESPONSE_INVALID"); }
  if ("keyWord" in params || "pageIndex" in params) {
    const summary = inspectAliExpressProductResponse(data);
    console.info("matjark_aliexpress_product_search_response", JSON.stringify({
      httpStatus: response.status,
      ok: response.ok,
      diagnosticId,
      resultCount: summary.resultCount,
      firstResultShape: summary.firstResultShape,
      providerErrorCode: summary.providerErrorCode,
    }));
    if (response.ok && summary.providerErrorCode) {
      const code = summary.providerErrorCode.toUpperCase();
      throw new AliExpressIntegrationError(`ALIEXPRESS_API_PROVIDER_ERROR_${code}`);
    }
  }
  if (!response.ok) throw new AliExpressIntegrationError(`ALIEXPRESS_API_HTTP_${response.status}`);
  return data;
}
