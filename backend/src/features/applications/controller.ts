/** Forward typed transport requests to inventory policy and standardized errors. */
import { RequestHandler } from "express";
import { Actor } from "../../types/contracts";
import * as service from "./service";
type Operation = (
  actor: Actor,
  id: string,
  input: unknown,
  requestId: string,
) => Promise<unknown>;
/** Wrap asynchronous endpoints so every rejection reaches safe error middleware. */
function handle(
  operation: Operation,
  status = 200,
  input: "query" | "body" = "body",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const result = await operation(
        req.actor!,
        req.params.id,
        req[input],
        req.requestId,
      );
      if (status === 204) res.status(204).end();
      else res.status(status).json(result);
    } catch (error) {
      next(error);
    }
  };
}
export const listApplications = handle(
  (actor, _id, input) => service.listApplications(actor, input),
  200,
  "query",
);
export const getApplication = handle(service.getApplication);
export const createApplication = handle(
  (actor, _id, input, requestId) =>
    service.createApplication(actor, input, requestId),
  201,
);
export const patchApplication = handle(service.patchApplication);
export const deleteApplication = handle(service.deleteApplication, 204);
export const listSegments = handle(
  (actor, _id, input) => service.listSegments(actor, input),
  200,
  "query",
);
export const getSegment = handle(service.getSegment);
export const createSegment = handle(
  (actor, _id, input, requestId) =>
    service.createSegment(actor, input, requestId),
  201,
);
export const patchSegment = handle(service.patchSegment);
