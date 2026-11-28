import { Router, type Response } from "express";
import { AppError } from "../../lib/errors.ts";
import { serializeUser } from "../../lib/serializers.ts";
import { requireAuth } from "../../middleware/require-auth.ts";
import { requireJson } from "../../middleware/require-json.ts";
import type { AuthService } from "./auth.service.ts";
import { googleLoginSchema, refreshTokenSchema } from "./auth.schemas.ts";

const ok = (res: Response, data: unknown) => {
  res.status(200).json({ data, request_id: res.locals["requestId"] });
};

export function authRoutes(
  auth: AuthService,
  rateLimiter: import("express").RequestHandler,
  jsonParser: import("express").RequestHandler,
): Router {
  const r = Router();
  const body = [rateLimiter, requireJson, jsonParser];

  r.post("/google", ...body, async (req, res) => {
    const parsed = googleLoginSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR");
    const { user, tokens, isNew } = await auth.loginWithGoogle(parsed.data.id_token, parsed.data.device_name);
    ok(res, { user: serializeUser(user), tokens, is_new_user: isNew });
  });

  r.post("/refresh", ...body, async (req, res) => {
    const parsed = refreshTokenSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR");
    const { tokens } = await auth.refresh(parsed.data.refresh_token);
    ok(res, { tokens });
  });

  r.post("/logout", ...body, (req, res) => {
    const parsed = refreshTokenSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError("VALIDATION_ERROR");
    auth.logout(parsed.data.refresh_token);
    res.status(204).end();
  });

  r.get("/me", requireAuth(auth), (_req, res) => {
    ok(res, { user: serializeUser(auth.getUser(res.locals["userId"] as string)) });
  });

  return r;
}
