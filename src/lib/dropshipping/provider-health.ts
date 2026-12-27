import "server-only";
import type { DropshippingProviderCode } from "./providers";

export type ProviderHealthResult = {
  provider: DropshippingProviderCode;
  status: "not_configured" | "credentials_saved" | "pending_approval" | "connected" | "failed";
  authentication?: "success" | "failed" | "not_attempted";
  apiRequest?: "success" | "failed" | "not_attempted";
  messageAr: string;
  responseTimeMs?: number;
};

export function providerHealthWithoutLiveTest(provider: DropshippingProviderCode): ProviderHealthResult {
  if (provider === "cj") return { provider, status: "not_configured", authentication: "not_attempted", apiRequest: "not_attempted", messageAr: "CJ يحتاج API Key واختبار اتصال حي موثق." };
  if (provider === "aliexpress") return { provider, status: "pending_approval", authentication: "not_attempted", apiRequest: "not_attempted", messageAr: "AliExpress جاهز جزئيًا للموافقة والتفويض؛ لا يعتبر OAuth اختبارًا للـ Product API." };
  return { provider, status: "pending_approval", authentication: "not_attempted", apiRequest: "not_attempted", messageAr: "هذه المنصة بانتظار اعتماد رسمي أو صلاحيات التطبيق؛ لا يتم ادعاء اتصال حي." };
}
