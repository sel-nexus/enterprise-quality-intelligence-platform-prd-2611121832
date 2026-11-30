/** Forward allowlisted metadata transport with safe error handling. */
import { RequestHandler } from "express";
import * as service from "./service";
export type Operation =
  | "list"
  | "create"
  | "detail"
  | "patch"
  | "requests"
  | "requestCreate"
  | "requestDetail"
  | "requestAction"
  | "provision"
  | "refresh"
  | "mask"
  | "retire";
/** Dispatch one explicit operation; never reflect arbitrary function names. */
export function handle(operation: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      let result;
      switch (operation) {
        case "list":
        case "requests":
          result = await service[operation](a, req.query);
          break;
        case "create":
        case "requestCreate":
          result = await service[operation](a, req.body, req.requestId);
          break;
        case "detail":
        case "requestDetail":
          result = await service[operation](a, req.params.id);
          break;
        case "patch":
        case "requestAction":
          result = await service[operation](
            a,
            req.params.id,
            req.body,
            req.requestId,
          );
          break;
        default:
          result = await service.action(
            a,
            req.params.id,
            operation,
            req.body,
            req.requestId,
          );
      }
      res
        .status(["create", "requestCreate"].includes(operation) ? 201 : 200)
        .json(result);
    } catch (e) {
      next(e);
    }
  };
}
