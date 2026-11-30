/** Translate authenticated transport into explicit integration operations. */
import { RequestHandler } from "express";
import { z } from "zod";
import * as service from "./service";
export type Operation =
  | "list"
  | "detail"
  | "patch"
  | "sync"
  | "history"
  | "notifications"
  | "patchNotifications"
  | "preferences"
  | "patchPreferences";
/** Dispatch only known actions and forward safe validation or policy failures. */
export function handle(operation: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      let result;
      switch (operation) {
        case "list":
        case "notifications":
          result = await service[operation](a, req.query);
          break;
        case "preferences":
          z.object({}).strict().parse(req.query);
          result = await service.preferences(a);
          break;
        case "detail":
          z.object({}).strict().parse(req.query);
          result = await service.detail(a, req.params.id);
          break;
        case "history":
          result = await service.history(a, req.params.id, req.query);
          break;
        case "patchNotifications":
        case "patchPreferences":
          result = await service[operation](a, req.body, req.requestId);
          break;
        default:
          result = await service[operation](
            a,
            req.params.id,
            req.body,
            req.requestId,
          );
      }
      res.status(operation === "sync" ? 202 : 200).json(result);
    } catch (e) {
      next(e);
    }
  };
}
