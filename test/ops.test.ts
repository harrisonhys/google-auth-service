import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../src/db/connection.ts";
import { MIGRATIONS, isMigrated, migrate } from "../src/db/migrate.ts";
import { startApp } from "./helpers.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "auth-ops-"));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// cwd = folder sementara agar Bun tidak memuat .env milik developer ke proses uji.
const MAIN = resolve(import.meta.dir, "../src/cli/main.ts");
const cli = (args: string[], env: Record<string, string>) =>
  Bun.spawnSync(["bun", MAIN, ...args], {
    cwd: tmp(),
    env: {
      PATH: process.env["PATH"]!,
      GOOGLE_WEB_CLIENT_ID: "x.apps.googleusercontent.com",
      JWT_SECRET: "y".repeat(40),
      JWT_ISSUER: "i",
      JWT_AUDIENCE: "a",
      ...env,
    },
  });

describe("migrasi", () => {
  test("idempoten dan tercatat", () => {
    const db = openDatabase(":memory:");
    expect(isMigrated(db)).toBe(false);
    expect(migrate(db)).toEqual(MIGRATIONS.map((m) => m.version));
    expect(migrate(db)).toEqual([]);
    expect(isMigrated(db)).toBe(true);
    const pragma = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get();
    expect(pragma?.foreign_keys).toBe(1);
  });

  test("unique partial index: satu refresh token aktif per sesi", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    db.exec("INSERT INTO users VALUES ('u','s',NULL,0,NULL,NULL,'active',1,1,1)");
    db.exec("INSERT INTO sessions VALUES ('sid','u',NULL,1,2,NULL,NULL)");
    db.exec("INSERT INTO refresh_tokens VALUES ('r1','sid','h1',1,2,NULL)");
    expect(() => db.exec("INSERT INTO refresh_tokens VALUES ('r2','sid','h2',1,2,NULL)")).toThrow();
    db.exec("UPDATE refresh_tokens SET consumed_at=1 WHERE id='r1'");
    db.exec("INSERT INTO refresh_tokens VALUES ('r2','sid','h2',1,2,NULL)");
  });

  test("ON DELETE CASCADE user -> sesi -> token", () => {
    const db = openDatabase(":memory:");
    migrate(db);
    db.exec("INSERT INTO users VALUES ('u','s',NULL,0,NULL,NULL,'active',1,1,1)");
    db.exec("INSERT INTO sessions VALUES ('sid','u',NULL,1,2,NULL,NULL)");
    db.exec("INSERT INTO refresh_tokens VALUES ('r1','sid','h1',1,2,NULL)");
    db.exec("DELETE FROM users");
    expect(db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM refresh_tokens").get()?.c).toBe(0);
  });
});

describe("CLI", () => {
  test("AC-18 backup lalu verifikasi salinan", async () => {
    const dir = tmp();
    const h = await startApp({ dir });
    await h.login("a");
    await h.login("a");
    await h.login("b");
    const backups = join(dir, "backups");
    const res = cli(["backup"], { DATABASE_PATH: h.dbPath, BACKUP_DIR: backups });
    expect(res.exitCode).toBe(0);
    h.close(true);

    const files = readdirSync(backups);
    expect(files.length).toBe(1);
    const copy = new Database(join(backups, files[0]!), { readonly: true });
    const q = <T>(sql: string) => copy.query<T, []>(sql);
    expect(q<{ integrity_check: string }>("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
    expect(q<unknown>("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(q<{ c: number }>("SELECT COUNT(*) AS c FROM users").get()?.c).toBe(2);
    expect(q<{ c: number }>("SELECT COUNT(*) AS c FROM sessions").get()?.c).toBe(3);
    expect(q<{ c: number }>("SELECT COUNT(*) AS c FROM refresh_tokens").get()?.c).toBe(3);
    copy.close();
  });

  test("cleanup menghapus sesi > 7 hari setelah expires_at, sisanya tetap", () => {
    const dir = tmp();
    const dbPath = join(dir, "auth.sqlite");
    const db = openDatabase(dbPath);
    migrate(db);
    const now = Math.floor(Date.now() / 1000);
    db.exec(`INSERT INTO users VALUES ('u','s',NULL,0,NULL,NULL,'active',1,1,1)`);
    db.exec(`INSERT INTO sessions VALUES ('old','u',NULL,1,${now - 8 * 86400},NULL,NULL)`);
    db.exec(`INSERT INTO sessions VALUES ('recent','u',NULL,1,${now - 3 * 86400},NULL,NULL)`);
    db.exec(`INSERT INTO sessions VALUES ('active','u',NULL,1,${now + 86400},${now},'logout')`);
    db.exec(`INSERT INTO refresh_tokens VALUES ('r1','old','h1',1,2,NULL)`);
    db.close();
    const res = cli(["cleanup"], { DATABASE_PATH: dbPath });
    expect(res.exitCode).toBe(0);
    const check = new Database(dbPath, { readonly: true });
    const ids = check.query<{ id: string }, []>("SELECT id FROM sessions ORDER BY id").all().map((r) => r.id);
    expect(ids).toEqual(["active", "recent"]);
    expect(check.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM refresh_tokens").get()?.c).toBe(0);
    check.close();
  });

  test("startup gagal jelas bila konfigurasi tidak valid", () => {
    const res = Bun.spawnSync(["bun", MAIN, "serve"], { cwd: tmp(), env: { PATH: process.env["PATH"]! }, timeout: 10_000 });
    expect(res.exitCode).toBe(1);
    expect(res.stderr.toString()).toContain("Konfigurasi tidak valid");
  });

  test("subcommand tidak dikenal", () => {
    const res = cli(["bogus"], {});
    expect(res.exitCode).toBe(1);
  });
});
