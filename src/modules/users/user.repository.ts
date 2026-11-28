import type { Database } from "bun:sqlite";

export interface UserRow {
  id: string;
  google_sub: string;
  email: string | null;
  email_verified: number;
  name: string | null;
  picture_url: string | null;
  status: "active" | "disabled";
  created_at: number;
  updated_at: number;
  last_login_at: number;
}

export interface ProfileInput {
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  pictureUrl: string | null;
}

export class UserRepository {
  constructor(private readonly db: Database) {}

  findByGoogleSub(sub: string): UserRow | null {
    return this.db.query<UserRow, [string]>("SELECT * FROM users WHERE google_sub = ?").get(sub);
  }

  findById(id: string): UserRow | null {
    return this.db.query<UserRow, [string]>("SELECT * FROM users WHERE id = ?").get(id);
  }

  insert(id: string, sub: string, p: ProfileInput, now: number): UserRow {
    this.db
      .query(
        `INSERT INTO users (id, google_sub, email, email_verified, name, picture_url, status, created_at, updated_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(id, sub, p.email, p.emailVerified ? 1 : 0, p.name, p.pictureUrl, now, now, now);
    return this.findById(id)!;
  }

  updateProfileOnLogin(id: string, p: ProfileInput, now: number): UserRow {
    this.db
      .query(
        `UPDATE users SET email = ?, email_verified = ?, name = ?, picture_url = ?, updated_at = ?, last_login_at = ?
         WHERE id = ?`,
      )
      .run(p.email, p.emailVerified ? 1 : 0, p.name, p.pictureUrl, now, now, id);
    return this.findById(id)!;
  }
}
