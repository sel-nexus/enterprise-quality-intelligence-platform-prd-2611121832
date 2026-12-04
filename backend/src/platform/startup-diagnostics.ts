/** Startup logs contain only fixed stages, allowlisted codes and numeric exit status. */
export type StartupStage =
  | "connection"
  | "database-existence"
  | "database-provisioning"
  | "connection-close"
  | "migrate-deploy"
  | "production-initialization"
  | "development-seed"
  | "listener"
  | "worker-initialization"
  | "api-startup"
  | "worker-startup"
  | "database-bootstrap";

const postgresCodes = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  "28000",
  "28P01",
  "3D000",
  "3F000",
  "42501",
  "42P04",
  "42P01",
  "42703",
  "42710",
  "42601",
  "23502",
  "23503",
  "23505",
  "23514",
  "40001",
  "40P01",
  "53300",
  "53400",
  "55000",
  "55P03",
  "57014",
  "57P01",
  "57P02",
  "57P03",
  "58000",
  "58030",
  "53100",
  "53200",
]);
const networkCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "EADDRINUSE",
  "EACCES",
]);
type SafeDetails = { codes: string[]; migrationExitStatus?: number };
function allowedCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (/^P[0-9]{4}$/.test(value) ||
      postgresCodes.has(value) ||
      networkCodes.has(value))
  );
}
/** Never inspect message/stack/stdout; stderr is parsed only for migration codes. */
export function safeStartupDetails(
  error: unknown,
  stage: StartupStage,
): SafeDetails {
  const codes = new Set<string>();
  const seen = new Set<object>();
  let migrationExitStatus: number | undefined;
  function visit(value: unknown, depth: number): void {
    if (
      depth > 8 ||
      typeof value !== "object" ||
      value === null ||
      seen.has(value)
    )
      return;
    seen.add(value);
    const item = value as Record<string, unknown>;
    for (const key of ["code", "errorCode"]) {
      if (allowedCode(item[key])) codes.add(item[key]);
    }
    if (stage === "migrate-deploy") {
      if (
        Number.isInteger(item.status) &&
        typeof item.status === "number" &&
        item.status >= 0 &&
        item.status <= 255
      ) {
        migrationExitStatus ??= item.status;
      }
      const stderr =
        typeof item.stderr === "string"
          ? item.stderr
          : Buffer.isBuffer(item.stderr)
            ? item.stderr.toString("utf8")
            : "";
      // Only exact code tokens, never any surrounding subprocess output.
      for (const match of stderr.matchAll(/\bP[0-9]{4}\b/g))
        codes.add(match[0]);
      for (const match of stderr.matchAll(
        /(?:SQLSTATE|Database error code):?\s*([A-Z0-9]{5})\b/g,
      )) {
        if (postgresCodes.has(match[1])) codes.add(match[1]);
      }
    }
    visit(item.cause, depth + 1);
    if (Array.isArray(item.errors))
      for (const nested of item.errors) visit(nested, depth + 1);
  }
  visit(error, 0);
  return {
    codes: [...codes].sort(),
    ...(migrationExitStatus === undefined ? {} : { migrationExitStatus }),
  };
}
/** Contains no raw cause or subprocess output, even when inspected by an outer catch. */
export class StartupStageError extends Error {
  readonly details: SafeDetails;
  constructor(
    readonly stage: StartupStage,
    error: unknown,
  ) {
    super("Startup stage failed");
    this.name = "StartupStageError";
    this.details = safeStartupDetails(error, stage);
  }
}
export function reportStartupFailure(
  error: unknown,
  fallback: StartupStage,
): void {
  const failure =
    error instanceof StartupStageError
      ? error
      : new StartupStageError(fallback, error);
  console.error(
    JSON.stringify({
      event: "startup",
      stage: failure.stage,
      status: "failed",
      code: failure.details.codes[0] ?? "UNKNOWN",
      ...failure.details,
    }),
  );
}
export async function startupStage<T>(
  stage: StartupStage,
  action: () => T | Promise<T>,
): Promise<T> {
  console.info(JSON.stringify({ event: "startup", stage, status: "started" }));
  try {
    const result = await action();
    console.info(
      JSON.stringify({ event: "startup", stage, status: "completed" }),
    );
    return result;
  } catch (error) {
    throw error instanceof StartupStageError
      ? error
      : new StartupStageError(stage, error);
  }
}
