import assert from "node:assert/strict";
import test from "node:test";
import { CjApiError, cjRequest } from "../src/lib/integrations/suppliers/cj/client-core";

test("CJ requests stay on the official host and keep tokens in the server-side header", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const result = await cjRequest<{ ok: boolean }>("/product/query", {
    token: "fixture-server-token",
    query: { pid: "product-1" },
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ code: 200, result: true, success: true, data: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  const parsedUrl = new URL(requestUrl);
  assert.equal(parsedUrl.protocol, "https:");
  assert.equal(parsedUrl.hostname, "developers.cjdropshipping.com");
  assert.equal(parsedUrl.pathname, "/api2.0/v1/product/query");
  assert.equal(parsedUrl.searchParams.get("pid"), "product-1");
  assert.equal(new Headers(requestInit?.headers).get("CJ-Access-Token"), "fixture-server-token");
  assert.equal(requestInit?.cache, "no-store");
  assert.deepEqual(result, { ok: true });
});

test("CJ errors are normalized without copying provider response text", async () => {
  await assert.rejects(
    cjRequest("/product/query", {
      fetcher: async () => new Response(JSON.stringify({ code: 123456, result: false, message: "private provider details" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    }),
    (error: unknown) => {
      assert.ok(error instanceof CjApiError);
      assert.equal(error.kind, "provider");
      assert.equal(error.message.includes("private provider details"), false);
      return true;
    },
  );
});
