export type LocalSupplierPublicationVisibility = {
  source: {
    id: string;
    provider_id: string;
    source_status: string;
    provider_available: boolean;
    platform_product_id: string | null;
  };
  product: {
    id: string;
    vendor_id: string | null;
    catalog_scope: string | null;
    local_store_id: string | null;
    category_id: string | null;
    admin_deleted_at: string | null;
    is_available: boolean;
  } | null;
  store: {
    id: string;
    store_slug: string;
    status: string;
    category_id: string | null;
  } | null;
  mapping: {
    source_product_id: string;
    product_id: string;
    source_status: string;
  } | null;
  providerIntegrationStatus: string;
  activeCategoryIds: ReadonlySet<string>;
};

export function isLocalSupplierProductCustomerVisible(input: LocalSupplierPublicationVisibility) {
  const { source, product, store, mapping, activeCategoryIds } = input;

  return source.source_status === "published"
    && input.providerIntegrationStatus === "connected"
    && source.provider_available
    && source.platform_product_id === product?.id
    && product.vendor_id === null
    && product.catalog_scope === "local"
    && product.admin_deleted_at === null
    && product.is_available
    && product.local_store_id === store?.id
    && store?.store_slug !== "local-products"
    && store?.status === "active"
    && product.category_id !== null
    && store?.category_id === product.category_id
    && activeCategoryIds.has(product.category_id)
    && mapping?.source_product_id === source.id
    && mapping.product_id === product.id
    && mapping.source_status === "active";
}
