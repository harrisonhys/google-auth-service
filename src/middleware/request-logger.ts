import type { NextFunction, Request, Response } from "express";
import type { Logger } from "../lib/logger.ts";

export function requestLogger(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = performance.now();
    res.on("finish", () => {
      logger.info("request", {
        request_id: res.locals["requestId"],
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - start),
        user_id: res.locals["userId"],
        session_id: res.locals["sessionId"],
      });
    });
    next();
  };
}
