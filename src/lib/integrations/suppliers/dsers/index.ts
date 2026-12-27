import "server-only";

export const dsersAdapter = {
  status: "pending_approval" as const,
  testConnection(): never { throw new Error("DSERS_DEVELOPER_APPROVAL_REQUIRED"); },
};
