import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SignJWT } from "jose";
import { randomUUID } from "node:crypto";
import { bearer, SECRET, startApp, type Harness } from "./helpers.ts";

let h: Harness;
beforeEach(async () => {
  h = await startApp();
});
afterEach(() => h.close());

const count = (t: string) => (h.db.query(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;

describe("login", () => {
  test("AC-01 pengguna baru", async () => {
    const r = await h.login("alice");
    expect(r.is_new_user).toBe(true);
    expect(r.tokens.token_type).toBe("Bearer");
    expect(r.tokens.expires_in).toBe(900);
    expect(r.user.email).toBe("alice@example.com");
    expect(r.user.email_verified).toBe(true);
    expect(r.user).not.toHaveProperty("google_sub");
    expect(count("users")).toBe(1);
    expect(count("sessions")).toBe(1);
  });

  test("AC-02 login ulang: user sama, sesi baru", async () => {
    const a = await h.login("alice");
    const b = await h.login("alice");
    expect(b.is_new_user).toBe(false);
    expect(b.user.id).toBe(a.user.id);
    expect(count("users")).toBe(1);
    expect(count("sessions")).toBe(2);
  });

  test("AC-03 login bersamaan sub baru", async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => h.post("/auth/google", { id_token: "sub:race" })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const bodies = (await Promise.all(rs.map((r) => r.json()))) as any[];
    expect(bodies.filter((b) => b.data.is_new_user).length).toBe(1);
    expect(count("users")).toBe(1);
  });

  test("AC-04 token Google tidak valid: 401, tidak ada data", async () => {
    const r = await h.post("/auth/google", { id_token: "garbage" });
    expect(r.status).toBe(401);
    expect(((await r.json()) as any).error.code).toBe("GOOGLE_TOKEN_INVALID");
    expect(count("users")).toBe(0);
    expect(count("sessions")).toBe(0);
  });

  test("AC-14 Google tidak tersedia: 503", async () => {
    const r = await h.post("/auth/google", { id_token: "down" });
    expect(r.status).toBe(503);
    expect(((await r.json()) as any).error.code).toBe("AUTH_PROVIDER_UNAVAILABLE");
    expect(count("users")).toBe(0);
  });

  test("AC-05 tanpa token / field tidak dikenal: 400", async () => {
    for (const body of [{ email: "a@b.c", name: "x" }, { id_token: "sub:x", extra: 1 }, { id_token: "" }, {}]) {
      const r = await h.post("/auth/google", body);
      expect(r.status).toBe(400);
    }
    expect(count("users")).toBe(0);
  });

  test("device_name > 100 karakter ditolak", async () => {
    const r = await h.post("/auth/google", { id_token: "sub:x", device_name: "a".repeat(101) });
    expect(r.status).toBe(400);
  });

  test("AC-06 pengguna disabled", async () => {
    const a = await h.login("bob");
    h.db.query("UPDATE users SET status='disabled' WHERE id=?").run(a.user.id);
    const login = await h.post("/auth/google", { id_token: "sub:bob" });
    expect(login.status).toBe(403);
    expect(((await login.json()) as any).error.code).toBe("ACCOUNT_DISABLED");
    expect(count("sessions")).toBe(1);
    expect((await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token })).status).toBe(403);
    expect((await h.get("/auth/me", bearer(a.tokens.access_token))).status).toBe(403);
  });
});

describe("/auth/me", () => {
  test("sukses + header no-store", async () => {
    const a = await h.login("carol");
    const r = await h.get("/auth/me", bearer(a.tokens.access_token));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const b = (await r.json()) as any;
    expect(b.data.user.id).toBe(a.user.id);
    expect(b.request_id).toBeString();
  });

  test("AC-07 tanpa token / JWT invalid", async () => {
    expect((await h.get("/auth/me")).status).toBe(401);
    expect((await h.get("/auth/me", bearer("abc.def.ghi"))).status).toBe(401);
    expect((await h.get("/auth/me", { authorization: "Basic xyz" })).status).toBe(401);
    // alg none
    const none = `${btoa('{"alg":"none"}')}.${btoa('{"sub":"x"}')}.`;
    expect((await h.get("/auth/me", bearer(none))).status).toBe(401);
  });

  test("AC-07 alg HS512 ditolak", async () => {
    const a = await h.login("dave");
    const t = await new SignJWT({ sid: randomUUID() })
      .setProtectedHeader({ alg: "HS512" })
      .setSubject(a.user.id)
      .setIssuer("test-issuer")
      .setAudience("test-audience")
      .setIssuedAt(h.clock.now)
      .setExpirationTime(h.clock.now + 900)
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(SECRET));
    expect((await h.get("/auth/me", bearer(t))).status).toBe(401);
  });

  test("AC-19 sub dan sid tidak cocok", async () => {
    const a = await h.login("erin");
    const b = await h.login("frank");
    const sidB = (h.db.query("SELECT id FROM sessions WHERE user_id=?").get(b.user.id) as { id: string }).id;
    const t = await new SignJWT({ sid: sidB })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(a.user.id)
      .setIssuer("test-issuer")
      .setAudience("test-audience")
      .setIssuedAt(h.clock.now)
      .setExpirationTime(h.clock.now + 900)
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(SECRET));
    expect((await h.get("/auth/me", bearer(t))).status).toBe(401);
  });

  test("access token kedaluwarsa -> ACCESS_TOKEN_EXPIRED", async () => {
    const a = await h.login("gina");
    h.clock.advance(901);
    const r = await h.get("/auth/me", bearer(a.tokens.access_token));
    expect(r.status).toBe(401);
    expect(((await r.json()) as any).error.code).toBe("ACCESS_TOKEN_EXPIRED");
  });

  test("AC-13 restart: akun dan sesi tetap valid", async () => {
    const a = await h.login("hank");
    const { dbPath, clock } = h;
    h.close(true);
    const h2 = await startApp({ dir: dbPath.replace(/\/auth\.sqlite$/, ""), clock });
    try {
      const r = await h2.get("/auth/me", bearer(a.tokens.access_token));
      expect(r.status).toBe(200);
    } finally {
      h2.close();
      h = await startApp(); // agar afterEach tidak menutup dua kali
    }
  });
});

describe("refresh", () => {
  test("AC-08 expired -> refresh -> akses ulang", async () => {
    const a = await h.login("ivy");
    h.clock.advance(901);
    expect((await h.get("/auth/me", bearer(a.tokens.access_token))).status).toBe(401);
    const r = await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    expect(r.status).toBe(200);
    const t = ((await r.json()) as any).data.tokens;
    expect(t.refresh_token).not.toBe(a.tokens.refresh_token);
    expect(t.refresh_expires_at).toBe(a.tokens.refresh_expires_at);
    expect((await h.get("/auth/me", bearer(t.access_token))).status).toBe(200);
  });

  test("AC-09 reuse token lama mencabut sesi", async () => {
    const a = await h.login("jack");
    const r1 = await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    const t2 = ((await r1.json()) as any).data.tokens;
    const reuse = await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    expect(reuse.status).toBe(401);
    expect(((await reuse.json()) as any).error.code).toBe("REFRESH_TOKEN_INVALID");
    const s = h.db.query("SELECT revocation_reason AS r FROM sessions").get() as { r: string };
    expect(s.r).toBe("refresh_reuse");
    expect((await h.post("/auth/refresh", { refresh_token: t2.refresh_token })).status).toBe(401);
    expect((await h.get("/auth/me", bearer(t2.access_token))).status).toBe(401);
  });

  test("reuse hanya mencabut sesi terkait", async () => {
    const a = await h.login("kim");
    const b = await h.login("kim");
    await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    expect((await h.get("/auth/me", bearer(b.tokens.access_token))).status).toBe(200);
  });

  test("AC-10 dua refresh bersamaan dengan token sama", async () => {
    const a = await h.login("leo");
    const rs = await Promise.all([
      h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token }),
      h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401]);
    const s = h.db.query("SELECT revoked_at FROM sessions").get() as { revoked_at: number | null };
    expect(s.revoked_at).not.toBeNull();
  });

  test("token tidak dikenal / bentuk salah", async () => {
    expect((await h.post("/auth/refresh", { refresh_token: "A".repeat(43) })).status).toBe(401);
    expect((await h.post("/auth/refresh", { refresh_token: "short" })).status).toBe(400);
  });

  test("AC-20 batas absolut sesi lewat walau JWT belum habis", async () => {
    await h.close();
    h = await startApp({ config: { accessTokenTtlSeconds: 60 * 86400, refreshTokenTtlDays: 1 } });
    const a = await h.login("mia");
    h.clock.advance(86400 + 1);
    expect((await h.get("/auth/me", bearer(a.tokens.access_token))).status).toBe(401);
    expect((await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token })).status).toBe(401);
  });
});

describe("logout", () => {
  test("AC-11 idempotent, sesi ditolak setelahnya (juga setelah access habis)", async () => {
    const a = await h.login("nina");
    h.clock.advance(1000);
    expect((await h.post("/auth/logout", { refresh_token: a.tokens.refresh_token })).status).toBe(204);
    expect((await h.post("/auth/logout", { refresh_token: a.tokens.refresh_token })).status).toBe(204);
    expect((await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token })).status).toBe(401);
    expect((await h.post("/auth/logout", { refresh_token: "B".repeat(43) })).status).toBe(204);
    expect((await h.post("/auth/logout", { refresh_token: "x" })).status).toBe(400);
  });

  test("logout langsung mencabut access token aktif", async () => {
    const a = await h.login("omar");
    expect((await h.post("/auth/logout", { refresh_token: a.tokens.refresh_token })).status).toBe(204);
    expect((await h.get("/auth/me", bearer(a.tokens.access_token))).status).toBe(401);
  });

  test("logout dengan token yang sudah dikonsumsi tetap mencabut sesi", async () => {
    const a = await h.login("pia");
    const r = await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    const t2 = ((await r.json()) as any).data.tokens;
    expect((await h.post("/auth/logout", { refresh_token: a.tokens.refresh_token })).status).toBe(204);
    expect((await h.get("/auth/me", bearer(t2.access_token))).status).toBe(401);
  });

  test("AC-12 logout satu sesi tidak mencabut sesi lain", async () => {
    const a = await h.login("quin");
    const b = await h.login("quin");
    await h.post("/auth/logout", { refresh_token: a.tokens.refresh_token });
    expect((await h.get("/auth/me", bearer(b.tokens.access_token))).status).toBe(200);
    expect((await h.post("/auth/refresh", { refresh_token: b.tokens.refresh_token })).status).toBe(200);
  });
});

describe("hardening", () => {
  test("415 tanpa content-type JSON", async () => {
    const r = await fetch(`${h.url}/auth/google`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
    expect(r.status).toBe(415);
  });

  test("400 untuk JSON rusak", async () => {
    const r = await h.post("/auth/google", "{bad");
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error.code).toBe("VALIDATION_ERROR");
  });

  test("AC-15 body > 32 KiB -> 413", async () => {
    const r = await h.post("/auth/google", { id_token: "a".repeat(40 * 1024) });
    expect(r.status).toBe(413);
    expect(((await r.json()) as any).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  test("AC-15 rate limit -> 429 + Retry-After", async () => {
    await h.close();
    h = await startApp({ config: { authRateLimitPerMinute: 3 } });
    const codes: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 5; i++) {
      last = await h.post("/auth/logout", { refresh_token: "C".repeat(43) });
      codes.push(last.status);
    }
    expect(codes).toEqual([204, 204, 204, 429, 429]);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await last!.json()) as any).error.code).toBe("RATE_LIMITED");
  });

  test("404 JSON dan health", async () => {
    expect((await h.get("/nope")).status).toBe(404);
    expect((await h.get("/health/live")).status).toBe(200);
    expect((await h.get("/health/ready")).status).toBe(200);
  });

  test("AC-17 DB dan log tidak memuat token mentah/secret", async () => {
    const a = await h.login("rae");
    await h.post("/auth/refresh", { refresh_token: a.tokens.refresh_token });
    await h.post("/auth/google", { id_token: "garbage" });
    const rows = h.db.query("SELECT token_hash FROM refresh_tokens").all() as { token_hash: string }[];
    for (const r of rows) {
      expect(r.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.token_hash).not.toBe(a.tokens.refresh_token);
    }
    const all = h.logs.join("\n");
    expect(all).not.toContain(a.tokens.refresh_token);
    expect(all).not.toContain(a.tokens.access_token);
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain("rae@example.com");
    expect(all).not.toContain("garbage");
  });
});
