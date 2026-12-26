import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type CjShippingQuoteProof = {
  originCountry: string;
  destinationCountry: string;
  variantId: string;
  method: string;
  costUsd: string;
  expiresAt: number;
  signature: string;
};

function proofKey(material: Uint8Array) {
  return createHash("sha256").update("matjark-cj-shipping-quote-v1").update(material).digest();
}

function message(input: Omit<CjShippingQuoteProof, "signature">) {
  return [input.originCountry, input.destinationCountry, input.variantId, input.method, input.costUsd, input.expiresAt].join("\0");
}

export function signCjShippingQuoteCore(material: Uint8Array, input: Omit<CjShippingQuoteProof, "signature">): CjShippingQuoteProof {
  const signature = createHmac("sha256", proofKey(material)).update(message(input)).digest("base64url");
  return { ...input, signature };
}

export function verifyCjShippingQuoteCore(
  material: Uint8Array,
  value: unknown,
  expected: { variantId: string; costUsd: string },
  now = Date.now(),
  validForMs = 15 * 60_000,
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proof = value as Partial<CjShippingQuoteProof>;
  if (!/^[A-Z]{2}$/.test(String(proof.originCountry ?? "")) || proof.destinationCountry !== "EG"
    || proof.variantId !== expected.variantId || proof.costUsd !== expected.costUsd
    || typeof proof.method !== "string" || !proof.method || proof.method.length > 120
    || !Number.isInteger(proof.expiresAt) || typeof proof.signature !== "string") return false;
  if (proof.expiresAt! < now || proof.expiresAt! > now + validForMs + 5_000) return false;
  const unsigned = {
    originCountry: proof.originCountry,
    destinationCountry: proof.destinationCountry,
    variantId: proof.variantId,
    method: proof.method,
    costUsd: proof.costUsd,
    expiresAt: proof.expiresAt,
  } as Omit<CjShippingQuoteProof, "signature">;
  const expectedSignature = createHmac("sha256", proofKey(material)).update(message(unsigned)).digest();
  let suppliedSignature: Buffer;
  try { suppliedSignature = Buffer.from(proof.signature, "base64url"); } catch { return false; }
  return expectedSignature.byteLength === suppliedSignature.byteLength && timingSafeEqual(expectedSignature, suppliedSignature);
}
