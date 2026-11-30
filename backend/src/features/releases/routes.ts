/** Protect every release endpoint with existing persisted sessions and mutation proofs. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Mount versioned release and fixed-rule gate workflows. */
export function releasesRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/releases", handle("list"));
  router.post("/releases", requireOrigin, requireCsrf, handle("create"));
  router.get("/releases/:id", handle("detail"));
  router.patch("/releases/:id", requireOrigin, requireCsrf, handle("patch"));
  router.post(
    "/releases/:id/evaluate",
    requireOrigin,
    requireCsrf,
    handle("evaluate"),
  );
  router.get("/gates", handle("gates"));
  router.post("/gates", requireOrigin, requireCsrf, handle("gateCreate"));
  router.patch("/gates/:id", requireOrigin, requireCsrf, handle("gatePatch"));
  return router;
}
