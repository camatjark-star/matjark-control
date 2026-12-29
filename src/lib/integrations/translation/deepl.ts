type TranslationConfig = { key: string; endpoint: string };

async function readConfig() {
  const { readProductTranslationConfig } = await import("./vault");
  return readProductTranslationConfig();
}

export class ProductTranslationError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "ProductTranslationError";
    this.code = code;
  }
}

export type TranslationInput = {
  title: string;
  description: string;
  variants: Array<{ id: string; name: string }>;
  specifications: Array<{ name: string; value: string }>;
};

export type TranslationOutput = {
  title: string;
  description: string;
  variants: Array<{ id: string; name: string }>;
  specifications: Array<{ source_name: string; source_value: string; name_ar: string; value_ar: string }>;
  detectedLanguages: string[];
};

export function isProductTranslationConfigured() {
  return import("./vault").then(({ hasProductTranslationConfig }) => hasProductTranslationConfig());
}

export function splitTranslationText(value: string, maxLength = 6000) {
  if (value.length <= maxLength) return value ? [value] : [];
  const result: string[] = [];
  let remaining = value;
  while (remaining.length > maxLength) {
    let boundary = remaining.lastIndexOf("\n\n", maxLength);
    if (boundary < Math.floor(maxLength * 0.55)) boundary = remaining.lastIndexOf("\n", maxLength);
    if (boundary < Math.floor(maxLength * 0.55)) boundary = remaining.lastIndexOf(" ", maxLength);
    if (boundary < Math.floor(maxLength * 0.55)) boundary = maxLength;
    else if (remaining[boundary] === "\n") boundary += 1;
    result.push(remaining.slice(0, boundary));
    remaining = remaining.slice(boundary);
  }
  if (remaining) result.push(remaining);
  return result;
}

function translationEndpoint(configured: string) {
  const endpoint = configured || "https://api.deepl.com/v2/translate";
  let parsed: URL;
  try { parsed = new URL(endpoint); }
  catch { throw new ProductTranslationError("TRANSLATION_ENDPOINT_INVALID"); }
  if (parsed.protocol !== "https:" || !["api.deepl.com", "api-free.deepl.com"].includes(parsed.hostname)
    || parsed.pathname !== "/v2/translate" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ProductTranslationError("TRANSLATION_ENDPOINT_INVALID");
  }
  return parsed.toString();
}

async function translateBatch(texts: string[], key: string, url: string, fetchImpl: typeof fetch = fetch): Promise<{ texts: string[]; languages: string[] }> {
  if (!texts.length) return { texts: [], languages: [] };
  if (!key) throw new ProductTranslationError("TRANSLATION_PROVIDER_NOT_CONFIGURED");
  let lastError = "TRANSLATION_REQUEST_FAILED";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          authorization: `DeepL-Auth-Key ${key}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ text: texts, target_lang: "AR", tag_handling: "html" }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 250));
        continue;
      }
      if (!response.ok) throw new ProductTranslationError(response.status === 429 ? "TRANSLATION_RATE_LIMITED" : `TRANSLATION_PROVIDER_${response.status}`);
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !Array.isArray((payload as { translations?: unknown }).translations)) {
        throw new ProductTranslationError("TRANSLATION_RESPONSE_INVALID");
      }
      const rows = (payload as { translations: unknown[] }).translations;
      if (rows.length !== texts.length) throw new ProductTranslationError("TRANSLATION_RESPONSE_COUNT_MISMATCH");
      const output: string[] = [];
      const languages: string[] = [];
      for (const row of rows) {
        if (!row || typeof row !== "object" || typeof (row as { text?: unknown }).text !== "string") {
          throw new ProductTranslationError("TRANSLATION_RESPONSE_INVALID");
        }
        output.push((row as { text: string }).text);
        const language = (row as { detected_source_language?: unknown }).detected_source_language;
        if (typeof language === "string" && language) languages.push(language.toUpperCase());
      }
      return { texts: output, languages: [...new Set(languages)] };
    } catch (error) {
      if (error instanceof ProductTranslationError) throw error;
      lastError = error instanceof Error && error.name === "TimeoutError" ? "TRANSLATION_TIMEOUT" : "TRANSLATION_REQUEST_FAILED";
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 250));
        continue;
      }
    }
  }
  throw new ProductTranslationError(lastError);
}

export async function translateProductContent(
  input: TranslationInput,
  fetchImpl: typeof fetch = fetch,
  configProvider: () => Promise<TranslationConfig> = readConfig,
): Promise<TranslationOutput> {
  let config: TranslationConfig;
  try { config = await configProvider(); }
  catch { throw new ProductTranslationError("TRANSLATION_SETTINGS_UNAVAILABLE"); }
  const key = config.key;
  if (!key) throw new ProductTranslationError("TRANSLATION_PROVIDER_NOT_CONFIGURED");
  const url = translationEndpoint(config.endpoint);
  const title = input.title.trim();
  const description = input.description.trim();
  const variants = input.variants.slice(0, 100).map(variant => ({ id: variant.id.slice(0, 200), name: variant.name.slice(0, 300) }));
  const specifications = input.specifications.slice(0, 100).map(specification => ({ name: specification.name.slice(0, 300), value: specification.value.slice(0, 2000) }));
  if (!title) throw new ProductTranslationError("TRANSLATION_TITLE_MISSING");
  const jobs: Array<{ kind: "title" | "description" | "variant" | "spec-name" | "spec-value"; index: number; part: number }> = [];
  const strings: string[] = [];
  const add = (value: string, kind: typeof jobs[number]["kind"], index: number) => {
    const parts = splitTranslationText(value);
    parts.forEach((part, partIndex) => {
      jobs.push({ kind, index, part: partIndex });
      strings.push(part);
    });
  };
  add(title, "title", 0);
  if (description) add(description, "description", 0);
  variants.forEach((variant, index) => add(variant.name, "variant", index));
  specifications.forEach((specification, index) => {
    add(specification.name, "spec-name", index);
    add(specification.value, "spec-value", index);
  });
  if (strings.reduce((total, value) => total + value.length, 0) > 100_000) throw new ProductTranslationError("TRANSLATION_PRODUCT_TOO_LARGE");

  const translated: string[] = [];
  const languages: string[] = [];
  for (let offset = 0; offset < strings.length; ) {
    let end = offset;
    let chars = 0;
    while (end < strings.length && end - offset < 40 && chars + strings[end].length <= 90_000) {
      chars += strings[end].length;
      end += 1;
    }
    if (end === offset) throw new ProductTranslationError("TRANSLATION_PRODUCT_TOO_LARGE");
    const batch = await translateBatch(strings.slice(offset, end), key, url, fetchImpl);
    translated.push(...batch.texts);
    languages.push(...batch.languages);
    offset = end;
  }

  const partsByJob = new Map<string, Array<{ part: number; text: string }>>();
  jobs.forEach((job, index) => {
    const key = `${job.kind}:${job.index}`;
    const parts = partsByJob.get(key) ?? [];
    parts.push({ part: job.part, text: translated[index] });
    partsByJob.set(key, parts);
  });
  const get = (kind: typeof jobs[number]["kind"], index: number) => (partsByJob.get(`${kind}:${index}`) ?? [])
    .sort((left, right) => left.part - right.part).map(part => part.text).join("");
  return {
    title: get("title", 0),
    description: get("description", 0),
    variants: variants.map((variant, index) => ({ id: variant.id, name: get("variant", index) })),
    specifications: specifications.map((specification, index) => ({
      source_name: specification.name,
      source_value: specification.value,
      name_ar: get("spec-name", index),
      value_ar: get("spec-value", index),
    })),
    detectedLanguages: [...new Set(languages)],
  };
}

