import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config/env.ts";

const base = {
  GOOGLE_WEB_CLIENT_ID: "a.apps.googleusercontent.com, b.apps.googleusercontent.com",
  JWT_SECRET: "x".repeat(32),
  JWT_ISSUER: "iss",
  JWT_AUDIENCE: "aud",
};

describe("loadConfig", () => {
  test("default dan daftar client id", () => {
    const c = loadConfig(base);
    expect(c.port).toBe(3000);
    expect(c.accessTokenTtlSeconds).toBe(900);
    expect(c.refreshTokenTtlDays).toBe(30);
    expect(c.authRateLimitPerMinute).toBe(20);
    expect(c.trustProxy).toBe(false);
    expect(c.googleClientIds).toEqual(["a.apps.googleusercontent.com", "b.apps.googleusercontent.com"]);
  });

  test("variabel wajib hilang -> gagal tanpa membocorkan nilai", () => {
    for (const k of Object.keys(base)) {
      const env: Record<string, string> = { ...base };
      delete env[k];
      expect(() => loadConfig(env)).toThrow(k);
    }
  });

  test("secret terlalu pendek ditolak, pesan tidak memuat nilainya", () => {
    try {
      loadConfig({ ...base, JWT_SECRET: "short-secret" });
      throw new Error("harus gagal");
    } catch (e) {
      expect((e as Error).message).toContain("JWT_SECRET");
      expect((e as Error).message).not.toContain("short-secret");
    }
  });

  test("TRUST_PROXY", () => {
    expect(loadConfig({ ...base, TRUST_PROXY: "1" }).trustProxy).toBe(1);
    expect(loadConfig({ ...base, TRUST_PROXY: "loopback" }).trustProxy).toBe("loopback");
    expect(() => loadConfig({ ...base, TRUST_PROXY: "true", NODE_ENV: "production" })).toThrow();
  });
});
