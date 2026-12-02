/** Format failures without exposing credentials, query text, or stack traces. */
import { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
/** Carry a public, deliberately safe error message. */
export class AppError extends Error {
  /** Set an HTTP status and stable machine code. */
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
/** Convert known failures to the documented error envelope. */
export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  _next,
) => {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "The request could not be completed.";
  let fields: Record<string, string[]> | undefined;
  if (error instanceof AppError) {
    status = error.status;
    code = error.code;
    message = error.message;
  } else if (error instanceof ZodError) {
    status = 422;
    code = "VALIDATION_ERROR";
    message = "Check the submitted fields.";
    fields = error.flatten().fieldErrors as Record<string, string[]>;
  } else if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    status = 409;
    code = "CONFLICT";
    message = "A pending request already exists.";
  } else if (error instanceof SyntaxError && "body" in error) {
    status = 422;
    code = "INVALID_JSON";
    message = "Submit a valid JSON body.";
  } else if (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.too.large"
  ) {
    status = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "The request body is too large.";
  }
  if (status >= 500) {
    // Correlate failures without logging bodies, credentials, SQL, or stack traces.
    console.error(
      JSON.stringify({
        event: "request_failed",
        requestId: req.requestId,
        errorType: error instanceof Error ? error.name : "UnknownError",
        ...(error instanceof Prisma.PrismaClientKnownRequestError
          ? {
              databaseCode: error.code,
              ...(typeof error.meta?.code === "string" &&
              /^[0-9A-Z]{5}$/.test(error.meta.code)
                ? { sqlState: error.meta.code }
                : {}),
            }
          : {}),
      }),
    );
  }
  res.status(status).json({
    error: {
      code,
      message,
      ...(fields ? { fields } : {}),
      requestId: req.requestId,
    },
  });
};
