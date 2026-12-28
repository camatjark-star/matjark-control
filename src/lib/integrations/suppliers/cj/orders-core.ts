export type CjSupplierOrderProduct = {
  vid: string;
  quantity: number;
  storeLineItemId: string;
  variantOptions?: string;
};

export type CjSupplierOrderInput = {
  orderNumber: string;
  shippingCountry: string;
  shippingCountryCode: string;
  shippingCity: string;
  shippingCustomerName: string;
  shippingAddress: string;
  shippingAddress2?: string;
  shippingPhone?: string;
  email?: string;
  logisticName: string;
  fromCountryCode: string;
  products: CjSupplierOrderProduct[];
};

export type CjSupplierOrderPayload = CjSupplierOrderInput & {
  payType: 3;
  orderFlow: 1;
};

function requiredText(value: string, maxLength: number, field: string) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength || /[\r\n\t]/.test(normalized)) {
    throw new Error(`CJ_ORDER_${field}_INVALID`);
  }
  return normalized;
}

export function buildCjSupplierOrderPayload(input: CjSupplierOrderInput): CjSupplierOrderPayload {
  const orderNumber = requiredText(input.orderNumber, 100, "NUMBER");
  const shippingCountryCode = requiredText(input.shippingCountryCode, 2, "COUNTRY");
  const fromCountryCode = requiredText(input.fromCountryCode, 2, "ORIGIN");
  if (!/^[A-Z]{2}$/.test(shippingCountryCode) || !/^[A-Z]{2}$/.test(fromCountryCode)) {
    throw new Error("CJ_ORDER_COUNTRY_INVALID");
  }
  if (!Array.isArray(input.products) || input.products.length < 1 || input.products.length > 20) {
    throw new Error("CJ_ORDER_PRODUCTS_INVALID");
  }

  const products = input.products.map((product) => {
    const vid = requiredText(product.vid, 50, "VARIANT");
    const storeLineItemId = requiredText(product.storeLineItemId, 125, "LINE_ITEM");
    if (!/^[a-z0-9_-]+$/i.test(vid) || !Number.isInteger(product.quantity) || product.quantity < 1 || product.quantity > 50) {
      throw new Error("CJ_ORDER_PRODUCT_INVALID");
    }
    return {
      vid,
      quantity: product.quantity,
      storeLineItemId,
      ...(product.variantOptions ? { variantOptions: product.variantOptions.trim().slice(0, 100) } : {}),
    };
  });

  return {
    orderNumber,
    shippingCountry: requiredText(input.shippingCountry, 50, "COUNTRY_NAME"),
    shippingCountryCode,
    shippingCity: requiredText(input.shippingCity, 50, "CITY"),
    shippingCustomerName: requiredText(input.shippingCustomerName, 50, "CUSTOMER"),
    shippingAddress: requiredText(input.shippingAddress, 500, "ADDRESS"),
    ...(input.shippingAddress2?.trim() ? { shippingAddress2: input.shippingAddress2.trim().slice(0, 500) } : {}),
    ...(input.shippingPhone?.trim() ? { shippingPhone: input.shippingPhone.trim().slice(0, 20) } : {}),
    ...(input.email?.trim() ? { email: input.email.trim().slice(0, 50) } : {}),
    logisticName: requiredText(input.logisticName, 50, "LOGISTICS"),
    fromCountryCode,
    products,
    payType: 3,
    orderFlow: 1,
  };
}
