export type CjEnvelope<T> = {
  code?: number;
  success?: boolean;
  result?: boolean;
  data?: T;
  requestId?: string;
};

export class CjApiError extends Error {
  constructor(
    readonly code: number | null,
    readonly kind: "credentials" | "permission" | "rate_limit" | "unavailable" | "network" | "provider",
    readonly httpStatus: number | null = null,
    readonly requestId: string | null = null,
  ) {
    super(`CJ_API_${kind.toUpperCase()}`);
    this.name = "CjApiError";
  }
}

function classifyCjError(httpStatus: number, code: number | null): CjApiError["kind"] {
  if (httpStatus === 401 || code === 1600001 || code === 1600002 || code === 1601000) return "credentials";
  if (httpStatus === 403 || code === 1600014) return "permission";
  if (httpStatus === 429 || code === 1600200) return "rate_limit";
  if (httpStatus >= 500 || code === 1600100) return "unavailable";
  return "provider";
}

export async function cjRequest<T>(
  path: string,
  options: { method?: "GET" | "POST"; token?: string; query?: Record<string, string | number | undefined>; body?: unknown; fetcher?: typeof fetch } = {},
): Promise<T> {
  const baseUrl = "https://developers.cjdropshipping.com/api2.0/v1";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..")) throw new Error("CJ_API_PATH_INVALID");
  const url = new URL(`${baseUrl}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && String(value) !== "") url.searchParams.set(key, String(value));
  }
  const fetcher = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await fetcher(url, {
      method: options.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(options.token ? { "CJ-Access-Token": options.token } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CjApiError(null, "network");
  }

  let payload: CjEnvelope<T>;
  try {
    payload = await response.json() as CjEnvelope<T>;
  } catch {
    throw new CjApiError(null, "provider", response.status);
  }
  const code = Number.isFinite(payload.code) ? Number(payload.code) : null;
  const requestId = typeof payload.requestId === "string" && /^[a-z0-9-]{1,48}$/i.test(payload.requestId) ? payload.requestId : null;
  if (!response.ok || (code !== null && code !== 200) || payload.success === false || payload.result === false) {
    throw new CjApiError(code, classifyCjError(response.status, code), response.status, requestId);
  }
  return payload.data as T;
}
