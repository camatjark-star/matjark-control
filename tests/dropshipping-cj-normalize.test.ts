import assert from "node:assert/strict";
import test from "node:test";
import { normalizeCjProductDetail } from "../src/lib/integrations/suppliers/cj/normalize";

test("CJ product detail normalization keeps provider IDs and verified variant stock", () => {
  const product = normalizeCjProductDetail({
    pid: "pid-1",
    productNameEn: "Desk lamp",
    sellPrice: 12.5,
    productWeight: "250",
    bigImage: "https://cf.cjdropshipping.com/main.webp",
    productImageSet: ["https://cf.cjdropshipping.com/main.webp", "https://cf.cjdropshipping.com/extra.webp"],
    productProEnSet: ["COMMON"],
    variants: [
      { vid: "vid-1", variantNameEn: "Black", variantSku: "SKU-B", variantSellPrice: 12.5, inventories: [{ countryCode: "CN", totalInventory: 8 }, { countryCode: "US", totalInventory: 3 }] },
      { vid: "vid-2", variantNameEn: "White", variantSellPrice: 13, inventories: [] },
    ],
  }, "fallback");

  assert.equal(product.id, "pid-1");
  assert.equal(product.name, "Desk lamp");
  assert.equal(product.price, "12.5");
  assert.equal(product.weightGrams, 250);
  assert.deepEqual(product.images, ["https://cf.cjdropshipping.com/main.webp", "https://cf.cjdropshipping.com/extra.webp"]);
  assert.deepEqual(product.variants[0], { id: "vid-1", name: "Black", sku: "SKU-B", price: "12.5", stock: 11, countryCodes: ["CN", "US"], warehouses: [
    { id: null, name: "CN", countryCode: "CN", quantity: 8 }, { id: null, name: "US", countryCode: "US", quantity: 3 },
  ] });
  assert.equal(product.variants[1].stock, null);
});

test("CJ detail normalization bounds arrays and safely handles malformed fields", () => {
  const manyVariants = Array.from({ length: 120 }, (_, index) => ({ vid: `v-${index}`, variantNameEn: `Option ${index}` }));
  const product = normalizeCjProductDetail({
    pid: null,
    productNameEn: { unexpected: true },
    productImageSet: ["", null, 5, "https://cf.cjdropshipping.com/a.webp"],
    productProEnSet: "not-an-array",
    variants: manyVariants,
  }, "fallback-id");
  assert.equal(product.id, "fallback-id");
  assert.equal(product.variants.length, 100);
  assert.equal(product.images.length, 1);
  assert.equal(product.properties.length, 0);
});
