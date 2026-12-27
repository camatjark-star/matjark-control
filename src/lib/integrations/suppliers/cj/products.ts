import "server-only";
import { cjRequest } from "./client";
import { normalizeCjProductSearch } from "./normalize";

export type CjProductSummary = {
  id?: string;
  nameEn?: string;
  sku?: string;
  bigImage?: string;
  sellPrice?: string | number;
  categoryId?: string;
  threeCategoryName?: string;
  deliveryCycle?: string;
  [key: string]: unknown;
};

export type CjProductDetail = CjProductSummary & {
  description?: string;
  productImageSet?: string[];
  productProEnSet?: string[];
  productWeight?: string | number;
  variants?: Array<{
    vid?: string;
    variantNameEn?: string;
    variantName?: string;
    variantSku?: string;
    variantSellPrice?: string | number;
    inventories?: Array<{ areaId?: string | number; areaEn?: string; countryCode?: string; totalInventory?: number; cjInventory?: number; factoryInventory?: number }>;
    [key: string]: unknown;
  }>;
};

export async function searchCjProducts(token: string, keyword: string, page = 1) {
  const data = await cjRequest<unknown>("/product/listV2", {
    token,
    query: { page, size: 20, keyWord: keyword, features: JSON.stringify(["enable_description", "enable_category"]) },
  });
  const normalized = normalizeCjProductSearch(data);
  return { ...normalized, products: normalized.products.slice(0, 20) };
}

export async function getCjProduct(token: string, pid: string) {
  if (!pid || pid.length > 200) throw new Error("CJ_PRODUCT_ID_INVALID");
  return cjRequest<CjProductDetail>("/product/query", { token, query: { pid } });
}

export async function listCjWarehouses(token: string) {
  return cjRequest<Array<{ id?: string; areaId?: string; areaEn?: string; countryCode?: string; disabled?: boolean }>>("/product/globalWarehouseList", { token });
}

export async function getCjVariantInventory(token: string, variantId: string) {
  if (!variantId || variantId.length > 200) throw new Error("CJ_VARIANT_ID_INVALID");
  return cjRequest<Array<{ vid?: string; areaId?: string | number; areaEn?: string; countryCode?: string; totalInventoryNum?: number; cjInventoryNum?: number; factoryInventoryNum?: number }>>("/product/stock/queryByVid", {
    token, query: { vid: variantId },
  });
}

export async function calculateCjShipping(token: string, input: { originCountry: string; destinationCountry: string; variantId: string; warehouseId: string; quantity: number }) {
  if (!/^[A-Z]{2}$/.test(input.originCountry) || !/^[A-Z]{2}$/.test(input.destinationCountry)
    || !input.variantId || input.variantId.length > 200 || !input.warehouseId || input.warehouseId.length > 40
    || !Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 100) {
    throw new Error("CJ_SHIPPING_INPUT_INVALID");
  }
  return cjRequest<Array<{ logisticName?: string; logisticPrice?: number | string; logisticAging?: string; totalPostageFee?: number | string }>>("/logistic/freightCalculate", {
    method: "POST", token, body: {
      startCountryCode: input.originCountry,
      endCountryCode: input.destinationCountry,
      storageIdList: [input.warehouseId],
      products: [{ quantity: input.quantity, vid: input.variantId }],
    },
  });
}
