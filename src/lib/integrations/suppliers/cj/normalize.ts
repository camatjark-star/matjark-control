export type CjProductImportDetail = {
  id: string;
  name: string;
  description: string;
  sku: string;
  price: string | null;
  weightGrams: number | null;
  category: string | null;
  images: string[];
  properties: string[];
  variants: Array<{
    id: string; name: string; sku: string; price: string | null; stock: number | null; countryCodes: string[];
    warehouses: Array<{ id: string | null; name: string; countryCode: string; quantity: number }>;
  }>;
};

type CjProductDetailInput = {
  pid?: unknown;
  productNameEn?: unknown;
  productName?: unknown;
  description?: unknown;
  productSku?: unknown;
  sellPrice?: unknown;
  productWeight?: unknown;
  categoryName?: unknown;
  bigImage?: unknown;
  productImageSet?: unknown;
  productProEnSet?: unknown;
  variants?: unknown;
};

function isAllowedCjImage(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "cjdropshipping.com" || url.hostname.endsWith(".cjdropshipping.com")) && !url.username && !url.password;
  } catch { return false; }
}

export function normalizeCjProductDetail(data: CjProductDetailInput, fallbackId: string): CjProductImportDetail {
  const rawVariants = Array.isArray(data.variants) ? data.variants : [];
  const variants = rawVariants.slice(0, 100).flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const id = String(row.vid ?? "").slice(0, 200);
    const name = String(row.variantNameEn ?? row.variantName ?? "").slice(0, 200);
    if (!id || !name) return [];
    const inventory = Array.isArray(row.inventories) ? row.inventories : [];
    const codes = inventory.map(value => value && typeof value === "object" ? String((value as Record<string, unknown>).countryCode ?? "").toUpperCase() : "").filter(code => /^[A-Z]{2}$/.test(code));
    const warehouses = inventory.flatMap(value => {
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      const countryCode = String(item.countryCode ?? "").toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode)) return [];
      return [{ id: item.areaId == null ? null : String(item.areaId).slice(0, 40), name: String(item.areaEn ?? item.areaId ?? countryCode).slice(0, 100), countryCode, quantity: Math.max(0, Number(item.totalInventory ?? item.cjInventory ?? 0) || 0) }];
    });
    const stock = inventory.length ? inventory.reduce((sum, value) => {
      if (!value || typeof value !== "object") return sum;
      const item = value as Record<string, unknown>;
      return sum + (Number(item.totalInventory ?? item.cjInventory ?? 0) || 0);
    }, 0) : null;
    return [{ id, name, sku: String(row.variantSku ?? "").slice(0, 200), price: row.variantSellPrice == null ? null : String(row.variantSellPrice).slice(0, 40), stock, countryCodes: [...new Set(codes)].slice(0, 20), warehouses: warehouses.slice(0, 20) }];
  });
  const imageRows = Array.isArray(data.productImageSet) ? data.productImageSet : [];
  const propertyRows = Array.isArray(data.productProEnSet) ? data.productProEnSet : [];
  const weight = Number(data.productWeight);
  return {
    id: String(data.pid ?? fallbackId).slice(0, 200),
    name: String(data.productNameEn ?? data.productName ?? "").slice(0, 200),
    description: String(data.description ?? "").slice(0, 4000),
    sku: String(data.productSku ?? "").slice(0, 200),
    price: data.sellPrice == null ? null : String(data.sellPrice).slice(0, 40),
    weightGrams: Number.isFinite(weight) ? Math.max(0, weight) : null,
    category: String(data.categoryName ?? "").slice(0, 200) || null,
    images: [...new Set([data.bigImage, ...imageRows].map(value => String(value ?? "")).filter(isAllowedCjImage))].slice(0, 12),
    properties: propertyRows.map(value => String(value).slice(0, 100)).slice(0, 20),
    variants,
  };
}
