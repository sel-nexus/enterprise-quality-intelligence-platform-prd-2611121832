/** Protect schedule CRUD/actions and automation reads with existing browser security. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Mount only the approved scheduling endpoints. */
export function schedulingRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/schedules", handle("list"));
  router.get("/automation/summary", handle("summary"));
  router.post("/schedules", requireOrigin, requireCsrf, handle("create"));
  router.patch("/schedules/:id", requireOrigin, requireCsrf, handle("patch"));
  router.delete("/schedules/:id", requireOrigin, requireCsrf, handle("remove"));
  for (const operation of ["pause", "resume", "disable", "run"] as const)
    router.post(
      `/schedules/:id/${operation}`,
      requireOrigin,
      requireCsrf,
      handle(operation),
    );
  return router;
}
