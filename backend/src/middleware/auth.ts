/** Resolve opaque cookie sessions without trusting client personas or role headers. */
import { RequestHandler } from "express";
import { resolveSession } from "../features/identity/service";
/** Attach current server-derived authorization; forward authentication failures. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const token: unknown = req.cookies?.eqip_session;
    req.sessionToken = typeof token === "string" ? token : undefined;
    req.actor = (await resolveSession(req.sessionToken)).actor;
    next();
  } catch (error) {
    next(error);
  }
};
