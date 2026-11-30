/** Protect resource endpoints with existing session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Mount environment inventory, detail, readiness and reservation workflows. */
export function environmentsRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/environments", handle("list"));
  router.get("/environments/:id", handle("detail"));
  router.get("/reservations", handle("reservations"));
  router.post("/environments", requireOrigin, requireCsrf, handle("create"));
  router.patch(
    "/environments/:id",
    requireOrigin,
    requireCsrf,
    handle("patch"),
  );
  router.post(
    "/environments/:id/validate",
    requireOrigin,
    requireCsrf,
    handle("readiness"),
  );
  router.post("/reservations", requireOrigin, requireCsrf, handle("reserve"));
  router.post(
    "/reservations/:id/cancel",
    requireOrigin,
    requireCsrf,
    handle("cancel"),
  );
  return router;
}
