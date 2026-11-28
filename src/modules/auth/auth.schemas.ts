import { z } from "zod";
import { REFRESH_TOKEN_RE } from "./token.service.ts";

export const googleLoginSchema = z
  .object({
    id_token: z.string().min(1).max(16 * 1024),
    device_name: z
      .string()
      .max(100)
      .optional()
      .transform((v) => {
        const t = v?.trim();
        return t ? t : null;
      }),
  })
  .strict();

export const refreshTokenSchema = z
  .object({
    refresh_token: z.string().regex(REFRESH_TOKEN_RE),
  })
  .strict();
