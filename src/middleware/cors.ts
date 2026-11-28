import type { NextFunction, Request, Response } from "express";

/**
 * CORS untuk klien web (Flutter Web). Hanya origin pada allowlist yang
 * mendapat header CORS. Token dikirim lewat header Authorization/body, bukan
 * cookie, jadi credentials tidak diaktifkan. Allowlist kosong = CORS mati.
 * Nilai "*" mengizinkan semua origin (dengan tanpa credentials ini tidak
 * membuka akses ke data pengguna tanpa token yang sah).
 */
export function cors(allowedOrigins: string[]) {
  const allowed = new Set(allowedOrigins);
  const anyOrigin = allowed.has("*");
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (!origin || allowed.size === 0) return next();

    res.vary("Origin");
    if (!anyOrigin && !allowed.has(origin)) return next();

    res.setHeader("Access-Control-Allow-Origin", anyOrigin ? "*" : origin);
    res.setHeader("Access-Control-Expose-Headers", "X-Request-Id, Retry-After");

    if (req.method === "OPTIONS" && req.headers["access-control-request-method"]) {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-Id");
      res.setHeader("Access-Control-Max-Age", "600");
      res.status(204).end();
      return;
    }
    next();
  };
}
