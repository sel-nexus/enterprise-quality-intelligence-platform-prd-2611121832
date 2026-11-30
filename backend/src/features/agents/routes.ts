/** Mount governed agents using existing session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireCsrf, requireOrigin } from "../../middleware/security";
import { handle } from "./controller";
/** Protect every read and mutation; retain version-relative transport paths. */
export function agentsRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/agents", handle("agents"));
  router.get("/agents/:id", handle("detail"));
  router.post("/agents", requireOrigin, requireCsrf, handle("create"));
  router.patch("/agents/:id", requireOrigin, requireCsrf, handle("patch"));
  router.get("/prompts", handle("prompts"));
  router.post("/prompts", requireOrigin, requireCsrf, handle("createPrompt"));
  router.get("/agent-runs", handle("runs"));
  router.post("/agent-runs", requireOrigin, requireCsrf, handle("submit"));
  router.get("/agent-runs/:id", handle("runDetail"));
  router.get("/recommendations", handle("recommendations"));
  router.post(
    "/recommendations/:id/review",
    requireOrigin,
    requireCsrf,
    handle("review"),
  );
  return router;
}
