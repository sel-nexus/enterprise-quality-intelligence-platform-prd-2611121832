/** Translate capacity HTTP requests and forward safe errors. */
import { RequestHandler } from "express";
import * as s from "./service";
import { projectResponse } from "./dto";
/** Delegate transport only; services own policy. */
export function handle(
  action:
    | "scenarioDetail"
    | "list"
    | "summary"
    | "forecast"
    | "scenarios"
    | "create"
    | "createScenario"
    | "evaluate",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const result =
        action === "scenarioDetail"
          ? await s.scenarioDetail(req.actor!, req.params.id)
          : action === "evaluate"
            ? await s.evaluate(
                req.actor!,
                req.params.id,
                req.body,
                req.requestId,
              )
            : action === "create" || action === "createScenario"
              ? await s[action](req.actor!, req.body, req.requestId)
              : await s[action](req.actor!, req.query);
      res
        .status(action === "create" || action === "createScenario" ? 201 : 200)
        .json(projectResponse(action, result));
    } catch (e) {
      next(e);
    }
  };
}
