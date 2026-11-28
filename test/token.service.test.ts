import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { AppError } from "../src/lib/errors.ts";
import { TokenService, hashRefreshToken, REFRESH_TOKEN_RE } from "../src/modules/auth/token.service.ts";
import { SECRET } from "./helpers.ts";

const svc = (over: Partial<ConstructorParameters<typeof TokenService>[0]> = {}) =>
  new TokenService({ secret: SECRET, issuer: "iss", audience: "aud", accessTtlSeconds: 900, ...over });
const NOW = 1_800_000_000;
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof AppError ? e.code : "other";
  }
};

describe("TokenService", () => {
  test("sign + verify", async () => {
    const claims = { userId: randomUUID(), sessionId: randomUUID() };
    const t = await svc().signAccessToken(claims, NOW);
    expect(await svc().verifyAccessToken(t, NOW + 10)).toEqual(claims);
  });

  test("payload hanya klaim minimum", async () => {
    const t = await svc().signAccessToken({ userId: randomUUID(), sessionId: randomUUID() }, NOW);
    const payload = JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["aud", "exp", "iat", "iss", "jti", "sid", "sub"]);
  });

  test("expired + otentik -> ACCESS_TOKEN_EXPIRED", async () => {
    const t = await svc().signAccessToken({ userId: randomUUID(), sessionId: randomUUID() }, NOW);
    expect(await codeOf(svc().verifyAccessToken(t, NOW + 901))).toBe("ACCESS_TOKEN_EXPIRED");
  });

  test("expired + audience salah -> UNAUTHENTICATED (bukan EXPIRED)", async () => {
    const t = await svc({ audience: "other" }).signAccessToken({ userId: randomUUID(), sessionId: randomUUID() }, NOW);
    expect(await codeOf(svc().verifyAccessToken(t, NOW + 5000))).toBe("UNAUTHENTICATED");
  });

  test("expired + issuer salah -> UNAUTHENTICATED", async () => {
    const t = await svc({ issuer: "other" }).signAccessToken({ userId: randomUUID(), sessionId: randomUUID() }, NOW);
    expect(await codeOf(svc().verifyAccessToken(t, NOW + 5000))).toBe("UNAUTHENTICATED");
  });

  test("expired + signature palsu -> UNAUTHENTICATED", async () => {
    const t = await svc({ secret: "z".repeat(40) }).signAccessToken({ userId: randomUUID(), sessionId: randomUUID() }, NOW);
    expect(await codeOf(svc().verifyAccessToken(t, NOW + 5000))).toBe("UNAUTHENTICATED");
  });

  test("sub/sid bukan UUID ditolak", async () => {
    const t = await new SignJWT({ sid: "not-uuid" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("not-uuid")
      .setJti("j")
      .setIssuedAt(NOW)
      .setExpirationTime(NOW + 900)
      .setIssuer("iss")
      .setAudience("aud")
      .sign(new TextEncoder().encode(SECRET));
    expect(await codeOf(svc().verifyAccessToken(t, NOW))).toBe("UNAUTHENTICATED");
  });

  test("refresh token: 43 char base64url, hash sha256 hex", () => {
    const { token, hash } = svc().generateRefreshToken();
    expect(token).toMatch(REFRESH_TOKEN_RE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(token)).toBe(hash);
    expect(svc().generateRefreshToken().token).not.toBe(token);
  });
});
