/** Validate runtime configuration before connecting or listening. */
import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";
dotenv.config({ path: path.resolve(__dirname, "../.env") });
const runtimeSchema = z.object({
  DATABASE_URL: z.string().url(),
  DB_NAME: z.string().regex(/^[a-z][a-z0-9_]{2,62}$/),
  TEST_DB_NAME: z.string().default(""),
  PORT: z.coerce.number().int().min(1).max(65535),
  NODE_ENV: z.enum(["development", "test", "production"]),
  CORS_ORIGINS: z.string().default(""),
  COOKIE_SECURE: z.enum(["true", "false"]),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(86400),
  DEV_PASSWORD: z.string().default(""),
  SEED_ON_STARTUP: z.enum(["true", "false"]).default("false"),
  INITIALIZE_PRODUCTION: z.enum(["true", "false"]).default("false"),
  BOOTSTRAP_ADMIN_EMAIL: z.string().optional(),
  BOOTSTRAP_ADMIN_NAME: z.string().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  WORKER_POLL_MS: z.coerce.number().int().min(100).max(60000).default(1000),
  JOB_LEASE_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
  JOB_RETRY_MS: z.coerce.number().int().min(1).max(60000).default(1000),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  EXPORT_STORAGE_DIR: z.string().min(1).default("./private-exports"),
  EVIDENCE_HOSTS: z.string().default("simulation.example"),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive(),
});
/** Validate private bootstrap input without including submitted values in errors. */
export function validateBootstrapAdmin(input: {
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_NAME?: string;
  BOOTSTRAP_ADMIN_PASSWORD?: string;
}) {
  const result = z
    .object({
      BOOTSTRAP_ADMIN_EMAIL: z
        .string()
        .trim()
        .email()
        .max(254)
        .transform((value) => value.toLowerCase()),
      BOOTSTRAP_ADMIN_NAME: z.string().trim().min(2).max(100),
      BOOTSTRAP_ADMIN_PASSWORD: z
        .string()
        .min(12)
        .max(128)
        .refine(
          (value) =>
            Buffer.byteLength(value, "utf8") <= 72 && value.trim().length >= 12,
        ),
    })
    .safeParse(input);
  if (!result.success)
    throw new Error(
      "Valid private bootstrap administrator credentials are required",
    );
  return result.data;
}
/** Exported for configuration checks; disabled bootstrap credentials are optional. */
export function parseRuntimeConfig(input: NodeJS.ProcessEnv) {
  // Production never opens the test datasource. Discard stale test-only bindings
  // before validation; retain strict isolation for every non-production mode.
  const env = runtimeSchema.parse(input.NODE_ENV === "production"
    ? { ...input, TEST_DB_NAME: "", DEV_PASSWORD: "" }
    : input);
  if (env.TEST_DB_NAME && !/^[a-z][a-z0-9_]{2,62}$/.test(env.TEST_DB_NAME))
    throw new Error("Invalid test database name");
  if (env.NODE_ENV === "test" && !env.TEST_DB_NAME)
    throw new Error("Test database is required");
  if (env.TEST_DB_NAME && env.DB_NAME === env.TEST_DB_NAME)
    throw new Error("Test database must be isolated");
  if (
    env.NODE_ENV === "production" &&
    (env.COOKIE_SECURE !== "true" || env.SEED_ON_STARTUP !== "false")
  )
    throw new Error(
      "Production requires secure cookies and disabled synthetic seeding",
    );
  if (env.SEED_ON_STARTUP === "true" && env.DEV_PASSWORD.length < 12)
    throw new Error(
      "Synthetic seeding requires an explicit development password",
    );
  if (env.INITIALIZE_PRODUCTION === "true") {
    if (env.NODE_ENV !== "production")
      throw new Error("Production initialization requires production mode");
    validateBootstrapAdmin(env);
  }
  if (env.NODE_ENV === "production" && env.CORS_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean).some((value) => new URL(value.trim()).protocol !== "https:"))
    throw new Error("Production browser origins must use HTTPS");
  return {
    ...env,
    origins: env.CORS_ORIGINS.split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => new URL(value).origin),
    secureCookie: env.COOKIE_SECURE === "true",
    seedOnStartup: env.SEED_ON_STARTUP === "true",
    initializeProduction: env.INITIALIZE_PRODUCTION === "true",
  };
}
export const config = parseRuntimeConfig(process.env);
/** Compose a database URL without exposing its credentials.
 * Args: name: Validated database name.
 * Returns: Connection string for the named database.
 */
export function databaseUrl(name: string): string {
  const url = new URL(config.DATABASE_URL);
  url.pathname = `/${name}`;
  url.searchParams.set("connection_limit", "5");
  return url.toString();
}
