import "server-only";
import { aliexpressRequest } from "./client";
import { requiredString } from "./schemas";

export function getAliExpressTracking(accessToken: string, orderId: string) {
  requiredString(orderId, "orderId");
  const methodName = process.env.ALIEXPRESS_TRACKING_METHOD?.trim();
  if (!methodName) throw new Error("ALIEXPRESS_TRACKING_METHOD_MISSING");
  return aliexpressRequest(methodName, accessToken, { order_id: orderId });
}
