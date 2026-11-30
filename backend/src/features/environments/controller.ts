/** Forward resource transport to policy services with safe error handling. */
import { RequestHandler } from "express";
import * as service from "./service";
type Operation =
  | "list"
  | "create"
  | "detail"
  | "patch"
  | "readiness"
  | "reservations"
  | "reserve"
  | "cancel";
/** Dispatch an allowlisted resource operation. */
export function handle(operation: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      let result;
      switch (operation) {
        case "list":
          result = await service.list(actor, req.query);
          break;
        case "detail":
          result = await service.detail(actor, req.params.id);
          break;
        case "reservations":
          result = await service.reservations(actor, req.query);
          break;
        case "create":
          result = await service.create(actor, req.body, req.requestId);
          break;
        case "reserve":
          result = await service.reserve(actor, req.body, req.requestId);
          break;
        default:
          result = await service[operation](
            actor,
            req.params.id,
            req.body,
            req.requestId,
          );
      }
      res
        .status(["create", "reserve"].includes(operation) ? 201 : 200)
        .json(result);
    } catch (e) {
      next(e);
    }
  };
}
