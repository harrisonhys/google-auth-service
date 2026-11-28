import { OAuth2Client } from "google-auth-library";
import { AppError } from "../../lib/errors.ts";

export interface GoogleIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  pictureUrl: string | null;
}

export interface GoogleVerifier {
  /** Melempar AppError GOOGLE_TOKEN_INVALID (401) atau AUTH_PROVIDER_UNAVAILABLE (503). */
  verify(idToken: string): Promise<GoogleIdentity>;
}

const KEY_FETCH_TIMEOUT_MS = 5000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export function createGoogleVerifier(opts: {
  clientIds: string[];
  client?: OAuth2Client;
  keyFetchTimeoutMs?: number;
}): GoogleVerifier {
  const client = opts.client ?? new OAuth2Client();
  const timeoutMs = opts.keyFetchTimeoutMs ?? KEY_FETCH_TIMEOUT_MS;
  return {
    async verify(idToken) {
      // Gagal mengambil kunci publik = masalah jaringan/Google, bukan token palsu.
      try {
        await withTimeout(client.getFederatedSignonCertsAsync(), timeoutMs);
      } catch (cause) {
        throw new AppError("AUTH_PROVIDER_UNAVAILABLE", { cause });
      }
      let payload;
      try {
        const ticket = await client.verifyIdToken({ idToken, audience: opts.clientIds });
        payload = ticket.getPayload();
      } catch (cause) {
        throw new AppError("GOOGLE_TOKEN_INVALID", { cause });
      }
      if (!payload || typeof payload.sub !== "string" || payload.sub.length === 0) {
        throw new AppError("GOOGLE_TOKEN_INVALID");
      }
      return {
        sub: payload.sub,
        email: payload.email ?? null,
        emailVerified: payload.email_verified === true,
        name: payload.name ?? null,
        pictureUrl: payload.picture ?? null,
      };
    },
  };
}
