import "server-only";
import { aliexpressRequest } from "./client";
import { requiredString } from "./schemas";

export function createAliExpressOrder(accessToken: string, payload: Record<string, string | number | boolean>) {
  const methodName = process.env.ALIEXPRESS_CREATE_ORDER_METHOD?.trim();
  if (!methodName) throw new Error("ALIEXPRESS_CREATE_ORDER_METHOD_MISSING");
  if (!Object.keys(payload).length) throw new Error("ALIEXPRESS_ORDER_PAYLOAD_EMPTY");
  return aliexpressRequest(methodName, accessToken, payload);
}

export function getAliExpressOrder(accessToken: string, orderId: string) {
  requiredString(orderId, "orderId");
  const methodName = process.env.ALIEXPRESS_ORDER_DETAIL_METHOD?.trim();
  if (!methodName) throw new Error("ALIEXPRESS_ORDER_DETAIL_METHOD_MISSING");
  return aliexpressRequest(methodName, accessToken, { order_id: orderId });
}
