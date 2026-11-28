import type { Database } from "bun:sqlite";
// Ditanam ke binary saat `bun build --compile`; tidak dibaca dari disk saat runtime.
import init0001 from "./migrations/0001_init.sql" with { type: "text" };

export const MIGRATIONS: ReadonlyArray<{ version: string; sql: string }> = [
  { version: "0001_init", sql: init0001 },
];

function ensureTable(db: Database): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
}

/** Menjalankan migrasi yang belum diterapkan, masing-masing dalam satu transaksi. */
export function migrate(db: Database): string[] {
  ensureTable(db);
  const applied = new Set(
    db.query<{ version: string }, []>("SELECT version FROM schema_migrations").all().map((r) => r.version),
  );
  const ran: string[] = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.query("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
        m.version,
        Math.floor(Date.now() / 1000),
      );
    }).immediate();
    ran.push(m.version);
  }
  return ran;
}

export function isMigrated(db: Database): boolean {
  try {
    const rows = db
      .query<{ version: string }, []>("SELECT version FROM schema_migrations")
      .all();
    const applied = new Set(rows.map((r) => r.version));
    return MIGRATIONS.every((m) => applied.has(m.version));
  } catch {
    return false;
  }
}
