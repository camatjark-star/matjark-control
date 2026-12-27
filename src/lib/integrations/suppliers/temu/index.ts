import "server-only";

export const temuAdapter = {
  status: "pending_approval" as const,
  testConnection(): never { throw new Error("TEMU_APPROVAL_REQUIRED"); },
};
