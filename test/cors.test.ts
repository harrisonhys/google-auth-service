import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startApp, type Harness } from "./helpers.ts";
import { loadConfig } from "../src/config/env.ts";

const ORIGIN = "http://localhost:5000";

describe("CORS", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp({ config: { corsAllowedOrigins: [ORIGIN] } });
  });
  afterAll(() => h.close());

  test("preflight dari origin yang diizinkan", async () => {
    const res = await fetch(`${h.url}/auth/google`, {
      method: "OPTIONS",
      headers: {
        Origin: ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-headers")).toContain("Content-Type");
  });

  test("response biasa dan error membawa header untuk origin yang diizinkan", async () => {
    const res = await fetch(`${h.url}/auth/me`, { headers: { Origin: ORIGIN } });
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-expose-headers")).toContain("X-Request-Id");
  });

  test("origin lain tidak mendapat header CORS", async () => {
    const res = await fetch(`${h.url}/auth/me`, { headers: { Origin: "https://evil.example" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("config: CORS_ALLOWED_ORIGINS di-parse dan dirapikan", () => {
    const base = {
      GOOGLE_WEB_CLIENT_ID: "x",
      JWT_SECRET: "a".repeat(32),
      JWT_ISSUER: "i",
      JWT_AUDIENCE: "a",
    };
    expect(loadConfig({ ...base }).corsAllowedOrigins).toEqual([]);
    expect(
      loadConfig({ ...base, CORS_ALLOWED_ORIGINS: "http://localhost:5000/, https://a.example" }).corsAllowedOrigins,
    ).toEqual(["http://localhost:5000", "https://a.example"]);
  });
});

describe("CORS wildcard", () => {
  test("'*' mengizinkan semua origin tanpa credentials", async () => {
    const h = await startApp({ config: { corsAllowedOrigins: ["*"] } });
    try {
      const res = await fetch(`${h.url}/auth/me`, { headers: { Origin: "https://apa.saja" } });
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    } finally {
      h.close();
    }
  });
});
