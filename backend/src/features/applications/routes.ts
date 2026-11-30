/** Mount authenticated segment and application CRUD with browser mutation protection. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import * as controller from "./controller";
/** Protect each inventory endpoint without altering unrelated identity routes. */
export function applicationsRoutes() {
  const router = Router();
  const guards = [requireAuth, requireOrigin, requireCsrf];
  router.get("/segments", requireAuth, controller.listSegments);
  router.post("/segments", ...guards, controller.createSegment);
  router.get("/segments/:id", requireAuth, controller.getSegment);
  router.patch("/segments/:id", ...guards, controller.patchSegment);
  router.get("/applications", requireAuth, controller.listApplications);
  router.post("/applications", ...guards, controller.createApplication);
  router.get("/applications/:id", requireAuth, controller.getApplication);
  router.patch("/applications/:id", ...guards, controller.patchApplication);
  router.delete("/applications/:id", ...guards, controller.deleteApplication);
  return router;
}
