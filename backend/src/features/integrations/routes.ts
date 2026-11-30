/** Mount protected catalog and own notification routes using existing security guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Compose REST endpoints without a second authentication boundary. */
export function integrationsRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/integrations", handle("list"));
  router.get("/integrations/:id", handle("detail"));
  router.get("/integrations/:id/history", handle("history"));
  router.patch(
    "/integrations/:id",
    requireOrigin,
    requireCsrf,
    handle("patch"),
  );
  router.post(
    "/integrations/:id/sync",
    requireOrigin,
    requireCsrf,
    handle("sync"),
  );
  router.get("/notifications", handle("notifications"));
  router.patch(
    "/notifications",
    requireOrigin,
    requireCsrf,
    handle("patchNotifications"),
  );
  router.get("/notification-preferences", handle("preferences"));
  router.patch(
    "/notification-preferences",
    requireOrigin,
    requireCsrf,
    handle("patchPreferences"),
  );
  return router;
}
