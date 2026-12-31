export function isLocalSupplierVariantAvailable(
  variantAvailable: boolean,
  variantStock: number | null,
  productStock: number | null,
) {
  return variantAvailable && (variantStock ?? productStock ?? 0) > 0;
}

export function resolveLocalSupplierVariantCost(
  variantCost: number | null,
  variantAvailable: boolean,
  productCost: number | null,
) {
  if (variantCost === null || (variantCost <= 0 && !variantAvailable)) return productCost;
  return variantCost;
}
