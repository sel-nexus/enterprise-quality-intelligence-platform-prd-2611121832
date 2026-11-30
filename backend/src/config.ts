/** Validate runtime configuration before connecting or listening. */
import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";
dotenv.config({ path: path.resolve(__dirname, "../.env") });
const env = z
  .object({
    DATABASE_URL: z.string().url(),
    DB_NAME: z.string().regex(/^[a-z][a-z0-9_]{2,62}$/),
    TEST_DB_NAME: z.string().regex(/^[a-z][a-z0-9_]{2,62}$/),
    PORT: z.coerce.number().int().min(1).max(65535),
    NODE_ENV: z.enum(["development", "test", "production"]),
    CORS_ORIGINS: z.string().min(1),
    COOKIE_SECURE: z.enum(["true", "false"]),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(86400),
    DEV_PASSWORD: z.string().min(12),
    SEED_ON_STARTUP: z.enum(["true", "false"]),
    AUTH_RATE_LIMIT: z.coerce.number().int().positive(),
  })
  .parse(process.env);
if (env.DB_NAME === env.TEST_DB_NAME)
  throw new Error("Test database must be isolated");
if (
  env.NODE_ENV === "production" &&
  (env.COOKIE_SECURE !== "true" || env.SEED_ON_STARTUP !== "false")
) {
  throw new Error(
    "Production requires secure cookies and disabled synthetic seeding",
  );
}
export const config = {
  ...env,
  origins: env.CORS_ORIGINS.split(",").map(
    (value) => new URL(value.trim()).origin,
  ),
  secureCookie: env.COOKIE_SECURE === "true",
  seedOnStartup: env.SEED_ON_STARTUP === "true",
};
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
