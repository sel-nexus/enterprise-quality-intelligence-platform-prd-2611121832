/** Dispatch only declared release transport operations with centralized safe errors. */
import { RequestHandler } from "express";
import * as service from "./service";
type Operation =
  | "list"
  | "create"
  | "detail"
  | "patch"
  | "evaluate"
  | "gates"
  | "gateCreate"
  | "gatePatch";
/** Resolve validated service responses without business policy in transport. */
export function handle(operation: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      let result;
      switch (operation) {
        case "list":
        case "gates":
          result = await service[operation](actor, req.query);
          break;
        case "create":
        case "gateCreate":
          result = await service[operation](actor, req.body, req.requestId);
          break;
        case "detail":
          result = await service.detail(actor, req.params.id);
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
        .status(
          operation === "create" || operation === "gateCreate" ? 201 : 200,
        )
        .json(result);
    } catch (error) {
      next(error);
    }
  };
}
