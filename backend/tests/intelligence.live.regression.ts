/** Reproduce the default quality dashboard against the complete development seed. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { bootstrap } from "../src/db/bootstrap";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { seed } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { dashboard } from "../src/features/intelligence/service";

async function main() {
  assert.equal(config.NODE_ENV, "development");
  assert.equal(config.DB_NAME, "eqip_live_intelligence_test");
  await bootstrap();
  await seed();
  console.log("Populated sources", { applications: await db.application.count(), tests: await db.testCase.count(), executions: await db.execution.count(), releases: await db.release.count() });
  const auth = await login({ email: "reader@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  const actor = (await resolveSession(auth.token)).actor;
  const worker = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], { stdio: "inherit" });
  try {
    for (let i = 0; i < 100 && !(await db.workerHeartbeat.count()); i++) await setTimeout(50);
    assert.ok(await db.workerHeartbeat.count(), "Real worker must be active");
    const results = await Promise.all(Array.from({ length: 4 }, () => dashboard(actor, "quality", {})));
    for (const result of results) {
      assert.equal(result.applications.length, 2);
      assert.equal(result.metrics.find(x => x.key === "automated_test_count")?.value, "14.000000");
    }
    console.log("PASS concurrent default quality with active real worker");
  } finally {
    worker.kill("SIGTERM");
    await new Promise<void>(resolve => worker.once("exit", () => resolve()));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
