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

export type CjProductSearchItem = {
  id: string;
  name: string;
  sku: string;
  image: string | null;
  price: string | null;
  category: string | null;
  deliveryDays: string | null;
  salesCount: number | null;
  discountPercent: number | null;
  freeShipping: boolean | null;
};

export function normalizeCjProductSearch(data: unknown) {
  if (!data || typeof data !== "object") return { products: [] as CjProductSearchItem[], total: 0 };
  const root = data as Record<string, unknown>;
  const candidates: unknown[] = [];
  const containers: Record<string, unknown>[] = [root];
  const visitedContainers = new Set<Record<string, unknown>>();
  const seenCandidates = new Set<unknown>();
  for (let depth = 0; depth < 4; depth++) {
    const next: Record<string, unknown>[] = [];
    for (const container of containers) {
      if (visitedContainers.has(container)) continue;
      visitedContainers.add(container);
      for (const key of ["data", "result", "response", "content", "body", "page"] ) {
        const value = container[key];
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item === "object" && !Array.isArray(item)) next.push(item as Record<string, unknown>);
            if (!seenCandidates.has(item)) {
              seenCandidates.add(item);
              candidates.push(item);
            }
          }
        } else if (value && typeof value === "object") {
          next.push(value as Record<string, unknown>);
        }
      }
      for (const key of ["content", "productList", "list", "records"]) {
        const value = container[key];
        if (Array.isArray(value)) {
          for (const item of value) {
            if (!seenCandidates.has(item)) {
              seenCandidates.add(item);
              candidates.push(item);
            }
          }
        }
      }
    }
    containers.push(...next);
  }
  if (Array.isArray(data)) {
    for (const item of data) {
      if (!seenCandidates.has(item)) candidates.push(item);
    }
  }

  const rows = candidates.flatMap(candidate => {
    if (!candidate || typeof candidate !== "object") return [];
    if (Array.isArray(candidate)) return candidate;
    const group = candidate as Record<string, unknown>;
    if (Array.isArray(group.productList)) return group.productList;
    if (Array.isArray(group.list)) return group.list;
    if (Array.isArray(group.records)) return group.records;
    return [group];
  });

  const products = rows.slice(0, 100).flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const id = String(row.id ?? row.pid ?? row.productId ?? row.product_id ?? row.spuId ?? row.spu_id ?? "").slice(0, 200);
    const name = String(row.nameEn ?? row.productNameEn ?? row.productName ?? row.productTitle ?? row.title ?? row.name ?? row.productNameCn ?? row.nameCn ?? "").slice(0, 200);
    if (!id || !name) return [];
    const rawPrice = row.nowPrice ?? row.discountPrice ?? row.sellPrice ?? row.price ?? row.salePrice;
    const price = rawPrice == null ? null : String(rawPrice).slice(0, 40);
    return [{
      id,
      name,
      sku: String(row.sku ?? row.spu ?? row.productSku ?? "").slice(0, 200),
      image: String(row.bigImage ?? row.productImage ?? row.image ?? row.imageUrl ?? row.mainImage ?? "").slice(0, 1000) || null,
      price,
      category: String(row.threeCategoryName ?? row.categoryName ?? "").slice(0, 200) || null,
      deliveryDays: String(row.deliveryCycle ?? "").slice(0, 40) || null,
      salesCount: Number(row.salesCount ?? row.salesVolume ?? row.soldCount ?? row.saleCount) > 0 ? Number(row.salesCount ?? row.salesVolume ?? row.soldCount ?? row.saleCount) : null,
      discountPercent: Number(row.discountPercent ?? row.discount) >= 0 ? Number(row.discountPercent ?? row.discount) : null,
      freeShipping: typeof (row.freeShipping ?? row.isFreeShipping) === "boolean" ? Boolean(row.freeShipping ?? row.isFreeShipping) : null,
    }];
  });
  const uniqueProducts = products.filter((product, index, all) =>
    all.findIndex(candidate => candidate.id === product.id && candidate.sku === product.sku) === index
  );
  const nestedContainers: Record<string, unknown>[] = [root];
  for (let depth = 0; depth < 4; depth++) {
    const next: Record<string, unknown>[] = [];
    for (const container of nestedContainers) {
      for (const key of ["data", "result", "response", "content", "body", "page"]) {
        const value = container[key];
        if (value && typeof value === "object" && !Array.isArray(value)) next.push(value as Record<string, unknown>);
      }
    }
    nestedContainers.push(...next);
  }
  const totalRecords = nestedContainers.map(container => Number(container.totalRecords ?? container.total)).find(value => Number.isFinite(value) && value > 0) ?? 0;
  return { products: uniqueProducts.slice(0, 100), total: Number.isFinite(totalRecords) && totalRecords > 0 ? totalRecords : uniqueProducts.length };
}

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
