import "server-only";
import { cjRequest } from "./client";
import type { CjSupplierOrderPayload } from "./orders-core";

export type CjCreatedSupplierOrder = {
  orderId?: string;
  orderNumber?: string;
};

export async function createCjSupplierOrder(token: string, payload: CjSupplierOrderPayload) {
  return cjRequest<CjCreatedSupplierOrder>("/shopping/order/createOrderV2", {
    method: "POST",
    token,
    body: payload,
  });
}
