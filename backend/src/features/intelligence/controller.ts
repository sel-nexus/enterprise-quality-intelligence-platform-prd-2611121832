/** Translate intelligence operations through the shared error boundary. */
import { RequestHandler } from "express";
import * as service from "./service";
/** Dispatch validated service operations and preserve HTTP semantics. */
export function handle(
  op: "dashboard" | "definitions" | "configure" | "observe",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      const result =
        op === "dashboard"
          ? await service.dashboard(a, req.params.view, req.query)
          : op === "definitions"
            ? await service.definitions(a)
            : op === "configure"
              ? await service.configure(
                  a,
                  req.params.id,
                  req.body,
                  req.requestId,
                )
              : await service.observe(a, req.body, req.requestId);
      res.status(op === "observe" ? 201 : 200).json(result);
    } catch (e) {
      next(e);
    }
  };
}
