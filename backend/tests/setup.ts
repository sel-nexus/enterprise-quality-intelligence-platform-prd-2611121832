/** Guard isolated PostgreSQL fixtures and preserve all application data. */
import { beforeAll, beforeEach, afterAll } from "vitest";
import { bootstrap } from "../src/db/bootstrap";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { seed } from "../prisma/seed";
if (
  config.NODE_ENV !== "test" ||
  config.TEST_DB_NAME === config.DB_NAME ||
  !config.TEST_DB_NAME.endsWith("_test")
)
  throw new Error("Unsafe test database configuration");
beforeAll(async () => {
  await bootstrap(config.TEST_DB_NAME);
  await seed();
});
beforeEach(async () => {
  // Audits are append-only; tests delete only their sessions and intake fixtures.
  // Retain history, but prevent abandoned execution jobs leaking into later fixture claims.
  await db.job.updateMany({ where: { status: { in: ["Queued", "Running"] } }, data: { status: "Failed", endedAt: new Date(), lastError: "Test fixture teardown" } });
  await db.session.deleteMany();
  await db.accessRequest.deleteMany();
  await db.user.updateMany({ data: { status: "Active" } });
});
afterAll(async () => {
  await db.$disconnect();
});
