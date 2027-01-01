import { signAliExpressParams } from "./signature";

export function buildAliExpressSignedParams(input: {
  appKey: string;
  appSecret: string;
  methodName: string;
  accessToken: string;
  timestamp: string;
  parameters?: Record<string, string | number | boolean>;
}) {
  const params: Record<string, string> = {
    app_key: input.appKey,
    method: input.methodName,
    session: input.accessToken,
    simplify: "true",
    sign_method: "sha256",
    timestamp: input.timestamp,
  };
  for (const [key, value] of Object.entries(input.parameters ?? {})) {
    params[key] = String(value);
  }
  params.sign = signAliExpressParams(params, input.appSecret, "hmac-sha256");
  return params;
}
