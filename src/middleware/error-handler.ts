import type { NextFunction, Request, Response } from "express";
import { AppError, ERROR_CATALOG, type ErrorCode } from "../lib/errors.ts";
import type { Logger } from "../lib/logger.ts";

export function sendError(res: Response, code: ErrorCode): void {
  res.status(ERROR_CATALOG[code][0]).json({
    error: { code, message: ERROR_CATALOG[code][1] },
    request_id: res.locals["requestId"],
  });
}

function isSqliteBusy(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const msg = typeof e.message === "string" ? e.message : "";
  return /SQLITE_BUSY|SQLITE_LOCKED/.test(code) || /database is locked|database table is locked/i.test(msg);
}

export function notFoundHandler(_req: Request, res: Response): void {
  sendError(res, "NOT_FOUND");
}

export function errorHandler(logger: Logger) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    const requestId = res.locals["requestId"];
    let code: ErrorCode;
    if (err instanceof AppError) {
      code = err.code;
    } else if (typeof err === "object" && err !== null && (err as { type?: unknown }).type === "entity.too.large") {
      code = "PAYLOAD_TOO_LARGE";
    } else if (
      typeof err === "object" &&
      err !== null &&
      typeof (err as { type?: unknown }).type === "string" &&
      /^(entity\.parse\.failed|entity\.verify\.failed|request\.aborted|request\.size\.invalid|encoding\.unsupported|charset\.unsupported)$/.test(
        (err as { type: string }).type,
      )
    ) {
      code = "VALIDATION_ERROR";
    } else if (isSqliteBusy(err)) {
      code = "SERVICE_UNAVAILABLE";
    } else {
      code = "INTERNAL_ERROR";
    }
    if (code === "INTERNAL_ERROR" || code === "SERVICE_UNAVAILABLE") {
      // Stack dan pesan hanya ke log; tidak pernah ke client.
      logger.error("unhandled_error", {
        request_id: requestId,
        code,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });
    } else if (err instanceof AppError && err.cause) {
      logger.debug("app_error_cause", {
        request_id: requestId,
        code,
        cause: err.cause instanceof Error ? err.cause.message : String(err.cause),
      });
    }
    if (res.headersSent) return;
    sendError(res, code);
  };
}
