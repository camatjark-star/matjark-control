import type {
  CodPartnerAreas,
  CodPartnerCreatedResponse,
  CodPartnerLeadOrderRequest,
  CodPartnerTokenResponse,
} from "./types";

export const CODPARTNER_BASE_URL = "https://integrations.codpartner.com";

export class CodPartnerApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null = null,
  ) {
    super(code);
    this.name = "CodPartnerApiError";
  }
}

export async function requestPasswordGrant(
  credentials: {
    clientId: string;
    clientSecret: string;
    username: string;
    password: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<CodPartnerTokenResponse> {
  const response = await fetcher(`${CODPARTNER_BASE_URL}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      grant_type: "password",
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      username: credentials.username,
      password: credentials.password,
      scope: "read write",
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const body = await readJson(response);
  if (!response.ok) throw new CodPartnerApiError("CODPARTNER_AUTH_FAILED", response.status);
  if (!isTokenResponse(body)) throw new CodPartnerApiError("CODPARTNER_AUTH_RESPONSE_INVALID", response.status);
  return body;
}

export class CodPartnerClient {
  constructor(
    private readonly accessToken: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  getSupportedAreas() {
    return this.request<CodPartnerAreas>("/api/shipping/supported_areas", { method: "GET" });
  }

  createLead(payload: CodPartnerLeadOrderRequest) {
    return this.request<CodPartnerCreatedResponse>("/api/leads", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  updateLead(reference: string, payload: CodPartnerLeadOrderRequest) {
    return this.request<CodPartnerCreatedResponse>(`/api/leads/${encodeURIComponent(reference)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  deleteLead(reference: string) {
    return this.request<{ success?: boolean; message?: string }>(
      `/api/leads/${encodeURIComponent(reference)}`,
      { method: "DELETE" },
    );
  }

  createOrder(payload: CodPartnerLeadOrderRequest) {
    return this.request<CodPartnerCreatedResponse>("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  registerWebhook(webhookUrl: string, webhookToken: string) {
    return this.request<{ message?: string }>("/api/webhooks", {
      method: "POST",
      body: JSON.stringify({ webhook_url: webhookUrl, webhook_token: webhookToken }),
    });
  }

  deleteWebhook(id: number) {
    return this.request<{ message?: string }>(`/api/webhooks/${id}`, { method: "DELETE" });
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.fetcher(`${CODPARTNER_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const body = await readJson(response);
    if (!response.ok) throw new CodPartnerApiError(`CODPARTNER_HTTP_${response.status}`, response.status);
    if (body && typeof body === "object" && "success" in body && body.success === false) {
      throw new CodPartnerApiError("CODPARTNER_API_REJECTED", response.status);
    }
    return body as T;
  }
}

export async function withUnauthorizedRetry<T>(
  operation: (client: CodPartnerClient) => Promise<T>,
  getInitialClient: () => Promise<CodPartnerClient>,
  getFreshClient: () => Promise<CodPartnerClient>,
) {
  try {
    return await operation(await getInitialClient());
  } catch (error) {
    if (!(error instanceof CodPartnerApiError) || error.status !== 401) throw error;
    return operation(await getFreshClient());
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CodPartnerApiError("CODPARTNER_RESPONSE_INVALID", response.status);
  }
}

function isTokenResponse(value: unknown): value is CodPartnerTokenResponse {
  if (!value || typeof value !== "object") return false;
  const token = value as Record<string, unknown>;
  return token.token_type === "Bearer"
    && typeof token.access_token === "string"
    && token.access_token.length > 0
    && typeof token.expires_in === "number"
    && Number.isFinite(token.expires_in)
    && token.expires_in > 0;
}
