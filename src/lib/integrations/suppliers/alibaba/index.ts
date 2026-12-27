import "server-only";

export const alibabaAdapter = {
  status: "pending_approval" as const,
  testConnection(): never { throw new Error("ALIBABA_APPROVAL_REQUIRED"); },
};
