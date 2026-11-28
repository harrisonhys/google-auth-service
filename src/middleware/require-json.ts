import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.ts";

export function requireJson(req: Request, _res: Response, next: NextFunction): void {
  if (!req.is("application/json")) throw new AppError("UNSUPPORTED_MEDIA_TYPE");
  next();
}
