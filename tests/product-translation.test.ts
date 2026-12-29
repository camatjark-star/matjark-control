import assert from "node:assert/strict";
import test from "node:test";
import { splitTranslationText, translateProductContent } from "../src/lib/integrations/translation/deepl";

test("translation text chunks preserve every source character and paragraph break", () => {
  const source = `${"A product paragraph with useful details.\n\n".repeat(180)}Final size 12 cm.`;
  const chunks = splitTranslationText(source, 700);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(""), source);
});

test("product translation batches return title, long description, options, specs, and detected language", async () => {
  const previousKey = process.env.DEEPL_AUTH_KEY;
  const previousUrl = process.env.DEEPL_API_URL;
  process.env.DEEPL_AUTH_KEY = "fixture-key";
  process.env.DEEPL_API_URL = "https://api.deepl.com/v2/translate";
  const requests: Array<{ text: string[]; target_lang: string; tag_handling: string }> = [];
  const fakeFetch: typeof fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as { text: string[]; target_lang: string; tag_handling: string };
    requests.push(request);
    return new Response(JSON.stringify({
      translations: request.text.map(text => ({ text: `عربي: ${text}`, detected_source_language: "EN" })),
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await translateProductContent({
      title: "Portable lamp",
      description: `<p>${"Soft warm light. ".repeat(500)}</p>`,
      variants: [{ id: "blue-m", name: "Blue / Medium" }],
      specifications: [{ name: "Material", value: "Aluminum, 250 g" }],
    }, fakeFetch, async () => ({ key: "fixture-key", endpoint: "https://api.deepl.com/v2/translate" }));
    assert.equal(result.title, "عربي: Portable lamp");
    assert.match(result.description, /^عربي: /);
    assert.equal(result.variants[0]?.id, "blue-m");
    assert.equal(result.variants[0]?.name, "عربي: Blue \/ Medium");
    assert.equal(result.specifications[0]?.name_ar, "عربي: Material");
    assert.equal(result.specifications[0]?.value_ar, "عربي: Aluminum, 250 g");
    assert.deepEqual(result.detectedLanguages, ["EN"]);
    assert.ok(requests.some(request => request.text.length > 1));
    assert.ok(requests.every(request => request.target_lang === "AR" && request.tag_handling === "html"));
  } finally {
    if (previousKey === undefined) delete process.env.DEEPL_AUTH_KEY;
    else process.env.DEEPL_AUTH_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.DEEPL_API_URL;
    else process.env.DEEPL_API_URL = previousUrl;
  }
});

test("translation endpoint configuration rejects non-DeepL or non-HTTPS destinations", async () => {
  const previousKey = process.env.DEEPL_AUTH_KEY;
  const previousUrl = process.env.DEEPL_API_URL;
  process.env.DEEPL_AUTH_KEY = "fixture-key";
  process.env.DEEPL_API_URL = "http://127.0.0.1:3000/v2/translate";
  try {
    await assert.rejects(() => translateProductContent(
      { title: "Product", description: "", variants: [], specifications: [] },
      fetch,
      async () => ({ key: "fixture-key", endpoint: "http://127.0.0.1:3000/v2/translate" }),
    ), /TRANSLATION_ENDPOINT_INVALID/);
  } finally {
    if (previousKey === undefined) delete process.env.DEEPL_AUTH_KEY;
    else process.env.DEEPL_AUTH_KEY = previousKey;
    if (previousUrl === undefined) delete process.env.DEEPL_API_URL;
    else process.env.DEEPL_API_URL = previousUrl;
  }
});
