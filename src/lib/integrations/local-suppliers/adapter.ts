import { createSafkaClient } from "@/lib/integrations/local-suppliers/safka";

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
  throw new LocalSupplierAccessRequired(providerId);
}
