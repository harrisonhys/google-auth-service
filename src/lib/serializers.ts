import type { UserRow } from "../modules/users/user.repository.ts";

export const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

export function serializeUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    email_verified: u.email_verified === 1,
    name: u.name,
    picture_url: u.picture_url,
    created_at: iso(u.created_at),
  };
}
