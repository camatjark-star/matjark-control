import "server-only";
import { aliexpressRequest } from "./client";
import { positiveInteger, requiredString } from "./schemas";

export function searchAliExpressProducts(accessToken: string, keywords: string, page = 1, pageSize = 20) {
  requiredString(keywords, "keywords");
  positiveInteger(page, "page");
  positiveInteger(pageSize, "pageSize");
  const methodName = process.env.ALIEXPRESS_PRODUCTS_SEARCH_METHOD?.trim();
  if (!methodName) throw new Error("ALIEXPRESS_PRODUCTS_SEARCH_METHOD_MISSING");
  return aliexpressRequest(methodName, accessToken, { keywords, page, page_size: pageSize });
}

export function getAliExpressProduct(accessToken: string, productId: string) {
  requiredString(productId, "productId");
  const methodName = process.env.ALIEXPRESS_PRODUCT_DETAIL_METHOD?.trim();
  if (!methodName) throw new Error("ALIEXPRESS_PRODUCT_DETAIL_METHOD_MISSING");
  return aliexpressRequest(methodName, accessToken, { product_id: productId });
}
