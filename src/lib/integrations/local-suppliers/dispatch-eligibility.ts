type LocalSupplierDispatchEligibilityInput = {
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  customerCodSupported: boolean;
};

export type LocalSupplierDispatchBlockReason =
  | "order_cancelled"
  | "payment_reversed"
  | "payment_not_confirmed"
  | "cash_not_supported";

export function getLocalSupplierDispatchBlockReason(
  input: LocalSupplierDispatchEligibilityInput,
): LocalSupplierDispatchBlockReason | null {
  if (input.orderStatus === "cancelled" || input.orderStatus === "refunded") {
    return "order_cancelled";
  }
  if (input.paymentStatus === "failed" || input.paymentStatus === "refunded") {
    return "payment_reversed";
  }

  const isCashOnDelivery = ["cash", "cod", "cash_on_delivery"].includes(input.paymentMethod);
  if (isCashOnDelivery) return input.customerCodSupported ? null : "cash_not_supported";
  return input.paymentStatus === "paid" ? null : "payment_not_confirmed";
}
