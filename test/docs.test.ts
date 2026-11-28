import { afterEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config/env.ts";
import { openApiSpec } from "../src/docs/openapi.ts";
import { ERROR_CATALOG } from "../src/lib/errors.ts";
import { startApp, type Harness } from "./helpers.ts";

let h: Harness;
afterEach(() => h?.close());
const root = () => h.url.replace(/\/api\/v1$/, "");

describe("Swagger / OpenAPI", () => {
  test("GET /docs menyajikan UI dengan SRI dan CSP khusus", async () => {
    h = await startApp();
    const r = await fetch(`${root()}/docs`);
    expect(r.status).toBe(200);
    const body = await r.text();
    expect(body).toContain("swagger-ui-bundle.js");
    expect(body).toContain('integrity="sha384-');
    expect(r.headers.get("content-security-policy")).toContain("https://unpkg.com/swagger-ui-dist@");
    expect((await fetch(`${root()}/docs/init.js`)).status).toBe(200);
  });

  test("GET /docs/openapi.json sama dengan spesifikasi", async () => {
    h = await startApp();
    const spec = (await (await fetch(`${root()}/docs/openapi.json`)).json()) as typeof openApiSpec;
    expect(spec.openapi).toBe("3.0.3");
    expect(Object.keys(spec.paths).sort()).toEqual(
      ["/auth/google", "/auth/logout", "/auth/me", "/auth/refresh", "/health/live", "/health/ready"],
    );
  });

  test("semua endpoint di spec ada di server (bukan 404)", async () => {
    h = await startApp();
    for (const [path, ops] of Object.entries(openApiSpec.paths)) {
      for (const method of Object.keys(ops)) {
        const res = await fetch(h.url + path, {
          method: method.toUpperCase(),
          headers: { "content-type": "application/json" },
          body: method === "get" ? undefined : "{}",
        });
        expect(res.status, `${method} ${path}`).not.toBe(404);
      }
    }
  });

  test("kode error di spec sama dengan katalog, dan semua $ref terpenuhi", () => {
    const enumCodes = openApiSpec.components.schemas.ErrorResponse.properties.error.properties.code.enum;
    expect([...enumCodes].sort()).toEqual(Object.keys(ERROR_CATALOG).sort());
    const text = JSON.stringify(openApiSpec);
    for (const m of text.matchAll(/"\$ref":"#\/([^"]+)"/g)) {
      let node: any = openApiSpec;
      for (const part of m[1]!.split("/")) node = node?.[part];
      expect(node, `$ref ${m[1]}`).toBeDefined();
    }
  });

  test("ENABLE_DOCS=false mematikan /docs", async () => {
    h = await startApp({ config: { enableDocs: false } });
    expect((await fetch(`${root()}/docs`)).status).toBe(404);
  });

  test("default enableDocs: aktif di development, mati di production", () => {
    const base = { GOOGLE_WEB_CLIENT_ID: "a", JWT_SECRET: "x".repeat(32), JWT_ISSUER: "i", JWT_AUDIENCE: "a" };
    expect(loadConfig({ ...base, NODE_ENV: "development" }).enableDocs).toBe(true);
    expect(loadConfig({ ...base, NODE_ENV: "production" }).enableDocs).toBe(false);
    expect(loadConfig({ ...base, NODE_ENV: "production", ENABLE_DOCS: "true" }).enableDocs).toBe(true);
    expect(loadConfig({ ...base, ENABLE_DOCS: "" }).enableDocs).toBe(true);
  });
});
