/** Mount scoped administration behind opaque sessions and mutation CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle, Operation } from "./controller";
/** Register only the declared administration endpoints. */
export function adminRoutes() {
  const r = Router();
  const reads: [string, Operation][] = [
    ["/users", "users"],
    ["/users/:id", "user"],
    ["/roles", "roles"],
    ["/roles/:id", "role"],
    ["/configuration/:kind", "configuration"],
    ["/configuration/:kind/:id", "configurationDetail"],
    ["/audit", "audit"],
    ["/platform/health", "health"],
    ["/access-requests", "requests"],
    ["/access-requests/:id", "requestDetail"],
  ];
  for (const [path, op] of reads) r.get(path, requireAuth, handle(op));
  for (const [path, op] of [
    ["/users", "createUser"],
    ["/configuration/:kind", "configuration"],
    ["/access-requests/:id/decision", "decide"],
  ] as [string, Operation][])
    r.post(path, requireAuth, requireOrigin, requireCsrf, handle(op));
  for (const [path, op] of [
    ["/users/:id", "patchUser"],
    ["/roles/:id", "patchRole"],
  ] as [string, Operation][])
    r.patch(path, requireAuth, requireOrigin, requireCsrf, handle(op));
  return r;
}
