/** Mount session-protected capacity reads and CSRF-protected writes. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireCsrf, requireOrigin } from "../../middleware/security";
import { handle } from "./controller";
/** Keep every capacity endpoint under the common security boundary. */
export function capacityRoutes() {
  const r = Router();
  r.get("/capacity/snapshots", requireAuth, handle("list"));
  r.get("/capacity/summary", requireAuth, handle("summary"));
  r.get("/capacity/forecast", requireAuth, handle("forecast"));
  r.get("/capacity/scenarios", requireAuth, handle("scenarios"));
  r.get("/capacity/scenarios/:id", requireAuth, handle("scenarioDetail"));
  r.post(
    "/capacity/snapshots",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("create"),
  );
  r.post(
    "/capacity/scenarios",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("createScenario"),
  );
  r.post(
    "/capacity/scenarios/:id/evaluate",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("evaluate"),
  );
  return r;
}
