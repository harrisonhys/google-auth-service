import { beforeAll, describe, expect, test } from "bun:test";
import { OAuth2Client } from "google-auth-library";
import { SignJWT, exportSPKI, generateKeyPair, type CryptoKey } from "jose";
import { AppError } from "../src/lib/errors.ts";
import { createGoogleVerifier } from "../src/modules/google/google-verifier.ts";

const CLIENT_ID = "web-client.apps.googleusercontent.com";
const KID = "kid-1";
let good: { privateKey: CryptoKey; pem: string };
let other: { privateKey: CryptoKey };

beforeAll(async () => {
  const k = await generateKeyPair("RS256", { extractable: true });
  good = { privateKey: k.privateKey, pem: await exportSPKI(k.publicKey) };
  other = { privateKey: (await generateKeyPair("RS256")).privateKey };
});

function clientWith(certsFn: () => Promise<unknown>) {
  const client = new OAuth2Client();
  (client as any).getFederatedSignonCertsAsync = certsFn;
  return client;
}
const okCerts = () => Promise.resolve({ certs: { [KID]: good.pem }, format: "PEM" });

async function idToken(over: { key?: CryptoKey; aud?: string; iss?: string; exp?: number; sub?: string | null; extra?: object } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({ email: "a@example.com", email_verified: true, name: "A", ...over.extra })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(over.iss ?? "https://accounts.google.com")
    .setAudience(over.aud ?? CLIENT_ID)
    .setIssuedAt(now - 10)
    .setExpirationTime(over.exp ?? now + 300);
  if (over.sub !== null) jwt.setSubject(over.sub ?? "google-sub-1");
  return jwt.sign(over.key ?? good.privateKey);
}

const verifier = () => createGoogleVerifier({ clientIds: [CLIENT_ID], client: clientWith(okCerts) });
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof AppError ? e.code : "other";
  }
};

describe("GoogleVerifier (AC-04, AC-14)", () => {
  test("token valid", async () => {
    const id = await verifier().verify(await idToken());
    expect(id).toEqual({ sub: "google-sub-1", email: "a@example.com", emailVerified: true, name: "A", pictureUrl: null });
  });

  test("issuer alternatif accounts.google.com diterima", async () => {
    expect((await verifier().verify(await idToken({ iss: "accounts.google.com" }))).sub).toBe("google-sub-1");
  });

  test("email_verified default false", async () => {
    const id = await verifier().verify(await idToken({ extra: { email_verified: undefined } }));
    expect(id.emailVerified).toBe(false);
  });

  test("signature palsu", async () => {
    expect(await code(verifier().verify(await idToken({ key: other.privateKey })))).toBe("GOOGLE_TOKEN_INVALID");
  });
  test("audience salah", async () => {
    expect(await code(verifier().verify(await idToken({ aud: "other.apps.googleusercontent.com" })))).toBe("GOOGLE_TOKEN_INVALID");
  });
  test("issuer salah", async () => {
    expect(await code(verifier().verify(await idToken({ iss: "https://evil.example.com" })))).toBe("GOOGLE_TOKEN_INVALID");
  });
  test("token kedaluwarsa", async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    expect(await code(verifier().verify(await idToken({ exp: past })))).toBe("GOOGLE_TOKEN_INVALID");
  });
  test("sub kosong / hilang", async () => {
    expect(await code(verifier().verify(await idToken({ sub: null })))).toBe("GOOGLE_TOKEN_INVALID");
    expect(await code(verifier().verify(await idToken({ sub: "" })))).toBe("GOOGLE_TOKEN_INVALID");
  });
  test("bukan JWT", async () => {
    expect(await code(verifier().verify("garbage"))).toBe("GOOGLE_TOKEN_INVALID");
  });

  test("gagal ambil kunci -> 503, bukan 401", async () => {
    const v = createGoogleVerifier({
      clientIds: [CLIENT_ID],
      client: clientWith(() => Promise.reject(new Error("ECONNREFUSED"))),
    });
    expect(await code(v.verify(await idToken()))).toBe("AUTH_PROVIDER_UNAVAILABLE");
  });

  test("timeout ambil kunci -> 503", async () => {
    const v = createGoogleVerifier({
      clientIds: [CLIENT_ID],
      keyFetchTimeoutMs: 20,
      client: clientWith(() => new Promise(() => {})),
    });
    expect(await code(v.verify(await idToken()))).toBe("AUTH_PROVIDER_UNAVAILABLE");
  });
});
