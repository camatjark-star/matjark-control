import { createSafkaClient } from "@/lib/integrations/local-suppliers/safka";
import { createMsweqClient, validateMsweqCredentials } from "@/lib/integrations/local-suppliers/msweq";

export type LocalSupplierId = "safka" | "taager" | "angazny" | "msweq";
export type PendingLocalSupplierId = Exclude<LocalSupplierId, "safka">;

function isPendingLocalSupplierId(value: string): value is PendingLocalSupplierId {
  return value === "taager" || value === "angazny" || value === "msweq";
}

export function parsePendingLocalSupplierCredential(providerId: unknown, value: unknown) {
  if (typeof providerId !== "string" || !isPendingLocalSupplierId(providerId)) return null;
  if (typeof value !== "string") return null;
  const credential = value.trim();
  if (!credential || credential.length > 8192) return null;
  return { providerId, credential };
}

export class LocalSupplierAccessRequired extends Error {
  constructor(readonly providerId: LocalSupplierId) {
    super(`${providerId}_official_api_access_required`);
    this.name = "LocalSupplierAccessRequired";
  }
}

export function createLocalSupplierAdapter(providerId: LocalSupplierId, credential?: string) {
  if (providerId === "safka") {
    if (!credential) throw new Error("SAFKA_CREDENTIALS_MISSING");
    return { providerId, catalog: createSafkaClient(credential) };
  }
  if (providerId === "msweq") {
    if (!credential) throw new Error("MSWEQ_CREDENTIALS_MISSING");
    let parsed: unknown;
    try { parsed = JSON.parse(credential); } catch { throw new Error("MSWEQ_CREDENTIALS_UNREADABLE"); }
    const record = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
    const credentials = validateMsweqCredentials(record?.apiKey, record?.signingSecret);
    if (!credentials) throw new Error("MSWEQ_CREDENTIALS_UNREADABLE");
    return { providerId, catalog: createMsweqClient(credentials) };
  }
  throw new LocalSupplierAccessRequired(providerId);
}
