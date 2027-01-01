export class AliExpressIntegrationError extends Error {
  constructor(
    public code: string,
    message?: string,
    public requestId?: string,
    public traceId?: string,
    public details?: {
      httpStatus?: number;
      providerCode?: string;
      providerMessage?: string;
      contentType?: string;
    },
  ) {
    super(message || code);
    this.name = "AliExpressIntegrationError";
  }
}

export function safeAliExpressErrorCode(error: unknown) {
  const candidate = error instanceof AliExpressIntegrationError
    ? error.code
    : error instanceof Error ? error.message : "";
  return /^ALIEXPRESS_[A-Z0-9_.:-]{1,100}$/.test(candidate)
    ? candidate
    : "ALIEXPRESS_SEARCH_FAILED";
}
