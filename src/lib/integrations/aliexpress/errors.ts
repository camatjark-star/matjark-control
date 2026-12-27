export class AliExpressIntegrationError extends Error {
  constructor(public code: string, message?: string) {
    super(message || code);
    this.name = "AliExpressIntegrationError";
  }
}
