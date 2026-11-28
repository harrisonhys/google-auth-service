import type { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import type { Config } from "../src/config/env.ts";
import { openDatabase } from "../src/db/connection.ts";
import { migrate } from "../src/db/migrate.ts";
import { AppError } from "../src/lib/errors.ts";
import type { Clock } from "../src/lib/clock.ts";
import { createLogger, type Logger } from "../src/lib/logger.ts";
import type { GoogleIdentity, GoogleVerifier } from "../src/modules/google/google-verifier.ts";

export const SECRET = "test-secret-test-secret-test-secret-0123456789";

export class FakeClock implements Clock {
  constructor(public now = 1_800_000_000) {}
  nowSeconds() {
    return this.now;
  }
  advance(seconds: number) {
    this.now += seconds;
  }
}

/** Token "sub:<x>" menghasilkan identitas; "invalid" -> 401; "down" -> 503. */
export class FakeGoogleVerifier implements GoogleVerifier {
  async verify(idToken: string): Promise<GoogleIdentity> {
    if (idToken === "down") throw new AppError("AUTH_PROVIDER_UNAVAILABLE");
    if (!idToken.startsWith("sub:")) throw new AppError("GOOGLE_TOKEN_INVALID");
    const sub = idToken.slice(4);
    return { sub, email: `${sub}@example.com`, emailVerified: true, name: `User ${sub}`, pictureUrl: null };
  }
}

export function testConfig(over: Partial<Config> = {}, dbPath = ":memory:"): Config {
  return {
    nodeEnv: "test",
    port: 0,
    databasePath: dbPath,
    googleClientIds: ["test-client.apps.googleusercontent.com"],
    jwtSecret: SECRET,
    jwtIssuer: "test-issuer",
    jwtAudience: "test-audience",
    accessTokenTtlSeconds: 900,
    refreshTokenTtlDays: 30,
    authRateLimitPerMinute: 1000,
    trustProxy: false,
    logLevel: "info",
    enableDocs: true,
    corsAllowedOrigins: [],
    ...over,
  };
}

export interface Harness {
  url: string;
  db: Database;
  dbPath: string;
  clock: FakeClock;
  config: Config;
  logs: string[];
  close(keepFiles?: boolean): void;
  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  get(path: string, headers?: Record<string, string>): Promise<Response>;
  login(sub: string): Promise<{ user: any; tokens: any; is_new_user: boolean }>;
}

export async function startApp(opts: {
  config?: Partial<Config>;
  clock?: FakeClock;
  dir?: string;
  verifier?: GoogleVerifier;
} = {}): Promise<Harness> {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), "auth-test-"));
  const dbPath = join(dir, "auth.sqlite");
  const config = testConfig(opts.config, dbPath);
  const db = openDatabase(dbPath);
  migrate(db);
  const clock = opts.clock ?? new FakeClock();
  const logs: string[] = [];
  const logger: Logger = createLogger("debug", (l) => logs.push(l));
  const app = createApp({ config, db, clock, logger, googleVerifier: opts.verifier ?? new FakeGoogleVerifier() });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/api/v1`;
  const h: Harness = {
    url,
    db,
    dbPath,
    clock,
    config,
    logs,
    close(keepFiles = false) {
      server.closeAllConnections?.();
      server.close();
      db.close();
      if (!keepFiles && !opts.dir) rmSync(dir, { recursive: true, force: true });
    },
    post: (path, body, headers = {}) =>
      fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
    get: (path, headers = {}) => fetch(url + path, { headers }),
    async login(sub) {
      const res = await h.post("/auth/google", { id_token: `sub:${sub}`, device_name: "test" });
      if (res.status !== 200) throw new Error(`login failed ${res.status}`);
      return ((await res.json()) as any).data;
    },
  };
  return h;
}

export const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
