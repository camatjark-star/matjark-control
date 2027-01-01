import "server-only";
import { aliexpressRequest } from "./client";
import {
  aliExpressFreightQueryParameters,
  aliExpressProductDetailParameters,
  aliExpressProductSearchParameters,
  type AliExpressProductSort,
} from "./schemas";

export function searchAliExpressProducts(
  accessToken: string,
  keywords: string,
  page = 1,
  pageSize = 20,
  sortBy: AliExpressProductSort = "orders,desc",
  diagnosticId?: string,
) {
  const methodName = "aliexpress.ds.text.search";
  const parameters = aliExpressProductSearchParameters(keywords, page, pageSize, {
    locale: process.env.ALIEXPRESS_PRODUCTS_SEARCH_LOCALE?.trim() || "en_US",
    countryCode: process.env.ALIEXPRESS_PRODUCTS_SHIP_TO_COUNTRY?.trim().toUpperCase() || "EG",
    currency: process.env.ALIEXPRESS_PRODUCTS_SEARCH_CURRENCY?.trim().toUpperCase() || "EGP",
    sortBy,
  });
  return aliexpressRequest(methodName, accessToken, parameters, diagnosticId);
}

export function getAliExpressProduct(accessToken: string, productId: string) {
  const methodName = process.env.ALIEXPRESS_PRODUCT_DETAIL_METHOD?.trim() || "aliexpress.ds.product.get";
  const locale = process.env.ALIEXPRESS_PRODUCTS_SEARCH_LOCALE?.trim() || "en_US";
  return aliexpressRequest(methodName, accessToken, aliExpressProductDetailParameters(productId, {
    shipToCountry: process.env.ALIEXPRESS_PRODUCTS_SHIP_TO_COUNTRY?.trim() || "EG",
    currency: process.env.ALIEXPRESS_PRODUCTS_SEARCH_CURRENCY?.trim() || "EGP",
    language: locale.split("_")[0],
  }));
}

export function getAliExpressFreightOptions(
  accessToken: string,
  productId: string,
  selectedSkuId?: string,
) {
  const locale = process.env.ALIEXPRESS_PRODUCTS_SEARCH_LOCALE?.trim() || "en_US";
  return aliexpressRequest("aliexpress.ds.freight.query", accessToken, aliExpressFreightQueryParameters(productId, selectedSkuId, {
    shipToCountry: process.env.ALIEXPRESS_PRODUCTS_SHIP_TO_COUNTRY?.trim() || "EG",
    currency: process.env.ALIEXPRESS_PRODUCTS_SEARCH_CURRENCY?.trim() || "EGP",
    locale,
  }));
}
