import { z } from "zod";

const int = (def: number) =>
  z.coerce.number().int().positive().default(def);

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: int(3000),
  DATABASE_PATH: z.string().min(1).default("./data/auth.sqlite"),
  GOOGLE_WEB_CLIENT_ID: z.string().min(1),
  JWT_SECRET: z.string().min(32, "JWT_SECRET minimal 32 karakter/byte"),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  ACCESS_TOKEN_TTL_SECONDS: int(900),
  REFRESH_TOKEN_TTL_DAYS: int(30),
  AUTH_RATE_LIMIT_PER_MINUTE: int(20),
  TRUST_PROXY: z.string().optional().default(""),
  ENABLE_DOCS: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["true", "false"]).optional()),
  CORS_ALLOWED_ORIGINS: z.string().optional().default(""),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export interface Config {
  nodeEnv: "development" | "production" | "test";
  port: number;
  databasePath: string;
  googleClientIds: string[];
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  authRateLimitPerMinute: number;
  trustProxy: boolean | number | string | string[];
  logLevel: "debug" | "info" | "warn" | "error";
  enableDocs: boolean;
  corsAllowedOrigins: string[];
}

function parseTrustProxy(raw: string, nodeEnv: string): Config["trustProxy"] {
  const v = raw.trim();
  if (v === "" || v === "false") return false;
  if (v === "true") {
    if (nodeEnv === "production") {
      throw new Error("TRUST_PROXY=true ditolak di production; gunakan jumlah hop, loopback, atau CIDR");
    }
    return true;
  }
  if (/^\d+$/.test(v)) return Number(v);
  return v.includes(",") ? v.split(",").map((s) => s.trim()) : v;
}

/** Melempar Error berisi pesan ringkas tanpa nilai secret. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`Konfigurasi tidak valid: ${issues}`);
  }
  const e = parsed.data;
  const googleClientIds = e.GOOGLE_WEB_CLIENT_ID.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (googleClientIds.length === 0) throw new Error("Konfigurasi tidak valid: GOOGLE_WEB_CLIENT_ID kosong");
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databasePath: e.DATABASE_PATH,
    googleClientIds,
    jwtSecret: e.JWT_SECRET,
    jwtIssuer: e.JWT_ISSUER,
    jwtAudience: e.JWT_AUDIENCE,
    accessTokenTtlSeconds: e.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
    authRateLimitPerMinute: e.AUTH_RATE_LIMIT_PER_MINUTE,
    trustProxy: parseTrustProxy(e.TRUST_PROXY, e.NODE_ENV),
    logLevel: e.LOG_LEVEL,
    corsAllowedOrigins: e.CORS_ALLOWED_ORIGINS.split(",")
      .map((o) => o.trim().replace(/\/+$/, ""))
      .filter(Boolean),
    // Default: aktif di luar production; di production harus dinyalakan eksplisit.
    enableDocs: e.ENABLE_DOCS ? e.ENABLE_DOCS === "true" : e.NODE_ENV !== "production",
  };
}
