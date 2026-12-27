import type { DropshippingProviderCode } from "./providers";

export type CredentialField = { key: string; labelAr: string; secret?: boolean; required?: boolean; placeholder?: string };

export const providerCredentialSchemas: Record<DropshippingProviderCode, readonly CredentialField[]> = {
  cj: [{ key: "apiKey", labelAr: "CJ API Key", secret: true, required: true }],
  aliexpress: [
    { key: "appKey", labelAr: "App Key", required: true },
    { key: "appSecret", labelAr: "App Secret", secret: true, required: true },
    { key: "callbackUrl", labelAr: "Callback URL", required: true, placeholder: "https://control.matjark.store/api/integrations/aliexpress/callback" },
  ],
  alibaba: [
    { key: "appKey", labelAr: "App Key", required: true },
    { key: "appSecret", labelAr: "App Secret", secret: true, required: true },
    { key: "callbackUrl", labelAr: "OAuth Callback URL", required: true },
  ],
  temu: [
    { key: "appKey", labelAr: "App Key", required: true },
    { key: "appSecret", labelAr: "App Secret", secret: true, required: true },
    { key: "region", labelAr: "Region", required: true, placeholder: "US/EU/Global" },
    { key: "callbackUrl", labelAr: "Authorization Callback", required: true },
  ],
  dsers: [
    { key: "developerAppId", labelAr: "Developer App / Sales Channel ID", required: true },
    { key: "appSecret", labelAr: "App Secret", secret: true, required: true },
  ],
  "1688": [
    { key: "appKey", labelAr: "App Key", required: true },
    { key: "appSecret", labelAr: "App Secret", secret: true, required: true },
  ],
};

export function validateProviderCredentials(provider: DropshippingProviderCode, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return providerCredentialSchemas[provider].filter(field => field.required).every(field => {
    const fieldValue = row[field.key];
    return typeof fieldValue === "string" && fieldValue.trim().length > 0;
  });
}
