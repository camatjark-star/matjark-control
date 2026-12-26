export type SupplierCode = "cj" | "aliexpress" | "alibaba" | "dsers" | "1688" | "temu";

export type SupplierCapability =
  | "search_products"
  | "read_product"
  | "read_variants"
  | "read_inventory"
  | "read_shipping_quote"
  | "create_supplier_order"
  | "read_tracking";

/** Provider contracts describe capabilities that have a real implementation. */
export type SupplierAdapter = {
  code: SupplierCode;
  capabilities: ReadonlySet<SupplierCapability>;
};

