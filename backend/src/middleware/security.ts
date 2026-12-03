/** Guard browser mutations with explicit origins and authenticated CSRF proofs. */
import { Request, RequestHandler } from "express";
import { config } from "../config";
import { AppError } from "./errors";
import { checkCsrf, resolveSession } from "../features/identity/service";
/** Require CSRF for access intake when a valid session cookie accompanies it. */
export const optionalSessionCsrf: RequestHandler = async (req, _res, next) => {
  try {
    const token: unknown = req.cookies?.eqip_session;
    if (typeof token === "string") {
      const { actor } = await resolveSession(token);
      if (!checkCsrf(actor, req.get("x-csrf-token")))
        throw new AppError(
          403,
          "CSRF_DENIED",
          "Refresh your session before trying again.",
        );
    }
    next();
  } catch (error) {
    next(error);
  }
};
export const cookieOptions = {
  httpOnly: true,
  secure: config.secureCookie,
  sameSite: "lax" as const,
  path: "/api",
};
/** Allow explicit origins or the exact HTTPS same-origin supplied by the private routing proxy.
 * Host/protocol are routing context, never derived from the browser Origin header.
 */
export function isAllowedOrigin(req: Request, origin: string): boolean {
  if (!origin) return false;
  if (config.origins.includes(origin)) return true;
  if (config.NODE_ENV !== "production" || req.protocol !== "https") return false;
  try {
    const expected = new URL(`https://${req.get("host")}`);
    const supplied = new URL(origin);
    return !supplied.username && !supplied.password && supplied.origin === origin &&
      supplied.origin === expected.origin;
  } catch { return false; }
}
/** Reject unsafe requests from missing or untrusted origins, including login CSRF. */
export const requireOrigin: RequestHandler = (req, _res, next) => {
  if (!isAllowedOrigin(req, req.get("origin") ?? "")) {
    next(
      new AppError(403, "ORIGIN_DENIED", "The request origin is not allowed."),
    );
    return;
  }
  next();
};
/** Require a proof belonging to the authenticated server session. */
export const requireCsrf: RequestHandler = (req, _res, next) => {
  if (!req.actor || !checkCsrf(req.actor, req.get("x-csrf-token"))) {
    next(
      new AppError(
        403,
        "CSRF_DENIED",
        "Refresh your session before trying again.",
      ),
    );
    return;
  }
  next();
};
