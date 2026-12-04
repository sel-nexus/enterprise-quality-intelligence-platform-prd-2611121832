import {processPending} from "./features/capacity/service";
/** Boot a real durable simulation worker and finish active work before shutdown. */
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { db } from "./db/client";
import { bootstrap } from "./db/bootstrap";
import { config } from "./config";
import {
  startupStage,
  reportStartupFailure,
} from "./platform/startup-diagnostics";
import { claim, heartbeat, managedTick, agentsTick } from "./platform/jobs";
import { scanDue } from "./features/scheduling/service";
import { run } from "./features/execution/service";
/** Process one durable claim, returning whether work was found. */
export async function tick(id: string) {
  await heartbeat(id);
  await scanDue();
  await processPending();
  if(await (await import("./features/reporting/service")).tick(id))return true;
  if(await managedTick(id))return true;
  if(await agentsTick(id))return true;
  const job = await claim(id);
  if (!job) return false;
  await run(job);
  return true;
}
/** Stop claiming after a signal, await active transactions, then close the pool. */
export async function boot() {
  await bootstrap();
  const id = randomUUID();
  await startupStage("worker-initialization", () => heartbeat(id));
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    while (!stopped) {
      try {
        await tick(id);
      } catch {
        console.error("Worker cycle failed; durable job remains recoverable.");
      }
      if (!stopped) await setTimeout(config.WORKER_POLL_MS);
    }
  } finally {
    await heartbeat(id, "Stopped");
    await db.$disconnect();
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
  }
}
if (require.main === module)
  boot().catch((error: unknown) => {
    reportStartupFailure(error, "worker-startup");
    process.exitCode = 1;
  });
