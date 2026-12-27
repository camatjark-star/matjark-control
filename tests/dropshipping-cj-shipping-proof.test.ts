import assert from "node:assert/strict";
import test from "node:test";
import { signCjShippingQuoteCore, verifyCjShippingQuoteCore } from "../src/lib/integrations/suppliers/cj/shipping-quote-proof-core";

const key = Buffer.from("0123456789abcdef0123456789abcdef", "utf8");

test("CJ shipping quote proof binds the destination, variant, method and exact amount", () => {
  const now = 1_900_000_000_000;
  const proof = signCjShippingQuoteCore(key, {
    originCountry: "CN", destinationCountry: "EG", variantId: "variant-1", warehouseId: "1", warehouseName: "China Warehouse", stockQuantity: 5, method: "CJ Packet",
    costUsd: "4.20", expiresAt: now + 60_000,
  });
  assert.equal(verifyCjShippingQuoteCore(key, proof, { variantId: "variant-1", warehouseId: "1", costUsd: "4.20" }, now), true);
  assert.equal(verifyCjShippingQuoteCore(key, proof, { variantId: "variant-2", warehouseId: "1", costUsd: "4.20" }, now), false);
  assert.equal(verifyCjShippingQuoteCore(key, proof, { variantId: "variant-1", warehouseId: "2", costUsd: "4.20" }, now), false);
  assert.equal(verifyCjShippingQuoteCore(key, proof, { variantId: "variant-1", warehouseId: "1", costUsd: "4.21" }, now), false);
  assert.equal(verifyCjShippingQuoteCore(Buffer.alloc(32, 7), proof, { variantId: "variant-1", warehouseId: "1", costUsd: "4.20" }, now), false);
});

test("CJ shipping quote proof rejects expired or modified provider data", () => {
  const now = 1_900_000_000_000;
  const proof = signCjShippingQuoteCore(key, {
    originCountry: "CN", destinationCountry: "EG", variantId: "variant-1", warehouseId: "1", warehouseName: "China Warehouse", stockQuantity: 1, method: "CJ Packet",
    costUsd: "4.20", expiresAt: now - 1,
  });
  assert.equal(verifyCjShippingQuoteCore(key, proof, { variantId: "variant-1", warehouseId: "1", costUsd: "4.20" }, now), false);
  const changed = { ...proof, method: "Free shipping" };
  assert.equal(verifyCjShippingQuoteCore(key, changed, { variantId: "variant-1", warehouseId: "1", costUsd: "4.20" }, now), false);
  const changedInventory = { ...proof, stockQuantity: 99 };
  assert.equal(verifyCjShippingQuoteCore(key, changedInventory, { variantId: "variant-1", warehouseId: "1", costUsd: "4.20" }, now), false);
});
