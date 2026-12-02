/** Exercise the complete seed against disposable PostgreSQL, without shared suite setup.
 * Notes: Run with node --import tsx tests/seed.runtime.regression.ts on an isolated DB.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

/** Verify startup atomicity, bounded latency tolerance, and preservation on rerun. */
async function main(): Promise<void> {
  if (!process.env.DB_NAME?.startsWith("eqip_seed_runtime_") || process.env.NODE_ENV !== "development")
    throw new Error("Dedicated disposable seed runtime database required");
  const schema = `seed_runtime_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1") throw new Error("Local PostgreSQL required");
  url.searchParams.set("schema", schema);
  process.env.DATABASE_URL = url.toString();
  const { config } = await import("../src/config");
  const { bootstrap } = await import("../src/db/bootstrap");
  const { db } = await import("../src/db/client");
  const { seed, seedFailureDetails, seedTransactionTimeoutMs } = await import("../prisma/seed");

  /** Recreate only this invocation's randomly named test schema. */
  async function fresh(): Promise<void> {
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await bootstrap();
  }
  /** Read every application table to detect partial commits or unexpected rerun writes. */
  async function rows(): Promise<Record<string, unknown[]>> {
    const tables = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = ${schema} AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations' ORDER BY table_name`;
    const result: Record<string, unknown[]> = {};
    for (const { table_name } of tables) {
      const table = table_name.replaceAll('"', '""');
      result[table_name] = await db.$queryRawUnsafe(`SELECT to_jsonb(t) AS row FROM "${schema}"."${table}" t ORDER BY to_jsonb(t)::text`);
    }
    return result;
  }
  try {
    await bootstrap();
    await test("diagnostics never include credentials, SQL or arbitrary error metadata", () => {
      const error = new Prisma.PrismaClientKnownRequestError("postgresql://secret:password@host SQL", {
        code: "P2028", clientVersion: Prisma.prismaVersion.client,
        meta: { error: "password=secret", connection: "postgresql://secret" },
      });
      assert.deepEqual(seedFailureDetails(error), { code: "P2028", meta: { reason: "Transaction closed or expired", timeoutMs: 30000 } });
      assert.deepEqual(seedFailureDetails(new Error("password=secret")), { code: "SEED_FAILED" });
      assert.equal(seedTransactionTimeoutMs, 30000);
    });
    await test("production guard rejects before writing", async () => {
      config.NODE_ENV = "production";
      try { await assert.rejects(seed(), /forbidden in production/); }
      finally { config.NODE_ENV = "development"; }
      for (const values of Object.values(await rows())) assert.equal(values.length, 0);
    });
    await test("late source error propagates and rolls back every bootstrap table", async () => {
      await db.$executeRawUnsafe(`CREATE FUNCTION seed_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.key = 'reporting-policy-installed' THEN RAISE EXCEPTION 'seed regression source failure' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER seed_reject BEFORE INSERT ON admin_settings FOR EACH ROW EXECUTE FUNCTION seed_reject()`);
      let rejected = false;
      try { await seed(); }
      catch (error) {
        rejected = true;
        assert.ok(error instanceof Prisma.PrismaClientUnknownRequestError);
        assert.match(error.message, /seed regression source failure/);
        console.log("Late source failure:", seedFailureDetails(error));
      }
      assert.equal(rejected, true);
      for (const values of Object.values(await rows())) assert.equal(values.length, 0);
      await fresh();
    });
    await test("full fresh development seed completes beyond the old five-second deadline", async () => {
      await db.$executeRawUnsafe(`CREATE FUNCTION seed_latency() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.008); RETURN NEW; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER seed_latency BEFORE INSERT ON role_permissions FOR EACH ROW EXECUTE FUNCTION seed_latency()`);
      const start = Date.now();
      await seed();
      const elapsedMs = Date.now() - start;
      console.log("Full development seed elapsedMs:", elapsedMs, "permissions:", await db.rolePermission.count());
      assert.ok(elapsedMs > 5000);
      assert.equal(await db.role.count(), 25);
      assert.equal(await db.application.count(), 2);
      assert.equal(await db.requirement.count(), 12);
      assert.equal(await db.story.count(), 48);
      assert.equal(await db.execution.count(), 28);
      assert.equal(await db.environment.count(), 10);
      assert.equal(await db.dataSet.count(), 10);
      assert.equal(await db.release.count(), 2);
      assert.equal(await db.deployment.count(), 2);
      assert.equal(await db.demand.count(), 5);
      assert.equal(await db.capacitySnapshot.count(), 5);
      assert.ok(await db.integration.count() > 0);
      assert.ok(await db.metricDefinition.count() > 0);
      assert.ok(await db.agent.count() > 0);
      assert.equal(await db.graphContext.count(), 6);
      assert.ok(await db.adminSetting.findUnique({ where: { kind_key: { kind: "reference-data", key: "reporting-policy-installed" } } }));
      await db.$executeRawUnsafe(`DROP TRIGGER seed_latency ON role_permissions`);
    });
    await test("full rerun preserves edited owned data and policy without duplicates", async () => {
      const user = await db.user.findUniqueOrThrow({ where: { email: "admin@eqip.example" } });
      await db.user.update({ where: { id: user.id }, data: { name: "Operator edited admin" } });
      await db.testCase.update({ where: { code: "EQIP-DEMO-CLAIMS-TEST" }, data: { name: "Operator edited test", version: 2 } });
      await db.application.update({ where: { code: "EQIP-DEMO-POLICY" }, data: { description: "Operator-owned description", version: 2 } });
      await db.rolePermission.delete({ where: { roleId_resource_permission: { roleId: user.roleId, resource: "admin", permission: "Configure" } } });
      const before = await rows();
      await seed();
      assert.deepEqual(await rows(), before);
    });
    await test("ordinary test-mode seed retains its no-demo-application guard", async () => {
      await fresh();
      config.NODE_ENV = "test";
      try { await seed(); assert.equal(await db.application.count(), 0); assert.equal(await db.role.count(), 25); }
      finally { config.NODE_ENV = "development"; }
    });
  } finally {
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.$disconnect();
  }
}
main().catch(() => { console.error("Seed runtime regression setup/cleanup failed"); process.exitCode = 1; });
