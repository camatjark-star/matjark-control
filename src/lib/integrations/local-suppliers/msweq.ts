import { createHmac, timingSafeEqual } from "node:crypto";
import type { LocalSupplierProductInput } from "./safka";

export const MSWEQ_API_BASE = "https://msweq.com/api/partner/v1";

export type MsweqCredentials = {
  apiKey: string;
  signingSecret: string;
  webhookUrl?: string;
};

export type MsweqVariant = {
  sku: string;
  color: string;
  size: string;
  cost_price: string;
  min_price: string;
  suggested_price: string;
  available: number;
  active: boolean;
};

export type MsweqProduct = {
  code: string;
  name: string;
  name_en?: string;
  description?: string;
  description_en?: string;
  category?: string;
  status?: string;
  updated_at?: string;
  images?: string[];
  variants: MsweqVariant[];
};

export type MsweqOrder = {
  number: string;
  external_id: string;
  status: string;
  status_label?: string;
  status_label_en?: string;
  status_reason?: string;
  tracking_number?: string;
  carrier?: string;
  tracking_url?: string;
  items_total?: string;
  shipping_fee?: string;
  discount?: string;
  cod_amount?: string;
  lines?: Array<{ sku: string; name: string; qty: number; unit_price: string }>;
};

export class MsweqApiError extends Error {
  constructor(readonly code: string, readonly uncertain: boolean, readonly httpStatus?: number, readonly retryAfterSeconds?: number) {
    super(code);
    this.name = "MsweqApiError";
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function numberValue(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function validateMsweqCredentials(apiKey: unknown, signingSecret: unknown) {
  if (typeof apiKey !== "string" || typeof signingSecret !== "string") return null;
  const key = apiKey.trim();
  const secret = signingSecret.trim();
  if (!/^mpt_[0-9a-f]{8}\.[A-Za-z0-9_-]+$/i.test(key)) return null;
  if (!/^pwh_.{8,}$/i.test(secret) || secret.length > 8192) return null;
  return { apiKey: key, signingSecret: secret };
}

export function verifyMsweqSignature(secret: string, rawBody: Uint8Array | string, header: string, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300) {
  const parts = Object.fromEntries(String(header || "").split(",").map((part) => part.trim().split("=", 2)));
  const timestamp = Number(parts.t);
  const givenHex = parts.v1 || "";
  if (!Number.isInteger(timestamp) || !/^[0-9a-f]{64}$/i.test(givenHex)) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : Buffer.from(rawBody);
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest();
  const given = Buffer.from(givenHex, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function normalizeMsweqProduct(raw: unknown): LocalSupplierProductInput | null {
  const product = record(raw);
  if (!product) return null;
  const code = text(product.code)?.trim();
  const name = text(product.name)?.trim();
  if (!code || !name) return null;
  const variantsRaw = Array.isArray(product.variants) ? product.variants : [];
  const variants = variantsRaw.flatMap((rawVariant) => {
    const variant = record(rawVariant);
    const sku = text(variant?.sku)?.trim();
    if (!variant || !sku) return [];
    const stock = numberValue(variant.available);
    const cost = numberValue(variant.cost_price);
    const sale = numberValue(variant.suggested_price);
    const nameLabel = [text(variant.color), text(variant.size)].filter(Boolean).join(" · ") || sku;
    return [{
      _id: sku,
      key: nameLabel,
      sale_price: sale,
      supplier_cost_egp: cost,
      stock_quantity: stock !== null ? Math.trunc(stock) : null,
      is_available: variant.active !== false && stock !== null && stock > 0,
    }];
  });
  const stock = variants.length
    ? variants.reduce((sum, variant) => sum + (variant.stock_quantity ?? 0), 0)
    : numberValue(product.available);
  const costValues = variants.map((variant) => variant.supplier_cost_egp).filter((value): value is number => value !== null);
  const saleValues = variants.map((variant) => variant.sale_price).filter((value): value is number => value !== null);
  const cost = costValues.length ? Math.min(...costValues) : null;
  const sourcePrice = saleValues.length ? Math.min(...saleValues) : null;
  const images = Array.isArray(product.images)
    ? [...new Set(product.images.flatMap((value) => {
      const url = text(value);
      return url && /^https:\/\//.test(url) ? [url] : [];
    }))].slice(0, 8)
    : [];
  return {
    provider_id: "msweq",
    external_product_id: code,
    external_sku: code,
    name: { ar: name.slice(0, 500) },
    description: { ar: text(product.description)?.slice(0, 10_000) || "" },
    images,
    category_name: text(product.category)?.slice(0, 180) || null,
    currency: "EGP",
    source_price: sourcePrice,
    supplier_cost_egp: cost,
    manual_stock_quantity: stock !== null ? Math.trunc(stock) : null,
    provider_available: variants.some((variant) => variant.is_available),
    variants: variants.map((variant) => ({
      _id: variant._id,
      key: variant.key,
      sale_price: variant.sale_price,
      supplier_cost_egp: variant.supplier_cost_egp,
      stock_quantity: variant.stock_quantity,
      is_available: variant.is_available,
    })),
    shipping_note: "الشحن يحسب من المحافظة المعتمدة في منصة مسوق.",
    source_payload: {
      msweq_code: code,
      msweq_updated_at: text(product.updated_at),
      status: text(product.status) || "active",
    },
    last_synced_at: new Date().toISOString(),
  };
}

export function createMsweqClient(credentials: MsweqCredentials, request: typeof fetch = fetch) {
  const apiKey = credentials.apiKey.trim();
  async function requestJson(path: string, init: RequestInit = {}) {
    let response: Response;
    try {
      response = await request(`${MSWEQ_API_BASE}${path}`, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch {
      throw new MsweqApiError("msweq_network_uncertain", true);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new MsweqApiError("msweq_response_invalid", init.method === "POST", response.status);
    }
    if (!response.ok) {
      const body = record(payload);
      const code = text(body?.error) || `HTTP_${response.status}`;
      const retryAfter = Number(response.headers.get("Retry-After")) || undefined;
      if (response.status === 429 || response.status >= 500) {
        throw new MsweqApiError(code, true, response.status, retryAfter);
      }
      throw new MsweqApiError(code, response.status === 408, response.status, retryAfter);
    }
    return payload;
  }

  return {
    async getMe() {
      return record(await requestJson("/me"));
    },
    async listProducts(limit = 100, cursor?: string) {
      const params = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))) });
      if (cursor) params.set("cursor", cursor);
      const payload = record(await requestJson(`/products?${params.toString()}`));
      if (!payload || !Array.isArray(payload.products)) throw new MsweqApiError("msweq_products_invalid", false);
      return {
        products: payload.products,
        nextCursor: typeof payload.next_cursor === "string" ? payload.next_cursor : null,
      };
    },
    async getStock() {
      const payload = record(await requestJson("/stock"));
      if (!payload || !Array.isArray(payload.items)) throw new MsweqApiError("msweq_stock_invalid", false);
      return payload.items as Array<{ sku: string; available: number; updated_at?: string }>;
    },
    async getShippingZones() {
      const payload = record(await requestJson("/shipping-zones"));
      if (!payload || !Array.isArray(payload.zones)) throw new MsweqApiError("msweq_shipping_zones_invalid", false);
      return payload.zones as Array<{ code: string; name: string; name_en?: string; fee: string }>;
    },
    async createOrder(input: {
      external_id: string;
      customer_name: string;
      customer_phone: string;
      governorate: string;
      city: string;
      address: string;
      lines: Array<{ sku: string; qty: number; unit_price: string }>;
      shipping_fee?: string;
      discount?: string;
      paid_online?: boolean;
      total?: string;
      notes?: string;
    }) {
      const payload = record(await requestJson("/orders", { method: "POST", body: JSON.stringify(input) }));
      if (!payload) throw new MsweqApiError("msweq_order_response_invalid", true);
      if (payload.test === true) throw new MsweqApiError("msweq_test_order_not_live", false);
      const order = record(payload.order);
      if (!order?.number) throw new MsweqApiError("msweq_order_response_invalid", true);
      return order as unknown as MsweqOrder;
    },
    async getOrders(updatedSince?: string) {
      const params = new URLSearchParams({ limit: "100" });
      if (updatedSince) params.set("updated_since", updatedSince);
      const payload = record(await requestJson(`/orders?${params.toString()}`));
      if (!payload || !Array.isArray(payload.orders)) throw new MsweqApiError("msweq_orders_invalid", false);
      return payload.orders as MsweqOrder[];
    },
  };
}
