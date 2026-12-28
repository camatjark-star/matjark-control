import test from "node:test";
import assert from "node:assert/strict";
import { calculateGlobalSellingPrice, calculateGlobalSupplyEditPreview, resolveGlobalPriceRule, type GlobalPriceRule } from "../src/lib/dropshipping/pricing";
import { dropshippingProviders, hasProviderCapability, providerStatusLabel } from "../src/lib/dropshipping/providers";

test("calculates landed cost and percentage profit using decimal arithmetic", () => {
  const result = calculateGlobalSellingPrice({
    supplierProductCost: "500.00",
    internationalShipping: "100.00",
    exchangeRateToEgp: "1.00000000",
  }, { scope: "global", percentage: "25" });
  assert.deepEqual(result, {
    landedCostEgp: "600.00",
    sellingPriceEgp: "750.00",
    expectedProfitEgp: "150.00",
    ruleScope: "global",
    lossApproved: false,
  });
});

test("converts foreign cost, adds known fees and applies minimum profit", () => {
  const result = calculateGlobalSellingPrice({
    supplierProductCost: "12.50",
    internationalShipping: "2.50",
    exchangeRateToEgp: "50.00000000",
    customsAndImportFeesEgp: "25.00",
    paymentFeesEgp: "7.50",
  }, { scope: "supplier", percentage: "5", minimumProfitEgp: "100" });
  assert.equal(result.landedCostEgp, "782.50");
  assert.equal(result.sellingPriceEgp, "882.50");
});

test("rejects a manual sale below known landed cost unless loss is explicitly allowed", () => {
  const input = { supplierProductCost: "100", internationalShipping: "10", exchangeRateToEgp: "1" };
  assert.throws(() => calculateGlobalSellingPrice(input, { scope: "product", manualSellingPriceEgp: "99" }), /SELLING_PRICE_BELOW_LANDED_COST/);
  assert.equal(calculateGlobalSellingPrice(input, { scope: "product", manualSellingPriceEgp: "99", allowLoss: true }).expectedProfitEgp, "-11.00");
});

test("resolves the most specific configured rule before provider and global rules", () => {
  const rules: GlobalPriceRule[] = [
    { scope: "global", percentage: "5" },
    { scope: "supplier", scopeId: "supplier-1", percentage: "10" },
    { scope: "product", scopeId: "product-1", percentage: "15" },
    { scope: "variant", scopeId: "variant-1", percentage: "20" },
  ];
  assert.equal(resolveGlobalPriceRule(rules, { productId: "product-1", supplierId: "supplier-1", providerCode: "alibaba", variantId: "variant-1" })?.scope, "variant");
  assert.equal(resolveGlobalPriceRule(rules, { productId: "product-1", supplierId: "supplier-1", providerCode: "alibaba" })?.scope, "product");
});

test("only advertises supplier-order submission for an implemented official endpoint", () => {
  assert.equal(hasProviderCapability("cj", "create_supplier_order"), true);
  assert.equal(hasProviderCapability("aliexpress", "create_supplier_order"), false);
  assert.equal(dropshippingProviders.aliexpress.readiness, "unsupported_current_api");
  assert.equal(dropshippingProviders.cj.readiness, "pending_credentials");
  assert.equal(providerStatusLabel(dropshippingProviders.dsers.readiness), "بانتظار اعتماد المنصة");
});

test("supply editor recalculates sale price from changed costs and profit percent", () => {
  const preview = calculateGlobalSupplyEditPreview({
    supplierProductCost: "24.66",
    internationalShipping: "139.5",
    exchangeRateToEgp: "50",
    profitPercent: "10",
    salePriceEgp: "8208",
    editedField: "cost",
  });
  assert.deepEqual(preview, {
    landedCostEgp: "8208.00",
    salePriceEgp: "9028.80",
    expectedProfitEgp: "820.80",
    profitPercent: "10.0000",
  });
  const fxChanged = calculateGlobalSupplyEditPreview({
    supplierProductCost: "24.66",
    internationalShipping: "139.5",
    exchangeRateToEgp: "60",
    profitPercent: "10",
    salePriceEgp: "9028.80",
    editedField: "cost",
  });
  assert.equal(fxChanged.landedCostEgp, "9849.60");
  assert.equal(fxChanged.salePriceEgp, "10834.56");
});

test("supply editor recalculates the profit percent when sale price is changed", () => {
  const preview = calculateGlobalSupplyEditPreview({
    supplierProductCost: "24.66",
    internationalShipping: "139.5",
    exchangeRateToEgp: "50",
    profitPercent: "10",
    salePriceEgp: "9028.80",
    editedField: "sale_price",
  });
  assert.equal(preview.profitPercent, "10.0000");
  assert.equal(preview.expectedProfitEgp, "820.80");
});
