import type { Database } from "bun:sqlite";
import { Router } from "express";
import { isMigrated } from "../../db/migrate.ts";

export function healthRoutes(db: Database): Router {
  const r = Router();
  r.get("/live", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  r.get("/ready", (_req, res) => {
    let ok = false;
    try {
      db.query("SELECT 1").get();
      ok = isMigrated(db);
    } catch {
      ok = false;
    }
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "unavailable" });
  });
  return r;
}
