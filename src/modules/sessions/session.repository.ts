import type { Database } from "bun:sqlite";

export interface SessionRow {
  id: string;
  user_id: string;
  device_name: string | null;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
  revocation_reason: "logout" | "refresh_reuse" | null;
}

export interface RefreshLookup {
  rt_id: string;
  consumed_at: number | null;
  session_id: string;
  user_id: string;
  session_expires_at: number;
  revoked_at: number | null;
  user_status: "active" | "disabled";
}

export interface SessionWithUser {
  session_id: string;
  user_id: string;
  expires_at: number;
  revoked_at: number | null;
  user_status: "active" | "disabled";
}

export class SessionRepository {
  constructor(private readonly db: Database) {}

  insertSession(id: string, userId: string, deviceName: string | null, now: number, expiresAt: number): void {
    this.db
      .query("INSERT INTO sessions (id, user_id, device_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, userId, deviceName, now, expiresAt);
  }

  insertRefreshToken(id: string, sessionId: string, hash: string, now: number, expiresAt: number): void {
    this.db
      .query("INSERT INTO refresh_tokens (id, session_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, sessionId, hash, now, expiresAt);
  }

  findByRefreshHash(hash: string): RefreshLookup | null {
    return this.db
      .query<RefreshLookup, [string]>(
        `SELECT rt.id AS rt_id, rt.consumed_at, s.id AS session_id, s.user_id,
                s.expires_at AS session_expires_at, s.revoked_at, u.status AS user_status
         FROM refresh_tokens rt
         JOIN sessions s ON s.id = rt.session_id
         JOIN users u ON u.id = s.user_id
         WHERE rt.token_hash = ?`,
      )
      .get(hash);
  }

  /** Mengembalikan true bila baris berhasil di-claim (belum consumed). */
  consumeRefreshToken(id: string, now: number): boolean {
    const r = this.db
      .query("UPDATE refresh_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL")
      .run(now, id);
    return r.changes === 1;
  }

  revokeSession(id: string, reason: "logout" | "refresh_reuse", now: number): void {
    this.db
      .query("UPDATE sessions SET revoked_at = ?, revocation_reason = ? WHERE id = ? AND revoked_at IS NULL")
      .run(now, reason, id);
  }

  findSessionWithUser(sessionId: string): SessionWithUser | null {
    return this.db
      .query<SessionWithUser, [string]>(
        `SELECT s.id AS session_id, s.user_id, s.expires_at, s.revoked_at, u.status AS user_status
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      )
      .get(sessionId);
  }

  /** Menghapus sesi (dan refresh token lewat cascade) yang expires_at-nya lewat cutoff. */
  deleteExpiredBefore(cutoff: number): number {
    return this.db.query("DELETE FROM sessions WHERE expires_at < ?").run(cutoff).changes;
  }
}
