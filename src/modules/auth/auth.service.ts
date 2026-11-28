import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { AppError } from "../../lib/errors.ts";
import type { Clock } from "../../lib/clock.ts";
import type { Logger } from "../../lib/logger.ts";
import { iso } from "../../lib/serializers.ts";
import type { GoogleVerifier } from "../google/google-verifier.ts";
import type { SessionRepository } from "../sessions/session.repository.ts";
import type { UserRepository, UserRow } from "../users/user.repository.ts";
import { hashRefreshToken, type TokenService } from "./token.service.ts";

export interface TokenPair {
  token_type: "Bearer";
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_at: string;
}

export interface AuthServiceDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  users: UserRepository;
  sessions: SessionRepository;
  tokens: TokenService;
  googleVerifier: GoogleVerifier;
  accessTtlSeconds: number;
  refreshTtlDays: number;
}

type RefreshOutcome =
  | { kind: "ok"; userId: string; sessionId: string; refreshToken: string; sessionExpiresAt: number }
  | { kind: "invalid"; reason: string; sessionId?: string }
  | { kind: "disabled"; sessionId: string };

export class AuthService {
  constructor(private readonly d: AuthServiceDeps) {}

  private async pair(userId: string, sessionId: string, refreshToken: string, expiresAt: number, now: number): Promise<TokenPair> {
    return {
      token_type: "Bearer",
      access_token: await this.d.tokens.signAccessToken({ userId, sessionId }, now),
      expires_in: this.d.accessTtlSeconds,
      refresh_token: refreshToken,
      refresh_expires_at: iso(expiresAt),
    };
  }

  async loginWithGoogle(idToken: string, deviceName: string | null) {
    // Verifikasi (I/O jaringan) di luar transaksi agar write lock tidak tertahan.
    let identity;
    try {
      identity = await this.d.googleVerifier.verify(idToken);
    } catch (err) {
      const reason = err instanceof AppError && err.code === "AUTH_PROVIDER_UNAVAILABLE" ? "provider_unavailable" : "google_invalid";
      this.d.logger.warn("login_failed", { reason });
      throw err;
    }
    const now = this.d.clock.nowSeconds();
    const expiresAt = now + this.d.refreshTtlDays * 86400;
    const refresh = this.d.tokens.generateRefreshToken();
    const sessionId = randomUUID();
    const profile = {
      email: identity.email,
      emailVerified: identity.emailVerified,
      name: identity.name,
      pictureUrl: identity.pictureUrl,
    };

    let result: { user: UserRow; isNew: boolean };
    try {
      result = this.d.db
        .transaction((): { user: UserRow; isNew: boolean } => {
          const existing = this.d.users.findByGoogleSub(identity.sub);
          let user: UserRow;
          let isNew = false;
          if (!existing) {
            user = this.d.users.insert(randomUUID(), identity.sub, profile, now);
            isNew = true;
          } else {
            if (existing.status === "disabled") throw new AppError("ACCOUNT_DISABLED");
            user = this.d.users.updateProfileOnLogin(existing.id, profile, now);
          }
          this.d.sessions.insertSession(sessionId, user.id, deviceName, now, expiresAt);
          this.d.sessions.insertRefreshToken(randomUUID(), sessionId, refresh.hash, now, expiresAt);
          return { user, isNew };
        })
        .immediate();
    } catch (err) {
      if (err instanceof AppError && err.code === "ACCOUNT_DISABLED") {
        this.d.logger.warn("login_failed", { reason: "disabled" });
      }
      throw err;
    }

    const tokens = await this.pair(result.user.id, sessionId, refresh.token, expiresAt, now);
    this.d.logger.info("login_success", { user_id: result.user.id, session_id: sessionId, is_new_user: result.isNew });
    return { user: result.user, tokens, isNew: result.isNew };
  }

  async refresh(refreshToken: string): Promise<{ tokens: TokenPair }> {
    const now = this.d.clock.nowSeconds();
    const hash = hashRefreshToken(refreshToken);
    const next = this.d.tokens.generateRefreshToken();

    // Hasil transaksi berupa nilai (bukan exception) agar commit pencabutan sesi tidak ter-rollback.
    const outcome = this.d.db
      .transaction((): RefreshOutcome => {
        const row = this.d.sessions.findByRefreshHash(hash);
        if (!row) return { kind: "invalid", reason: "unknown" };
        if (row.revoked_at !== null) return { kind: "invalid", reason: "session_revoked", sessionId: row.session_id };
        if (now >= row.session_expires_at) return { kind: "invalid", reason: "session_expired", sessionId: row.session_id };
        if (row.consumed_at !== null) {
          this.d.sessions.revokeSession(row.session_id, "refresh_reuse", now);
          return { kind: "invalid", reason: "reuse", sessionId: row.session_id };
        }
        if (row.user_status === "disabled") return { kind: "disabled", sessionId: row.session_id };
        if (!this.d.sessions.consumeRefreshToken(row.rt_id, now)) {
          return { kind: "invalid", reason: "claim_failed", sessionId: row.session_id };
        }
        this.d.sessions.insertRefreshToken(randomUUID(), row.session_id, next.hash, now, row.session_expires_at);
        return {
          kind: "ok",
          userId: row.user_id,
          sessionId: row.session_id,
          refreshToken: next.token,
          sessionExpiresAt: row.session_expires_at,
        };
      })
      .immediate();

    if (outcome.kind === "disabled") {
      this.d.logger.warn("refresh_invalid", { reason: "disabled", session_id: outcome.sessionId });
      throw new AppError("ACCOUNT_DISABLED");
    }
    if (outcome.kind === "invalid") {
      this.d.logger.warn(outcome.reason === "reuse" ? "refresh_reuse_detected" : "refresh_invalid", {
        reason: outcome.reason,
        session_id: outcome.sessionId,
      });
      throw new AppError("REFRESH_TOKEN_INVALID");
    }
    const tokens = await this.pair(outcome.userId, outcome.sessionId, outcome.refreshToken, outcome.sessionExpiresAt, now);
    this.d.logger.info("refresh_success", { user_id: outcome.userId, session_id: outcome.sessionId });
    return { tokens };
  }

  logout(refreshToken: string): void {
    const now = this.d.clock.nowSeconds();
    const hash = hashRefreshToken(refreshToken);
    const sessionId = this.d.db
      .transaction((): string | null => {
        const row = this.d.sessions.findByRefreshHash(hash);
        if (!row || row.revoked_at !== null) return null;
        this.d.sessions.revokeSession(row.session_id, "logout", now);
        return row.session_id;
      })
      .immediate();
    if (sessionId) this.d.logger.info("logout", { session_id: sessionId });
  }

  /** Verifikasi access token + pemeriksaan sesi dan pengguna di database. */
  async authenticate(accessToken: string): Promise<{ userId: string; sessionId: string }> {
    const now = this.d.clock.nowSeconds();
    const claims = await this.d.tokens.verifyAccessToken(accessToken, now);
    const row = this.d.sessions.findSessionWithUser(claims.sessionId);
    if (!row || row.user_id !== claims.userId || row.revoked_at !== null || now >= row.expires_at) {
      throw new AppError("UNAUTHENTICATED");
    }
    if (row.user_status === "disabled") throw new AppError("ACCOUNT_DISABLED");
    return claims;
  }

  getUser(userId: string): UserRow {
    const user = this.d.users.findById(userId);
    if (!user) throw new AppError("UNAUTHENTICATED");
    return user;
  }
}
