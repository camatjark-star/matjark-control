import assert from "node:assert/strict";
import test from "node:test";
import { normalizeCjProductDetail, normalizeCjProductSearch } from "../src/lib/integrations/suppliers/cj/normalize";

test("CJ Product List V2 normalizes nested data.result rows", () => {
  const result = normalizeCjProductSearch({
    data: { result: { totalRecords: 1, list: [{ productId: "cj-nested-1", productNameEn: "Travel bag", sku: "BAG-1", bigImage: "https://cf.cjdropshipping.com/bag.jpg", sellPrice: "8.50" }] } },
  });
  assert.equal(result.total, 1);
  assert.equal(result.products[0]?.id, "cj-nested-1");
  assert.equal(result.products[0]?.name, "Travel bag");
});

test("CJ Product List V2 normalizes its documented content.productList shape", () => {
  const result = normalizeCjProductSearch({
    pageSize: 20,
    pageNumber: 1,
    totalRecords: 8,
    content: [{
      productList: [{
        id: "cj-pid-1",
        nameEn: "Desk lamp",
        sku: "CJ-SKU-1",
        bigImage: "https://cf.cjdropshipping.com/lamp.jpg",
        nowPrice: "5.25",
        sellPrice: "6.00",
        threeCategoryName: "Lighting",
        deliveryCycle: "3-5",
      }],
    }],
  });

  assert.equal(result.total, 8);
  assert.deepEqual(result.products, [{
    id: "cj-pid-1", name: "Desk lamp", sku: "CJ-SKU-1", image: "https://cf.cjdropshipping.com/lamp.jpg",
    price: "5.25", category: "Lighting", deliveryDays: "3-5",
    salesCount: null, discountPercent: null, freeShipping: null,
  }]);
});

test("CJ Product List V2 normalization supports direct content rows", () => {
  const result = normalizeCjProductSearch({
    totalRecords: 1,
    content: [{ id: "cj-pid-direct", nameEn: "Phone case", sku: "SKU-DIRECT", nowPrice: 3.5 }],
  });
  assert.equal(result.total, 1);
  assert.equal(result.products[0]?.id, "cj-pid-direct");
  assert.equal(result.products[0]?.name, "Phone case");
  assert.equal(result.products[0]?.price, "3.5");
});

test("CJ Product List V2 normalization tolerates an empty or malformed response", () => {
  assert.deepEqual(normalizeCjProductSearch(null), { products: [], total: 0 });
  assert.deepEqual(normalizeCjProductSearch({ content: [{ productList: [{ nameEn: "missing id" }] }] }), { products: [], total: 0 });
});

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
