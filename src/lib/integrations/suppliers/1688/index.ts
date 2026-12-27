import "server-only";

export const supplier1688Adapter = {
  status: "pending_approval" as const,
  testConnection(): never { throw new Error("SUPPLIER_1688_APPROVAL_REQUIRED"); },
};
