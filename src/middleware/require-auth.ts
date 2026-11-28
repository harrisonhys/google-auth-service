import type { NextFunction, Request, Response } from "express";
import { AppError } from "../lib/errors.ts";
import type { AuthService } from "../modules/auth/auth.service.ts";

export function requireAuth(auth: AuthService) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const header = req.get("authorization");
    const match = header ? /^Bearer ([^\s]+)$/i.exec(header) : null;
    if (!match?.[1]) throw new AppError("UNAUTHENTICATED");
    const { userId, sessionId } = await auth.authenticate(match[1]);
    res.locals["userId"] = userId;
    res.locals["sessionId"] = sessionId;
    next();
  };
}
