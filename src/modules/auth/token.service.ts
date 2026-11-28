import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify, decodeJwt, errors } from "jose";
import { AppError } from "../../lib/errors.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const REFRESH_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export interface TokenServiceOptions {
  secret: string;
  issuer: string;
  audience: string;
  accessTtlSeconds: number;
}

export interface AccessClaims {
  userId: string;
  sessionId: string;
}

export class TokenService {
  private readonly key: Uint8Array;

  constructor(private readonly opts: TokenServiceOptions) {
    this.key = new TextEncoder().encode(opts.secret);
  }

  async signAccessToken(c: AccessClaims, nowSeconds: number): Promise<string> {
    return new SignJWT({ sid: c.sessionId })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(c.userId)
      .setJti(randomUUID())
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + this.opts.accessTtlSeconds)
      .setIssuer(this.opts.issuer)
      .setAudience(this.opts.audience)
      .sign(this.key);
  }

  /**
   * ACCESS_TOKEN_EXPIRED hanya dikembalikan bila signature, iss, dan aud valid.
   * Urutan pemeriksaan klaim di pustaka tidak dijadikan asumsi: saat jose melaporkan
   * exp, token diverifikasi ulang pada waktu penerbitan (iat) untuk memastikan keotentikan.
   */
  async verifyAccessToken(token: string, nowSeconds: number): Promise<AccessClaims> {
    const verify = (at: number) =>
      jwtVerify(token, this.key, {
        algorithms: ["HS256"],
        issuer: this.opts.issuer,
        audience: this.opts.audience,
        currentDate: new Date(at * 1000),
        requiredClaims: ["exp", "iat", "jti", "sub"],
      });
    let payload;
    try {
      ({ payload } = await verify(nowSeconds));
    } catch (err) {
      if (err instanceof errors.JWTExpired) {
        try {
          const iat = decodeJwt(token).iat;
          if (typeof iat === "number") {
            await verify(iat);
            throw new AppError("ACCESS_TOKEN_EXPIRED");
          }
        } catch (inner) {
          if (inner instanceof AppError) throw inner;
        }
      }
      throw new AppError("UNAUTHENTICATED");
    }
    const sid = payload["sid"];
    if (typeof payload.sub !== "string" || typeof sid !== "string" || !UUID_RE.test(payload.sub) || !UUID_RE.test(sid)) {
      throw new AppError("UNAUTHENTICATED");
    }
    return { userId: payload.sub, sessionId: sid };
  }

  generateRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString("base64url");
    return { token, hash: hashRefreshToken(token) };
  }
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
