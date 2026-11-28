import { rateLimit } from "express-rate-limit";
import type { Logger } from "../lib/logger.ts";
import { AppError } from "../lib/errors.ts";

/** Satu instance dipakai bersama oleh login/refresh/logout sehingga bucket-nya gabungan. */
export function createAuthRateLimiter(limitPerMinute: number, logger: Logger) {
  return rateLimit({
    windowMs: 60_000,
    limit: limitPerMinute,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => {
      const resetTime = (req as unknown as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfter = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : 60;
      res.setHeader("Retry-After", String(retryAfter));
      logger.warn("rate_limited", { request_id: res.locals["requestId"] });
      next(new AppError("RATE_LIMITED"));
    },
  });
}
