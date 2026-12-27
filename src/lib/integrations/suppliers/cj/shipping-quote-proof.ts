import "server-only";
import { signCjShippingQuoteCore, verifyCjShippingQuoteCore, type CjShippingQuoteProof } from "./shipping-quote-proof-core";

const VALID_FOR_MS = 15 * 60_000;

function proofKey() {
  const configured = process.env.DROPSHIPPING_ENCRYPTION_KEY?.trim();
  if (!configured) throw new Error("DROPSHIPPING_ENCRYPTION_KEY_MISSING");
  const material = /^[0-9a-f]{64}$/i.test(configured) ? Buffer.from(configured, "hex") : Buffer.from(configured, "base64");
  if (material.byteLength !== 32) throw new Error("DROPSHIPPING_ENCRYPTION_KEY_INVALID");
  return material;
}

export function signCjShippingQuote(input: Omit<CjShippingQuoteProof, "signature" | "expiresAt">) {
  const proof = { ...input, expiresAt: Date.now() + VALID_FOR_MS };
  return signCjShippingQuoteCore(proofKey(), proof);
}

export function verifyCjShippingQuote(value: unknown, expected: { variantId: string; warehouseId: string; costUsd: string }) {
  return verifyCjShippingQuoteCore(proofKey(), value, expected, Date.now(), VALID_FOR_MS);
}
