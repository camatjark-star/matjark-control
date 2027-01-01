export type AliExpressProductVariant = {
  id: string;
  sku: string | null;
  name: string;
  price: string | null;
  stock: number | null;
  shippingOptions?: AliExpressShippingOption[];
};

export type AliExpressShippingOption = {
  code: string;
  method: string;
  shippingCost: string;
  currency: string;
  availableStock: number | null;
  estimatedDeliveryTime: string | null;
};

export type AliExpressProductSpecification = {
  name: string;
  value: string;
};

export type AliExpressProduct = {
  id: string;
  name: string;
  description: string;
  url: string | null;
  images: string[];
  price: string | null;
  currency: string;
  sku: string | null;
  category: string | null;
  stock: number | null;
  variants: AliExpressProductVariant[];
  shippingOptions?: AliExpressShippingOption[];
  specifications: AliExpressProductSpecification[];
  raw: Record<string, unknown>;
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function valueFor(source: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    const match = Object.keys(source).find(candidate => candidate.toLowerCase() === key.toLowerCase());
    if (match && source[match] !== null && source[match] !== undefined) return source[match];
  }
  return undefined;
}

function findProductObjects(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 7 || value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    const products: Record<string, unknown>[] = [];
    for (const candidate of value) {
      const item = record(candidate);
      if (item
        && text(valueFor(item, "product_id", "productId", "itemId", "item_id", "id"))
        && text(valueFor(item, "product_title", "title", "name"))) products.push(item);
    }
    return products.length ? products : value.flatMap(item => findProductObjects(item, depth + 1));
  }
  const source = value as Record<string, unknown>;
  if (text(valueFor(source, "product_id", "productId", "itemId", "item_id", "id"))
    && text(valueFor(source, "product_title", "title", "name"))) return [source];
  return Object.values(source).flatMap(item => findProductObjects(item, depth + 1));
}

function imageUrls(source: Record<string, unknown>): string[] {
  const raw = valueFor(source, "product_main_image_url", "itemMainPic", "image_url", "image_urls", "image", "images", "product_images");
  const candidates = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[;,]/) : [];
  const urls = candidates.flatMap(candidate => {
    if (typeof candidate === "string") return [candidate.trim()];
    const image = record(candidate);
    const url = image ? text(valueFor(image, "url", "image_url", "imageUrl")) : null;
    return url ? [url] : [];
  }).filter(url => /^https:\/\//i.test(url));
  return [...new Set(urls)].slice(0, 12);
}

function normalizeVariant(value: unknown, index: number): AliExpressProductVariant | null {
  const source = record(value);
  if (!source) return null;
  const id = text(valueFor(source, "sku_id", "skuId", "variant_id", "variantId", "id")) ?? `option-${index + 1}`;
  const sku = text(valueFor(source, "sku", "sku_code", "skuCode"));
  const name = text(valueFor(source, "sku_attr", "skuAttr", "name", "attributes", "properties")) ?? `Option ${index + 1}`;
  const price = text(valueFor(source, "channel_discount_price", "offer_sale_price", "sku_price", "skuPrice", "sale_price", "price", "target_sale_price"));
  const rawStock = Number(valueFor(source, "sku_available_stock", "available_stock", "sku_stock", "skuStock", "stock", "quantity", "inventory"));
  return { id, sku, name: name.slice(0, 300), price, stock: Number.isInteger(rawStock) && rawStock >= 0 ? rawStock : null };
}

function findVariants(source: Record<string, unknown>): AliExpressProductVariant[] {
  const raw = valueFor(source, "ae_item_sku_info_dtos", "sku_info", "skuInfo", "skus", "variants", "options");
  if (Array.isArray(raw)) return raw.map(normalizeVariant).filter((item): item is AliExpressProductVariant => Boolean(item)).slice(0, 100);
  const nested = record(raw);
  const rows = nested ? Object.values(nested).find(Array.isArray) : undefined;
  return Array.isArray(rows) ? rows.map(normalizeVariant).filter((item): item is AliExpressProductVariant => Boolean(item)).slice(0, 100) : [];
}

function findSpecifications(source: Record<string, unknown>): AliExpressProductSpecification[] {
  const raw = valueFor(source, "product_specs", "product_specification", "specifications", "attributes", "product_attributes", "product_properties");
  const entries = Array.isArray(raw)
    ? raw
    : record(raw)
      ? Object.entries(raw as Record<string, unknown>).map(([name, value]) => ({ name, value }))
      : [];
  return entries.flatMap(entry => {
    const row = record(entry);
    if (!row) return [];
    const name = text(valueFor(row, "name", "attr_name", "attribute_name", "property_name", "key", "label"));
    const value = text(valueFor(row, "value", "attr_value", "attribute_value", "property_value", "val"));
    return name && value ? [{ name: name.slice(0, 300), value: value.slice(0, 2000) }] : [];
  }).slice(0, 100);
}

function officialProductDetailSource(response: unknown): Record<string, unknown> | null {
  const root = record(response);
  const result = root ? record(valueFor(root, "result")) : null;
  const base = result ? record(valueFor(result, "ae_item_base_info_dto")) : null;
  if (!result || !base) return null;

  const skuRows = valueFor(result, "ae_item_sku_info_dtos");
  const skuList = Array.isArray(skuRows) ? skuRows.map(record).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
  const availablePrices = skuList.flatMap(sku => {
    const rawPrice = valueFor(sku, "channel_discount_price", "offer_sale_price", "sku_price");
    const price = Number(rawPrice);
    const stock = Number(valueFor(sku, "sku_available_stock"));
    return Number.isFinite(price) && price >= 0 && (stock > 0 || !Number.isInteger(stock)) ? [price] : [];
  });
  const allPrices = skuList.flatMap(sku => {
    const price = Number(valueFor(sku, "channel_discount_price", "offer_sale_price", "sku_price"));
    return Number.isFinite(price) && price >= 0 ? [price] : [];
  });
  const productPrice = Math.min(...(availablePrices.length ? availablePrices : allPrices));
  const stockValues = skuList.map(sku => Number(valueFor(sku, "sku_available_stock")));
  const productStock = stockValues.length > 0 && stockValues.every(stock => Number.isInteger(stock) && stock >= 0)
    ? stockValues.reduce((sum, stock) => sum + stock, 0)
    : null;
  const media = record(valueFor(result, "ae_multimedia_info_dto"));
  const logistics = record(valueFor(result, "logistics_info_dto"));
  const currency = skuList.map(sku => text(valueFor(sku, "currency_code"))).find(Boolean)
    ?? text(valueFor(base, "currency_code"));
  const productId = valueFor(base, "product_id") ?? valueFor(result, "product_id");
  const safeSkuRows = skuList.map(sku => ({
    sku_id: valueFor(sku, "sku_id"),
    sku_code: valueFor(sku, "sku_code"),
    sku_attr: valueFor(sku, "sku_attr"),
    sku_price: valueFor(sku, "sku_price"),
    offer_sale_price: valueFor(sku, "offer_sale_price"),
    channel_discount_price: valueFor(sku, "channel_discount_price"),
    currency_code: valueFor(sku, "currency_code"),
    sku_available_stock: valueFor(sku, "sku_available_stock"),
  }));
  const rawSpecifications = valueFor(result, "ae_item_properties");
  const safeSpecifications = Array.isArray(rawSpecifications) ? rawSpecifications.map(specification => {
    const row = record(specification);
    return row ? {
      attr_name: valueFor(row, "attr_name"),
      attr_value: valueFor(row, "attr_value"),
    } : null;
  }).filter(Boolean) : [];

  return {
    product_id: productId,
    product_title: valueFor(base, "subject"),
    product_description: valueFor(base, "detail", "mobile_detail"),
    product_detail_url: valueFor(result, "product_detail_url", "item_url"),
    product_main_image_url: valueFor(media ?? {}, "image_urls"),
    product_price: Number.isFinite(productPrice) ? String(productPrice) : undefined,
    currency,
    product_stock: productStock,
    category_name: valueFor(base, "category_id"),
    product_specs: safeSpecifications,
    sku_info: safeSkuRows,
    ship_to_country: valueFor(logistics ?? {}, "ship_to_country"),
  };
}

export function normalizeAliExpressShippingOptions(response: unknown): AliExpressShippingOption[] {
  const root = record(response);
  const result = root ? record(valueFor(root, "result")) ?? root : null;
  const rawOptions = result ? valueFor(result, "delivery_options", "deliveryOptions") : undefined;
  if (!Array.isArray(rawOptions)) return [];
  return rawOptions.flatMap(option => {
    const source = record(option);
    if (!source) return [];
    const code = text(valueFor(source, "code"));
    const shippingCost = text(valueFor(source, "shipping_fee_cent", "shipping_fee", "shippingFee"));
    const currency = text(valueFor(source, "shipping_fee_currency", "shippingFeeCurrency"))?.toUpperCase();
    const amount = Number(shippingCost);
    if (!code || shippingCost === null || !Number.isFinite(amount) || amount < 0 || !currency || !/^[A-Z]{3}$/.test(currency)) return [];
    const rawStock = Number(valueFor(source, "available_stock", "availableStock"));
    return [{
      code: code.slice(0, 120),
      method: (text(valueFor(source, "company", "name")) ?? code).slice(0, 160),
      shippingCost,
      currency,
      availableStock: Number.isInteger(rawStock) && rawStock >= 0 ? rawStock : null,
      estimatedDeliveryTime: text(valueFor(source, "estimated_delivery_time", "estimatedDeliveryTime", "max_delivery_days"))?.slice(0, 100) ?? null,
    }];
  }).sort((left, right) => Number(left.shippingCost) - Number(right.shippingCost));
}

export function normalizeAliExpressProducts(response: unknown): AliExpressProduct[] {
  return findProductObjects(response).flatMap(source => {
    const id = text(valueFor(source, "product_id", "productId", "itemId", "item_id", "id"));
    const name = text(valueFor(source, "product_title", "title", "name"));
    if (!id || !name) return [];
    const stockValue = Number(valueFor(source, "product_stock", "stock", "inventory", "quantity"));
    const rawPrice = text(valueFor(source, "target_sale_price", "targetSalePrice", "salePrice", "sale_price", "product_price", "price"));
    const rawCurrency = text(valueFor(source, "target_sale_price_currency", "targetSalePriceCurrency", "salePriceCurrency", "currency_code", "currency"));
    const knownFields = new Set([
      "product_id", "productid", "itemid", "item_id", "product_title", "title", "name",
      "product_detail_url", "product_url", "itemurl", "url", "product_main_image_url", "itemmainpic",
      "image_url", "image", "images", "product_images", "target_sale_price", "targetsaleprice",
      "target_sale_price_currency", "targetsalepricecurrency", "saleprice", "salepricecurrency",
      "sale_price", "product_price", "price", "currency", "sku", "product_sku", "product_description",
      "description", "product_detail", "category_name", "first_level_category_name", "cateid",
      "product_stock", "stock", "inventory", "quantity", "ae_item_sku_info_dtos", "sku_info", "skuinfo",
      "skus", "variants", "options", "product_specs", "product_specification", "specifications",
      "attributes", "product_attributes", "product_properties",
    ]);
    const safeRaw = Object.fromEntries(Object.entries(source).filter(([key]) => knownFields.has(key.toLowerCase())));
    return [{
      id,
      name: name.slice(0, 500),
      description: (text(valueFor(source, "product_description", "description", "product_detail")) ?? "").slice(0, 12000),
      url: text(valueFor(source, "product_detail_url", "product_url", "itemUrl", "url")),
      images: imageUrls(source),
      price: rawPrice,
      currency: rawCurrency?.toUpperCase().slice(0, 3) ?? "",
      sku: text(valueFor(source, "sku", "product_sku")),
      category: text(valueFor(source, "category_name", "first_level_category_name", "cateId")),
      stock: Number.isInteger(stockValue) && stockValue >= 0 ? stockValue : null,
      variants: findVariants(source),
      specifications: findSpecifications(source),
      raw: safeRaw,
    }];
  }).slice(0, 100);
}

export function inspectAliExpressProductResponse(response: unknown): {
  resultCount: number;
  firstResultShape: Record<string, string> | null;
  providerErrorCode: string | null;
} {
  const products = findProductObjects(response);
  const first = products[0];
  const findProviderErrorCode = (value: unknown, depth = 0): string | null => {
    if (depth > 7 || value === null || typeof value !== "object") return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const code = findProviderErrorCode(item, depth + 1);
        if (code) return code;
      }
      return null;
    }
    const source = value as Record<string, unknown>;
    if (depth === 0 && "code" in source && String(source.code) !== "0" && "msg" in source) {
      const candidate = text(source.code);
      if (candidate) return /^[A-Za-z0-9_.:-]{1,64}$/.test(candidate) ? candidate : "UNRECOGNIZED";
    }
    for (const [key, nested] of Object.entries(source)) {
      if (key.toLowerCase() === "error_response" || key.toLowerCase() === "errorresponse") {
        const error = record(nested);
        const candidate = error ? text(valueFor(error, "code", "error_code", "errorCode", "type")) : null;
        if (candidate) return /^[A-Za-z0-9_.:-]{1,64}$/.test(candidate) ? candidate : "UNRECOGNIZED";
      }
      const code = findProviderErrorCode(nested, depth + 1);
      if (code) return code;
    }
    return null;
  };
  return {
    resultCount: products.length,
    firstResultShape: first
      ? Object.fromEntries(Object.entries(first).slice(0, 40).map(([key, value]) => [
        key.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 60),
        value === null ? "null"
          : Array.isArray(value) ? `array(${value.length})`
            : typeof value,
      ]))
      : null,
    providerErrorCode: findProviderErrorCode(response),
  };
}

export function normalizeAliExpressProduct(response: unknown, expectedId?: string): AliExpressProduct | null {
  const normalizedSource = officialProductDetailSource(response);
  const product = normalizeAliExpressProducts(normalizedSource ?? response).find(candidate => !expectedId || candidate.id === expectedId);
  return product ?? null;
}
