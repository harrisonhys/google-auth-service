import type { Database } from "bun:sqlite";
import express from "express";
import helmet from "helmet";
import type { Config } from "./config/env.ts";
import type { Clock } from "./lib/clock.ts";
import type { Logger } from "./lib/logger.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import { cors } from "./middleware/cors.ts";
import { noStore } from "./middleware/no-store.ts";
import { createAuthRateLimiter } from "./middleware/rate-limit.ts";
import { requestId } from "./middleware/request-id.ts";
import { requestLogger } from "./middleware/request-logger.ts";
import { authRoutes } from "./modules/auth/auth.routes.ts";
import { AuthService } from "./modules/auth/auth.service.ts";
import { TokenService } from "./modules/auth/token.service.ts";
import type { GoogleVerifier } from "./modules/google/google-verifier.ts";
import { docsRoutes } from "./modules/docs/docs.routes.ts";
import { healthRoutes } from "./modules/health/health.routes.ts";
import { SessionRepository } from "./modules/sessions/session.repository.ts";
import { UserRepository } from "./modules/users/user.repository.ts";

export interface AppDeps {
  config: Config;
  db: Database;
  googleVerifier: GoogleVerifier;
  clock: Clock;
  logger: Logger;
}

export function createApp(deps: AppDeps): express.Express {
  const { config, db, clock, logger } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);

  const auth = new AuthService({
    db,
    clock,
    logger,
    users: new UserRepository(db),
    sessions: new SessionRepository(db),
    tokens: new TokenService({
      secret: config.jwtSecret,
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
      accessTtlSeconds: config.accessTokenTtlSeconds,
    }),
    googleVerifier: deps.googleVerifier,
    accessTtlSeconds: config.accessTokenTtlSeconds,
    refreshTtlDays: config.refreshTokenTtlDays,
  });

  app.use(requestId);
  app.use(cors(config.corsAllowedOrigins));
  app.use(requestLogger(logger));
  app.use(helmet());
  app.use("/api/v1/auth", noStore);

  const limiter = createAuthRateLimiter(config.authRateLimitPerMinute, logger);
  const jsonParser = express.json({ limit: "32kb", strict: true });

  app.use("/api/v1/auth", authRoutes(auth, limiter, jsonParser));
  app.use("/api/v1/health", healthRoutes(db));
  if (config.enableDocs) app.use("/docs", docsRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
