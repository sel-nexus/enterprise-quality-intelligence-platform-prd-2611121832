/** Bind administration transport to explicit business operations. */
import { RequestHandler } from "express";
import * as service from "./service";
export type Operation =
  | "users"
  | "user"
  | "createUser"
  | "patchUser"
  | "roles"
  | "role"
  | "patchRole"
  | "requestDetail"
  | "requests"
  | "decide"
  | "audit"
  | "health"
  | "configuration"
  | "configurationDetail";
/** Forward failures to the shared safe error envelope. */
export function handle(op: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      let result;
      const a = req.actor!;
      switch (op) {
        case "users":
        case "requests":
        case "audit":
          result = await service[op](a, req.query);
          break;
        case "roles":
        case "health":
          result = await service[op](a);
          break;
        case "role": {
          result = (await service.roles(a)).items.find(
            (x) => x.id === req.params.id,
          );
          if (!result) {
            const { AppError } = await import("../../middleware/errors");
            throw new AppError(404, "NOT_FOUND", "Role not found.");
          }
          break;
        }
        case "configurationDetail":
          result = await service.configurationDetail(
            a,
            req.params.kind,
            req.params.id,
          );
          break;
        case "requestDetail":
          result = await service.requestDetail(a, req.params.id);
          break;
        case "user":
          result = await service.user(a, req.params.id);
          break;
        case "createUser":
          result = await service.createUser(a, req.body, req.requestId);
          break;
        case "configuration":
          result = await service.configuration(
            a,
            req.params.kind,
            req.method === "GET" ? req.query : req.body,
            req.method === "GET" ? undefined : req.requestId,
          );
          break;
        default:
          result = await service[op](a, req.params.id, req.body, req.requestId);
      }
      res
        .status(
          op === "createUser" ||
            (op === "configuration" && req.method === "POST")
            ? 201
            : 200,
        )
        .json(result);
    } catch (e) {
      next(e);
    }
  };
}
