import { createApp } from "../app.ts";
import { loadConfig } from "../config/env.ts";
import { openDatabase } from "../db/connection.ts";
import { migrate } from "../db/migrate.ts";
import { systemClock } from "../lib/clock.ts";
import { createLogger } from "../lib/logger.ts";
import { createGoogleVerifier } from "../modules/google/google-verifier.ts";
import { SessionRepository } from "../modules/sessions/session.repository.ts";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function loadOrExit() {
  try {
    return loadConfig();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

async function serve(): Promise<void> {
  const config = loadOrExit();
  const logger = createLogger(config.logLevel);
  let db: Database;
  try {
    db = openDatabase(config.databasePath);
    const ran = migrate(db);
    if (ran.length) logger.info("migrations_applied", { versions: ran });
  } catch (e) {
    return fail(`Startup gagal (database/migrasi): ${e instanceof Error ? e.message : String(e)}`);
  }
  const app = createApp({
    config,
    db,
    clock: systemClock,
    logger,
    googleVerifier: createGoogleVerifier({ clientIds: config.googleClientIds }),
  });
  const server = app.listen(config.port, () => logger.info("server_started", { port: config.port }));
  const shutdown = (sig: string) => {
    logger.info("server_stopping", { signal: sig });
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

function runMigrate(): void {
  const config = loadOrExit();
  const db = openDatabase(config.databasePath);
  const ran = migrate(db);
  console.log(ran.length ? `Diterapkan: ${ran.join(", ")}` : "Tidak ada migrasi baru");
  db.close();
}

function runBackup(): void {
  const config = loadOrExit();
  const dir = process.env["BACKUP_DIR"] ?? "./backups";
  mkdirSync(dir, { recursive: true });
  const db = openDatabase(config.databasePath);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  const target = join(dir, `auth-${stamp}.sqlite`);
  if (existsSync(target)) fail(`Backup sudah ada: ${target}`);
  // VACUUM INTO: salinan konsisten dari snapshot transaksi baca, aman saat WAL aktif.
  db.query("VACUUM INTO ?").run(target);
  db.close();
  const copy = new Database(target, { readonly: true });
  const check = copy.query<{ integrity_check: string }, []>("PRAGMA integrity_check").get();
  copy.close();
  if (check?.integrity_check !== "ok") fail(`integrity_check gagal pada ${target}`);
  const cutoff = Date.now() - 7 * 86400 * 1000;
  for (const f of readdirSync(dir)) {
    if (!/^auth-\d{8}-\d{6}\.sqlite$/.test(f)) continue;
    const p = join(dir, f);
    if (p !== target && statSync(p).mtimeMs < cutoff) unlinkSync(p);
  }
  console.log(`Backup selesai: ${target}`);
}

function runCleanup(): void {
  const config = loadOrExit();
  const db = openDatabase(config.databasePath);
  const cutoff = systemClock.nowSeconds() - 7 * 86400;
  const deleted = new SessionRepository(db).deleteExpiredBefore(cutoff);
  db.close();
  console.log(JSON.stringify({ event: "cleanup_done", sessions_deleted: deleted }));
}

async function runHealthcheck(): Promise<void> {
  const port = process.env["PORT"] ?? "3000";
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health/live`, { signal: AbortSignal.timeout(2500) });
    process.exit(res.ok ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

const cmd = process.argv[2] ?? "serve";
switch (cmd) {
  case "serve":
    await serve();
    break;
  case "migrate":
    runMigrate();
    break;
  case "backup":
    runBackup();
    break;
  case "cleanup":
    runCleanup();
    break;
  case "healthcheck":
    await runHealthcheck();
    break;
  default:
    fail(`Subcommand tidak dikenal: ${cmd}. Gunakan serve|migrate|backup|cleanup|healthcheck`);
}
