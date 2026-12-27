export class AliExpressIntegrationError extends Error {
  constructor(public code: string, message?: string, public requestId?: string, public traceId?: string) {
    super(message || code);
    this.name = "AliExpressIntegrationError";
  }
}
