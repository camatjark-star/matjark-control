import assert from "node:assert/strict";
import test from "node:test";
import { displayText } from "../src/lib/localization";

test("displayText selects Arabic or English from localized JSON values", () => {
  assert.equal(displayText({ ar: "تصنيف", en: "Category" }), "تصنيف");
  assert.equal(displayText({ en: "Warehouse" }), "Warehouse");
  assert.equal(displayText({ ar: "", en: "Fallback" }), "Fallback");
});

test("displayText handles plain text, escaped Unicode, numbers, and missing values", () => {
  assert.equal(displayText("Warehouse"), "Warehouse");
  assert.equal(displayText("\\u062a\\u0635\\u0646\\u064a\\u0641"), "تصنيف");
  assert.equal(displayText(42), "42");
  assert.equal(displayText(null), "");
  assert.equal(displayText(["unexpected"]), "");
});
