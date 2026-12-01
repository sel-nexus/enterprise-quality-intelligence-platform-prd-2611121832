/** Mount only the four authenticated reporting endpoints with mutation origin/CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireCsrf, requireOrigin } from "../../middleware/security";
import * as c from "./controller";
/** Compose feature transport without a second application or public file mount. */
export function reportingRoutes() {
  const r = Router();
  r.get("/reports/:category", requireAuth, c.reports);
  r.post("/exports", requireAuth, requireOrigin, requireCsrf, c.submit);
  r.get("/exports/:id", requireAuth, c.status);
  r.get("/exports/:id/download", requireAuth, c.download);
  return r;
}
