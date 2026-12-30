import { mergeSafkaProductDetails, normalizeSafkaProduct, type LocalSupplierProductInput } from "@/lib/integrations/local-suppliers/safka";

type NormalizedSafkaProduct = NonNullable<ReturnType<typeof normalizeSafkaProduct>>;

type ExistingSupplierProduct = {
  category_id?: unknown;
  supplier_cost_egp?: unknown;
  manual_stock_quantity?: unknown;
  variants?: unknown;
  source_payload?: unknown;
};

type LocalCategoryOption = { id: string; name: unknown; slug?: string | null };

function reviewedNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function categoryLabels(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  return ["ar", "en", "name_ar", "name_en", "name", "title", "label", "slug"]
    .flatMap((field) => categoryLabels(record[field]));
}

function normalizeCategoryLabel(value: string) {
  return value.normalize("NFKC")
    .toLocaleLowerCase("ar")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function matchLocalCategoryId(sourceCategory: unknown, categories: readonly LocalCategoryOption[]): string | null {
  const sourceLabels = categoryLabels(sourceCategory)
    .flatMap((label) => label.split(/[>/|،,]/))
    .map(normalizeCategoryLabel)
    .filter(Boolean);
  if (!sourceLabels.length) return null;

  const matchedIds = new Set(categories.flatMap((category) => {
    const labels = [...categoryLabels(category.name), ...(category.slug ? [category.slug] : [])]
      .map(normalizeCategoryLabel)
      .filter(Boolean);
    return labels.some((label) => sourceLabels.includes(label)) ? [category.id] : [];
  }));
  return matchedIds.size === 1 ? [...matchedIds][0] : null;
}

export function resolveLocalCategoryId(
  manualCategoryId: string | null,
  existingCategoryId: unknown,
  sourceCategory: unknown,
  categories: readonly LocalCategoryOption[],
): string | null {
  if (manualCategoryId) return manualCategoryId;
  if (typeof existingCategoryId === "string" && existingCategoryId) return existingCategoryId;
  return matchLocalCategoryId(sourceCategory, categories);
}

export function mergeReviewedVariantCosts(incoming: NormalizedSafkaProduct, existing: ExistingSupplierProduct | null | undefined): NormalizedSafkaProduct {
  const prior = new Map<string, Record<string, unknown>>();
  if (Array.isArray(existing?.variants)) {
    for (const value of existing.variants) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const row = value as Record<string, unknown>;
      if (typeof row._id === "string") prior.set(row._id, row);
    }
  }
  const existingPayload = existing?.source_payload && typeof existing.source_payload === "object" && !Array.isArray(existing.source_payload)
    ? existing.source_payload as Record<string, unknown>
    : {};
  const pricingReference = existingPayload.pricing_reference;
  return {
    ...incoming,
    supplier_cost_egp: reviewedNumber(existing?.supplier_cost_egp) ?? reviewedNumber(incoming.supplier_cost_egp),
    manual_stock_quantity: reviewedNumber(incoming.manual_stock_quantity) ?? reviewedNumber(existing?.manual_stock_quantity),
    source_payload: pricingReference && typeof pricingReference === "object" && !Array.isArray(pricingReference)
      ? { ...incoming.source_payload, pricing_reference: pricingReference }
      : incoming.source_payload,
    variants: incoming.variants.map((variant) => {
      const previous = prior.get(variant._id);
      const previousCost = reviewedNumber(previous?.supplier_cost_egp);
      const previousStock = reviewedNumber(previous?.stock_quantity);
      return {
        ...variant,
        supplier_cost_egp: variant.supplier_cost_egp ?? previousCost,
        stock_quantity: variant.stock_quantity ?? previousStock,
      };
    }),
  };
}

export function providerProductUpsertRow(product: NormalizedSafkaProduct) {
  const { supplier_cost_egp, manual_stock_quantity, ...row } = product;
  return {
    ...row,
    ...(supplier_cost_egp !== null ? { supplier_cost_egp } : {}),
    ...(manual_stock_quantity !== null ? { manual_stock_quantity } : {}),
  };
}

export async function hydrateSafkaProducts(
  rawProducts: unknown[],
  getProduct: (externalProductId: string) => Promise<unknown>,
  concurrency = 6,
): Promise<Array<{ product: LocalSupplierProductInput; detailUnavailable: boolean }>> {
  const results = new Array<{ product: LocalSupplierProductInput; detailUnavailable: boolean } | null>(rawProducts.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), rawProducts.length) }, async () => {
    while (nextIndex < rawProducts.length) {
      const index = nextIndex++;
      const raw = rawProducts[index];
      const summary = normalizeSafkaProduct(raw);
      if (!summary) continue;
      const needsDetails = summary.manual_stock_quantity === null
        || summary.supplier_cost_egp === null
        || summary.category_name === null
        || summary.images.length === 0
        || summary.variants.some((variant) => variant.stock_quantity === null || variant.supplier_cost_egp === null);
      if (!needsDetails) {
        results[index] = { product: summary, detailUnavailable: false };
        continue;
      }
      try {
        const detail = await getProduct(summary.external_product_id);
        const product = normalizeSafkaProduct(mergeSafkaProductDetails(raw, detail));
        results[index] = { product: product ?? summary, detailUnavailable: product === null };
      } catch {
        results[index] = { product: summary, detailUnavailable: true };
      }
    }
  });
  await Promise.all(workers);
  return results.filter((result): result is { product: LocalSupplierProductInput; detailUnavailable: boolean } => result !== null);
}
