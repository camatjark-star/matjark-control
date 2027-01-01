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
