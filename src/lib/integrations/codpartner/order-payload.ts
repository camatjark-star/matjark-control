import { CodPartnerApiError } from "./client";
import type { CodPartnerAreas, CodPartnerLeadOrderRequest } from "./types";

type OrderItemSource = {
  quantity: number;
  unit_price: number | string;
  product?: { sku: string | null } | { sku: string | null }[] | null;
  variant?: { sku: string | null } | { sku: string | null }[] | null;
};

export type MatjarkOrderSource = {
  id: string;
  order_number: string;
  status: string;
  created_at: string;
  notes: string | null;
  customer: { customer_name: string | null; customer_email: string | null; customer_phone: string | null };
  address: {
    country: string | null;
    city: string | null;
    line1: string | null;
    line2: string | null;
    latitude: number | string | null;
    longitude: number | string | null;
  } | null;
  items: OrderItemSource[];
};

export function buildCodPartnerPayload(
  order: MatjarkOrderSource,
  configuration: {
    customer_country: string;
    currency: string;
    mapping?: { partner_country: string; partner_city: string; partner_zone: string | null } | null;
  },
  areas: CodPartnerAreas,
): CodPartnerLeadOrderRequest {
  const customerName = order.customer.customer_name?.trim();
  const phone = order.customer.customer_phone?.trim();
  const city = order.address?.city?.trim();
  if (!customerName || !phone) throw new CodPartnerApiError("CODPARTNER_CUSTOMER_INCOMPLETE");
  if (!city) throw new CodPartnerApiError("CODPARTNER_ADDRESS_INCOMPLETE");
  if (!order.address?.line1?.trim()) throw new CodPartnerApiError("CODPARTNER_ADDRESS_INCOMPLETE");
  if (!configuration.mapping && order.address.country !== configuration.customer_country) {
    throw new CodPartnerApiError("CODPARTNER_ADDRESS_MAPPING_MISSING");
  }

  const mappedCountry = configuration.mapping?.partner_country
    ?? (order.address.country === configuration.customer_country ? configuration.customer_country : "");
  const mappedCity = configuration.mapping?.partner_city ?? city;
  const country = areas[mappedCountry];
  if (!country) throw new CodPartnerApiError("CODPARTNER_COUNTRY_UNSUPPORTED");
  const supportedCity = country.cities[mappedCity];
  if (!supportedCity) throw new CodPartnerApiError("CODPARTNER_CITY_UNSUPPORTED");
  if (configuration.mapping?.partner_zone && !supportedCity.zones.includes(configuration.mapping.partner_zone)) {
    throw new CodPartnerApiError("CODPARTNER_ZONE_UNSUPPORTED");
  }

  if (!configuration.currency.trim()) throw new CodPartnerApiError("CODPARTNER_CURRENCY_MISSING");
  if (!Array.isArray(order.items) || order.items.length === 0) {
    throw new CodPartnerApiError("CODPARTNER_PRODUCTS_INCOMPLETE");
  }

  const items = order.items.map((item) => {
    const product = firstRelation(item.product);
    const variant = firstRelation(item.variant);
    const sku = variant?.sku?.trim() || product?.sku?.trim();
    const price = Number(item.unit_price);
    if (!sku || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10
        || !Number.isFinite(price) || price < 0) {
      throw new CodPartnerApiError("CODPARTNER_PRODUCTS_INCOMPLETE");
    }
    return { sku, quantity: item.quantity, price };
  });

  const address = [order.address.line1?.trim(), order.address.line2?.trim()].filter(Boolean).join(", ");
  const timestamp = Math.floor(new Date(order.created_at).getTime() / 1000);
  if (!Number.isFinite(timestamp)) throw new CodPartnerApiError("CODPARTNER_ORDER_DATE_INVALID");

  return {
    order_date: String(timestamp),
    order_reference: order.order_number,
    warehouse: "automatically",
    customer_name: customerName,
    customer_phone1: phone,
    customer_email: order.customer.customer_email?.trim() || null,
    customer_country: mappedCountry,
    customer_city: mappedCity,
    ...(configuration.mapping?.partner_zone ? { customer_zone: configuration.mapping.partner_zone } : {}),
    customer_address: address,
    items,
    currency: configuration.currency.trim().toUpperCase(),
    note: order.notes?.trim().slice(0, 255) || null,
    longitude: order.address.longitude === null ? null : String(order.address.longitude),
    latitude: order.address.latitude === null ? null : String(order.address.latitude),
  };
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}
