/** Guard isolated PostgreSQL fixtures and preserve all application data. */
import { beforeAll, beforeEach, afterAll, expect } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";

// Setup runs for each file. A pool ID identifies a reused worker, not a file.
const testPath = expect.getState().testPath;
if (!testPath) throw new Error("Missing Vitest test file identity");
if (
  process.env.NODE_ENV !== "test" ||
  process.env.TEST_DB_NAME === process.env.DB_NAME ||
  !/^[a-z][a-z0-9_]{2,62}_test$/.test(process.env.TEST_DB_NAME ?? "")
)
  throw new Error("Unsafe test database configuration");
const schema = `vitest_${createHash("sha256").update(testPath).digest("hex").slice(0, 12)}_${randomUUID().replaceAll("-", "")}`;
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set("schema", schema);
process.env.DATABASE_URL = url.toString();

// Evaluate config and the singleton pool only after selecting this file's schema.
const { config, databaseUrl } = await import("../src/config");
const { bootstrap } = await import("../src/db/bootstrap");
const { db } = await import("../src/db/client");

if (
  config.NODE_ENV !== "test" ||
  config.TEST_DB_NAME === config.DB_NAME ||
  !config.TEST_DB_NAME.endsWith("_test")
)
  throw new Error("Unsafe test database configuration");
beforeAll(async () => {
  await bootstrap(config.TEST_DB_NAME);
  // Seed only the identity references needed by this feature; avoid the shared
  // whole-application seeder's unrelated five-second interactive transaction.
  const bcrypt = await import("bcryptjs");
  const role = await db.role.create({
    data: {
      name: "Read Only User",
      permissions: {
        create: { resource: "integrations", permission: "View" },
      },
    },
  });
  await db.segment.create({
    data: { id: "10000000-0000-4000-8000-000000000001", name: "Insurance" },
  });
  await db.user.create({
    data: {
      email: "reader@eqip.example",
      name: "Notification reader",
      status: "Active",
      passwordHash: await bcrypt.hash(config.DEV_PASSWORD, 12),
      roleId: role.id,
      scopes: {
        create: {
          segmentId: "10000000-0000-4000-8000-000000000001",
          roleId: role.id,
        },
      },
    },
  });
});
beforeEach(async () => {
  // Audits are append-only; tests delete only their sessions and intake fixtures.
  // Retain history, but prevent abandoned execution jobs leaking into later fixture claims.
  await db.job.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: {
      status: "Failed",
      endedAt: new Date(),
      lastError: "Test fixture teardown",
    },
  });
  await db.agentRun.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed", lastError: "Test fixture teardown" },
  });
  await db.reportExport.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed", lastError: "Test fixture teardown" },
  });
  await db.session.deleteMany();
  await db.accessRequest.deleteMany();
  await db.user.updateMany({ data: { status: "Active" } });
});
afterAll(async () => {
  await db.$disconnect();
  // Only this invocation's generated schema is disposable; never reset public/dev data.
  const client = new Client({
    connectionString: databaseUrl(config.TEST_DB_NAME),
  });
  try {
    await client.connect();
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await client.end();
  }
});
