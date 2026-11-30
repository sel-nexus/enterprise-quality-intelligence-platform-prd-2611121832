/** Protect execution and evidence routes with real session, origin and CSRF checks. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Mount only this execution slice's functional endpoints. */
export function executionRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/hth/summary", handle("summary"));
  router.get("/executions", handle("list"));
  router.get("/executions/:id", handle("detail"));
  router.get("/evidence", handle("evidenceList"));
  router.post("/executions", requireOrigin, requireCsrf, handle("create"));
  router.post(
    "/executions/:id/rerun",
    requireOrigin,
    requireCsrf,
    handle("rerun"),
  );
  router.post(
    "/executions/:id/favorite",
    requireOrigin,
    requireCsrf,
    handle("favorite"),
  );
  router.patch(
    "/executions/:id/results/:resultId",
    requireOrigin,
    requireCsrf,
    handle("analysis"),
  );
  router.post("/evidence", requireOrigin, requireCsrf, handle("evidence"));
  return router;
}
