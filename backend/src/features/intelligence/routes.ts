/** Mount scoped intelligence and CSRF-protected configuration endpoints. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireCsrf, requireOrigin } from "../../middleware/security";
import { handle } from "./controller";
/** Compose transport guards without duplicating metric policy. */
export function intelligenceRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/intelligence/:view", handle("dashboard"));
  router.get("/metrics/definitions", handle("definitions"));
  router.patch(
    "/metrics/definitions/:id",
    requireOrigin,
    requireCsrf,
    handle("configure"),
  );
  router.post(
    "/metrics/observations",
    requireOrigin,
    requireCsrf,
    handle("observe"),
  );
  return router;
}
