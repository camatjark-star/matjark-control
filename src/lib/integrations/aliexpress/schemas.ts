export function requiredString(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`ALIEXPRESS_INPUT_INVALID_${field.toUpperCase()}`);
  return value.trim();
}

export function positiveInteger(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new Error(`ALIEXPRESS_INPUT_INVALID_${field.toUpperCase()}`);
  return value;
}

export const ALIEXPRESS_PRODUCT_SORTS = [
  "orders,desc",
  "min_price,asc",
  "min_price,desc",
  "orders,asc",
  "comments,desc",
  "comments,asc",
] as const;

export type AliExpressProductSort = typeof ALIEXPRESS_PRODUCT_SORTS[number];

export function isAliExpressProductSort(value: unknown): value is AliExpressProductSort {
  return typeof value === "string" && ALIEXPRESS_PRODUCT_SORTS.some(sort => sort === value);
}

export function aliExpressProductSearchParameters(
  keywords: unknown,
  page: unknown,
  pageSize: unknown,
  options: { locale: unknown; countryCode: unknown; currency: unknown; sortBy?: unknown } = {
    locale: "en_US",
    countryCode: "EG",
    currency: "EGP",
    sortBy: "orders,desc",
  },
) {
  const locale = requiredString(options.locale, "locale");
  const countryCode = requiredString(options.countryCode, "countryCode").toUpperCase();
  const currency = requiredString(options.currency, "currency").toUpperCase();
  if (!/^[a-z]{2}_[A-Z]{2}$/.test(locale)) throw new Error("ALIEXPRESS_INPUT_INVALID_LOCALE");
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("ALIEXPRESS_INPUT_INVALID_COUNTRYCODE");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("ALIEXPRESS_INPUT_INVALID_CURRENCY");
  const sortBy = options.sortBy === undefined ? "orders,desc" : options.sortBy;
  if (!isAliExpressProductSort(sortBy)) throw new Error("ALIEXPRESS_INPUT_INVALID_SORTBY");
  return {
    keyWord: requiredString(keywords, "keywords"),
    local: locale,
    countryCode,
    currency,
    sortBy,
    pageIndex: positiveInteger(page, "page"),
    pageSize: positiveInteger(pageSize, "pageSize"),
  };
}

export function aliExpressProductDetailParameters(
  productId: unknown,
  options: { shipToCountry: unknown; currency: unknown; language: unknown },
) {
  const shipToCountry = requiredString(options.shipToCountry, "shipToCountry").toUpperCase();
  const currency = requiredString(options.currency, "currency").toUpperCase();
  if (!/^[A-Z]{2}$/.test(shipToCountry)) throw new Error("ALIEXPRESS_INPUT_INVALID_SHIPTOCOUNTRY");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("ALIEXPRESS_INPUT_INVALID_CURRENCY");
  return {
    ship_to_country: shipToCountry,
    product_id: requiredString(productId, "productId"),
    target_currency: currency,
    target_language: requiredString(options.language, "language"),
  };
}

export function aliExpressFreightQueryParameters(
  productId: unknown,
  selectedSkuId: unknown,
  options: { shipToCountry: unknown; currency: unknown; locale: unknown },
) {
  const shipToCountry = requiredString(options.shipToCountry, "shipToCountry").toUpperCase();
  const currency = requiredString(options.currency, "currency").toUpperCase();
  const locale = requiredString(options.locale, "locale");
  if (!/^[A-Z]{2}$/.test(shipToCountry)) throw new Error("ALIEXPRESS_INPUT_INVALID_SHIPTOCOUNTRY");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("ALIEXPRESS_INPUT_INVALID_CURRENCY");
  if (!/^[a-z]{2}_[A-Z]{2}$/.test(locale)) throw new Error("ALIEXPRESS_INPUT_INVALID_LOCALE");
  const selectedSku = selectedSkuId === undefined ? "" : requiredString(selectedSkuId, "selectedSkuId");
  return {
    queryDeliveryReq: JSON.stringify({
      quantity: "1",
      shipToCountry,
      productId: requiredString(productId, "productId"),
      ...(selectedSku ? { selectedSkuId: selectedSku } : {}),
      language: locale,
      currency,
      locale,
    }),
  };
}
