/** Bind schedule transport to validated services and standardized error forwarding. */
import { RequestHandler } from "express";
import * as service from "./service";
export type Operation =
  | "list"
  | "create"
  | "patch"
  | "remove"
  | "pause"
  | "resume"
  | "disable"
  | "run"
  | "summary";
/** Dispatch one allowlisted operation without exposing infrastructure errors. */
export function handle(operation: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      let data;
      switch (operation) {
        case "list":
          data = await service.list(actor, req.query);
          break;
        case "summary":
          data = await service.summary(actor, req.query);
          break;
        case "create":
          data = await service.create(actor, req.body, req.requestId);
          break;
        case "patch":
          data = await service.patch(
            actor,
            req.params.id,
            req.body,
            req.requestId,
          );
          break;
        case "remove":
          await service.remove(actor, req.params.id, req.body, req.requestId);
          res.status(204).end();
          return;
        default:
          data = await service.action(
            actor,
            req.params.id,
            operation,
            req.body,
            req.requestId,
          );
      }
      res
        .status(operation === "create" ? 201 : operation === "run" ? 202 : 200)
        .json(data);
    } catch (error) {
      next(error);
    }
  };
}
