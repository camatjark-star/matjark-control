export type AliExpressProductVariant = {
  id: string;
  sku: string | null;
  name: string;
  price: string | null;
  stock: number | null;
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
      if (item && text(valueFor(item, "product_id", "productId", "id"))) products.push(item);
    }
    return products.length ? products : value.flatMap(item => findProductObjects(item, depth + 1));
  }
  const source = value as Record<string, unknown>;
  if (text(valueFor(source, "product_id", "productId", "id")) && text(valueFor(source, "product_title", "title", "name"))) return [source];
  return Object.values(source).flatMap(item => findProductObjects(item, depth + 1));
}

function imageUrls(source: Record<string, unknown>): string[] {
  const raw = valueFor(source, "product_main_image_url", "image_url", "image", "images", "product_images");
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
  const price = text(valueFor(source, "sku_price", "skuPrice", "sale_price", "price", "target_sale_price"));
  const rawStock = Number(valueFor(source, "sku_stock", "skuStock", "stock", "quantity", "inventory"));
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

export function normalizeAliExpressProducts(response: unknown): AliExpressProduct[] {
  return findProductObjects(response).flatMap(source => {
    const id = text(valueFor(source, "product_id", "productId", "id"));
    const name = text(valueFor(source, "product_title", "title", "name"));
    if (!id || !name) return [];
    const stockValue = Number(valueFor(source, "product_stock", "stock", "inventory", "quantity"));
    const rawPrice = text(valueFor(source, "target_sale_price", "targetSalePrice", "sale_price", "product_price", "price"));
    const rawCurrency = text(valueFor(source, "target_sale_price_currency", "targetSalePriceCurrency", "currency"));
    const knownFields = new Set(["product_id", "product_title", "title", "name", "product_detail_url", "product_url", "url", "product_main_image_url", "image_url", "image", "images", "product_images", "target_sale_price", "target_sale_price_currency", "sale_price", "product_price", "price", "currency", "sku", "product_sku", "product_description", "description", "product_detail", "category_name", "first_level_category_name", "product_stock", "stock", "inventory", "quantity", "ae_item_sku_info_dtos", "sku_info", "skuinfo", "skus", "variants", "options", "product_specs", "product_specification", "specifications", "attributes", "product_attributes", "product_properties"]);
    const safeRaw = Object.fromEntries(Object.entries(source).filter(([key]) => knownFields.has(key.toLowerCase())));
    return [{
      id,
      name: name.slice(0, 500),
      description: (text(valueFor(source, "product_description", "description", "product_detail")) ?? "").slice(0, 12000),
      url: text(valueFor(source, "product_detail_url", "product_url", "url")),
      images: imageUrls(source),
      price: rawPrice,
      currency: rawCurrency?.toUpperCase().slice(0, 3) ?? "",
      sku: text(valueFor(source, "sku", "product_sku")),
      category: text(valueFor(source, "category_name", "first_level_category_name")),
      stock: Number.isInteger(stockValue) && stockValue >= 0 ? stockValue : null,
      variants: findVariants(source),
      specifications: findSpecifications(source),
      raw: safeRaw,
    }];
  }).slice(0, 100);
}

export function normalizeAliExpressProduct(response: unknown, expectedId?: string): AliExpressProduct | null {
  const product = normalizeAliExpressProducts(response).find(candidate => !expectedId || candidate.id === expectedId);
  return product ?? null;
}
