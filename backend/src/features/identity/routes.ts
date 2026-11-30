/** Mount the four identity operations and their security boundaries. */
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { config } from "../../config";
import { requireAuth } from "../../middleware/auth";
import {
  requireCsrf,
  requireOrigin,
  optionalSessionCsrf,
} from "../../middleware/security";
import * as controller from "./controller";
/** Create a router with an independent bounded authentication limiter. */
export function identityRoutes(): Router {
  const router = Router();
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.AUTH_RATE_LIMIT,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      res
        .status(429)
        .json({
          error: {
            code: "RATE_LIMITED",
            message: "Too many attempts. Try again later.",
            requestId: req.requestId,
          },
        });
    },
  });
  router.post("/auth/login", requireOrigin, limit, controller.login);
  router.get("/auth/me", requireAuth, controller.me);
  router.post(
    "/auth/logout",
    requireOrigin,
    requireAuth,
    requireCsrf,
    controller.logout,
  );
  router.post(
    "/access-requests",
    requireOrigin,
    limit,
    optionalSessionCsrf,
    controller.requestAccess,
  );
  return router;
}
