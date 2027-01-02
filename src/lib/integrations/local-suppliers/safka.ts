export const SAFKA_API_BASE = "https://api.safka-eg.com/api/v1/public";

export type SafkaProperty = {
  _id?: string;
  key?: string;
  value?: unknown;
  sale_price?: unknown;
  supplier_cost_egp?: unknown;
  supplier_cost?: unknown;
  cost_price?: unknown;
  stock_quantity?: unknown;
  available_quantity?: unknown;
  inventory_quantity?: unknown;
  quantity?: unknown;
  stock?: unknown;
  is_available?: boolean;
  [key: string]: unknown;
};

export type SafkaProduct = {
  _id?: string;
  name?: string;
  description?: string;
  barcode?: string;
  sale_price?: unknown;
  commission?: unknown;
  supplier_cost_egp?: unknown;
  supplier_cost?: unknown;
  cost_price?: unknown;
  stock_quantity?: unknown;
  available_quantity?: unknown;
  inventory_quantity?: unknown;
  quantity?: unknown;
  stock?: unknown;
  image?: string;
  images?: unknown;
  properties?: unknown;
  is_active?: boolean;
  [key: string]: unknown;
};

export type LocalSupplierProductInput = {
  provider_id: "safka" | "msweq";
  external_product_id: string;
  external_sku: string | null;
  name: { ar: string };
  description: { ar: string };
  images: string[];
  category_name: string | null;
  currency: "EGP";
  source_price: number | null;
  supplier_cost_egp: number | null;
  manual_stock_quantity: number | null;
  provider_available: boolean;
  variants: Array<{
    _id: string;
    key: string;
    sale_price: number | null;
    supplier_cost_egp: number | null;
    stock_quantity: number | null;
    is_available: boolean;
  }>;
  shipping_note: string;
  source_payload: Record<string, unknown>;
  last_synced_at: string;
};

export class SafkaApiError extends Error {
  constructor(
    readonly code: string,
    readonly uncertain: boolean,
    readonly httpStatus?: number,
  ) {
    super(code);
    this.name = "SafkaApiError";
  }
}

export function validateSafkaApiKeyInput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  return key.length >= 8 && key.length <= 8192 ? key : null;
}

function numericValue(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function quantityValue(record: Record<string, unknown>, depth = 0): number | null {
  for (const field of [
    "stock_quantity",
    "stockQuantity",
    "available_quantity",
    "availableQuantity",
    "quantity_available",
    "quantityAvailable",
    "available_stock",
    "availableStock",
    "inventory_quantity",
    "inventoryQuantity",
    "stock_count",
    "stockCount",
    "remaining_quantity",
    "remainingQuantity",
    "quantity",
    "qty",
    "stock",
  ]) {
    const value = record[field];
    const parsed = typeof value === "number" || (typeof value === "string" && /^\d+(?:\.0+)?$/.test(value.trim())) ? Number(value) : null;
    if (parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 1_000_000) return parsed;
  }
  if (depth < 2) {
    for (const field of ["inventory", "stock_info", "stockInfo", "stock_details", "stockDetails", "stock"]) {
      const nested = record[field];
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        const quantity = quantityValue(nested as Record<string, unknown>, depth + 1);
        if (quantity !== null) return quantity;
      }
    }
  }
  return null;
}

function firstPrice(record: Record<string, unknown>, fields: string[]) {
  for (const field of fields) {
    const parsed = numericValue(record[field]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function secureImageUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeProductObject(value: unknown): SafkaProduct | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as SafkaProduct;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeProductData(summary: unknown, detail: unknown, field = ""): unknown {
  if (detail === null || detail === undefined || detail === "") return summary;
  if (Array.isArray(detail)) {
    if (!detail.length) return Array.isArray(summary) ? summary : detail;
    if (field === "properties" && Array.isArray(summary)) {
      const summaryById = new Map(summary.flatMap((value) => isRecord(value) && typeof value._id === "string" ? [[value._id, value] as const] : []));
      const detailIds = new Set<string>();
      const merged = detail.map((value) => {
        if (!isRecord(value) || typeof value._id !== "string") return value;
        detailIds.add(value._id);
        return mergeProductData(summaryById.get(value._id), value);
      });
      return [...merged, ...summary.filter((value) => !isRecord(value) || typeof value._id !== "string" || !detailIds.has(value._id))];
    }
    return detail;
  }
  if (isRecord(summary) && isRecord(detail)) {
    const merged: Record<string, unknown> = { ...summary };
    for (const [key, value] of Object.entries(detail)) {
      merged[key] = key in summary ? mergeProductData(summary[key], value, key) : value;
    }
    return merged;
  }
  return detail;
}

export function mergeSafkaProductDetails(summary: unknown, detail: unknown): unknown {
  return mergeProductData(summary, detail);
}

function categoryNameValue(record: Record<string, unknown>): string | null {
  function readName(value: unknown, depth = 0): string | null {
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 180);
    if (value && typeof value === "object" && !Array.isArray(value) && depth < 2) {
      const nested = value as Record<string, unknown>;
      for (const nestedField of ["name_ar", "name", "title_ar", "title", "ar", "label", "name_en", "en", "slug"]) {
        const nestedValue = nested[nestedField];
        if (typeof nestedValue === "string" && nestedValue.trim()) return nestedValue.trim().slice(0, 180);
        const resolved = readName(nestedValue, depth + 1);
        if (resolved) return resolved;
      }
    }
    return null;
  }

  for (const field of ["category_name", "categoryName", "category", "main_category", "mainCategory", "department", "section", "categories"]) {
    const value = record[field];
    const resolved = Array.isArray(value)
      ? value.map((entry) => readName(entry)).find((entry): entry is string => Boolean(entry))
      : readName(value);
    if (resolved) return resolved;
  }
  return null;
}

export function normalizeSafkaProduct(raw: unknown, syncedAt = new Date().toISOString()): LocalSupplierProductInput | null {
  const product = safeProductObject(raw);
  if (!product) return null;
  const externalId = typeof product._id === "string" ? product._id.trim() : "";
  const name = typeof product.name === "string" ? product.name.trim().slice(0, 500) : "";
  if (!externalId || !name) return null;

  const sourcePrice = numericValue(product.sale_price);
  const commission = numericValue(product.commission);
  const explicitCost = firstPrice(product as Record<string, unknown>, ["supplier_cost_egp", "supplier_cost", "cost_price"]);
  // Safka documents commission as an amount added to sale_price. Remove it to
  // recover the supplier amount when the API includes both values.
  const supplierCost = explicitCost ?? (sourcePrice === null ? null : commission !== null && commission <= sourcePrice ? sourcePrice - commission : sourcePrice);
  const rawProperties = Array.isArray(product.properties) ? product.properties : [];
  const variants = rawProperties.flatMap((rawProperty) => {
    if (!rawProperty || typeof rawProperty !== "object" || Array.isArray(rawProperty)) return [];
    const property = rawProperty as SafkaProperty;
    if (typeof property._id !== "string" || !property._id.trim()) return [];
    const stockQuantity = quantityValue(property as Record<string, unknown>);
    const available = property.is_available === false
      ? false
      : stockQuantity === null
        ? property.is_available === true
        : stockQuantity > 0;
    return [{
      _id: property._id.trim(),
      key: typeof property.key === "string" ? property.key.trim().slice(0, 180) : "خيار",
      sale_price: numericValue(property.sale_price),
      supplier_cost_egp: firstPrice(property as Record<string, unknown>, ["supplier_cost_egp", "supplier_cost", "cost_price"]) ?? supplierCost,
      stock_quantity: stockQuantity,
      is_available: available,
    }];
  });
  const images = [
    ...(Array.isArray(product.images) ? product.images : []),
    product.image,
  ].map(secureImageUrl).filter((value): value is string => Boolean(value));
  const description = typeof product.description === "string" ? product.description.trim().slice(0, 10_000) : "";
  const active = product.is_active !== false;
  const categoryName = categoryNameValue(product as Record<string, unknown>);
  const productStock = quantityValue(product as Record<string, unknown>) ?? (
    variants.length > 0 && variants.every((variant) => variant.stock_quantity !== null)
      ? variants.reduce((total, variant) => total + (variant.stock_quantity ?? 0), 0)
      : null
  );
  const hasAvailableVariant = variants.length > 0 && variants.some((variant) => variant.is_available);

  return {
    provider_id: "safka",
    external_product_id: externalId,
    external_sku: typeof product.barcode === "string" ? product.barcode.trim().slice(0, 180) || null : null,
    name: { ar: name },
    description: { ar: description },
    images: [...new Set(images)].slice(0, 20),
    category_name: categoryName,
    currency: "EGP",
    // Safka documents this field as sale_price, not supplier cost. Cost remains unset for review.
    source_price: sourcePrice,
    supplier_cost_egp: supplierCost,
    manual_stock_quantity: productStock,
    provider_available: active && hasAvailableVariant && (productStock === null || productStock > 0),
    variants,
    shipping_note: "سعر الشحن يعتمد على قائمة أسعار Safka والوجهة المحددة للطلب.",
    source_payload: {
      is_active: active,
      category_name: categoryName,
      provider_commission: commission,
      note: typeof product.note === "string" ? product.note.slice(0, 2000) : "",
      media_url: secureImageUrl(product.media_url),
    },
    last_synced_at: syncedAt,
  };
}

export function createSafkaClient(apiKey: string, request: typeof fetch = fetch) {
  const key = apiKey.trim();
  if (!key) throw new SafkaApiError("safka_credentials_missing", false);

  async function requestJson(path: string, init: RequestInit = {}) {
    let response: Response;
    try {
      response = await request(`${SAFKA_API_BASE}${path}`, {
        ...init,
        signal: AbortSignal.timeout(15_000),
        headers: {
          "api-safka-key": key,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
        cache: "no-store",
      });
    } catch {
      throw new SafkaApiError("safka_network_uncertain", true);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new SafkaApiError("safka_response_invalid", init.method === "POST", response.status);
    }
    if (!response.ok) {
      const definitelyRejected = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
      throw new SafkaApiError(response.status === 401 || response.status === 403 ? "safka_auth_failed" : "safka_api_rejected", !definitelyRejected, response.status);
    }
    return payload;
  }

  return {
    async listProducts(page = 1, size = 50, query?: string) {
      const params = new URLSearchParams({ page: String(page), size: String(size) });
      if (query?.trim()) params.set("query", query.trim().slice(0, 180));
      const payload = await requestJson(`/products?${params.toString()}`);
      if (!payload || typeof payload !== "object" || !Array.isArray((payload as { data?: unknown }).data)) {
        throw new SafkaApiError("safka_product_list_invalid", false);
      }
      const body = payload as { data: unknown[]; pages?: unknown; itemsCount?: unknown; totalItems?: unknown; currentPage?: unknown };
      return {
        products: body.data,
        pages: Math.min(100, Math.max(1, Math.trunc(Number(body.pages) || 1))),
        totalItems: Math.max(0, Math.trunc(Number(body.itemsCount ?? body.totalItems) || body.data.length)),
        currentPage: Math.max(1, Math.trunc(Number(body.currentPage) || page)),
      };
    },

    async getProduct(externalProductId: string) {
      const payload = await requestJson(`/product/${encodeURIComponent(externalProductId)}`);
      if (!payload || typeof payload !== "object") throw new SafkaApiError("safka_product_invalid", false);
      const body = payload as { product?: unknown; data?: unknown };
      const data = safeProductObject(body.data);
      const product = safeProductObject(body.product ?? data?.product ?? body.data);
      if (!product) throw new SafkaApiError("safka_product_invalid", false);
      return product;
    },

    async listShippingPrices(page = 1, size = 50) {
      const params = new URLSearchParams({ page: String(page), size: String(size) });
      const payload = await requestJson(`/price-list?${params.toString()}`);
      if (!payload || typeof payload !== "object" || !Array.isArray((payload as { data?: unknown }).data)) {
        throw new SafkaApiError("safka_shipping_prices_invalid", false);
      }
      const body = payload as { data: unknown[]; pages?: unknown };
      return { items: body.data, pages: Math.min(100, Math.max(1, Math.trunc(Number(body.pages) || 1))) };
    },

    async createOrder(input: {
      client_name: string;
      client_phone1: string;
      client_phone2?: string;
      client_address: string;
      shipping_governorate: string;
      commission: number;
      total: number;
      city: string;
      note?: string;
      items: Array<{ product: string; property: string; qty: number }>;
    }) {
      const payload = await requestJson("/orders", { method: "POST", body: JSON.stringify(input) });
      if (!payload || typeof payload !== "object") throw new SafkaApiError("safka_order_response_unconfirmed", true);
      const body = payload as { success?: unknown; data?: Record<string, unknown> };
      const externalId = typeof body.data?._id === "string" ? body.data._id : "";
      if (body.success !== true || !externalId) throw new SafkaApiError("safka_order_response_unconfirmed", true);
      return { externalId, serialNumber: typeof body.data?.serial_number === "string" ? body.data.serial_number : null, status: typeof body.data?.status === "string" ? body.data.status : "pending" };
    },
  };
}
