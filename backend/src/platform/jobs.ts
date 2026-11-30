/** Claim PostgreSQL jobs with leased row locks and fenced completion; no process-local queue. */
import { Prisma, Job } from "@prisma/client";
import { db } from "../db/client";
import { config } from "../config";
import { audit } from "./audit";
import { completed } from "../features/scheduling/service";
import { AppError } from "../middleware/errors";
/** Enqueue within the execution creation transaction. */
export async function enqueue(
  tx: Prisma.TransactionClient,
  executionId: string,
  actorId: string,
) {
  return tx.job.create({
    data: { executionId, actorId, maxAttempts: config.JOB_MAX_ATTEMPTS },
  });
}
/** Claim one ready job, excluding rows held by competing workers. */
export async function claim(workerId: string): Promise<Job | null> {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM jobs WHERE (status='Queued' AND available_at<=now()) OR (status='Running' AND lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows.length) return null;
    const old = await tx.job.findUniqueOrThrow({ where: { id: rows[0].id } });
    if (old.attempts >= old.maxAttempts) {
      await tx.job.update({
        where: { id: old.id },
        data: {
          status: "Failed",
          endedAt: new Date(),
          lastError: "Worker lease expired; attempts exhausted",
        },
      });
      await tx.execution.update({
        where: { id: old.executionId },
        data: {
          status: "Failed",
          endTime: new Date(),
          failureReason: "Worker lease expired; attempts exhausted",
          version: { increment: 1 },
        },
      });
      await completed(tx,old.executionId,"Failed");
      await audit(tx, "JobFailed", old.id, old.actorId, old.executionId);
      return null;
    }
    const job = await tx.job.update({
      where: { id: old.id },
      data: {
        status: "Running",
        workerId,
        attempts: { increment: 1 },
        leaseUntil: new Date(Date.now() + config.JOB_LEASE_MS),
        startedAt: old.startedAt ?? new Date(),
        endedAt: null,
      },
    });
    await audit(tx, "JobClaimed", job.id, job.actorId, job.executionId);
    return job;
  });
}
/** Lock and verify lease ownership before any runner mutation. */
export async function fence(tx: Prisma.TransactionClient, job: Job) {
  await tx.$queryRaw`SELECT id FROM jobs WHERE id=${job.id}::uuid FOR UPDATE`;
  const current = await tx.job.findUniqueOrThrow({ where: { id: job.id } });
  if (
    current.status !== "Running" ||
    current.workerId !== job.workerId ||
    current.attempts !== job.attempts ||
    !current.leaseUntil ||
    current.leaseUntil.getTime() <= Date.now()
  )
    throw new AppError(409, "LEASE_LOST", "Worker lease lost");
}
/** Retry transient failures with bounded backoff; retain terminal failures and audit atomically. */
export async function fail(job: Job, message: string, permanent = false) {
  return db.$transaction(async (tx) => {
    await fence(tx, job);
    const retry = !permanent && job.attempts < job.maxAttempts;
    await tx.job.update({
      where: { id: job.id },
      data: {
        status: retry ? "Queued" : "Failed",
        availableAt: new Date(Date.now() + (job.retryDelayMs ?? config.JOB_RETRY_MS) * job.attempts),
        leaseUntil: null,
        workerId: null,
        lastError: message,
        endedAt: retry ? null : new Date(),
      },
    });
    await tx.execution.update({
      where: { id: job.executionId },
      data: {
        status: retry ? "Queued" : "Failed",
        failureReason: message,
        endTime: retry ? null : new Date(),
        version: { increment: 1 },
      },
    });
    if(!retry) await completed(tx,job.executionId,"Failed");
    await audit(
      tx,
      retry ? "JobRetryQueued" : "JobFailed",
      job.id,
      job.actorId,
      job.executionId,
    );
  });
}
/** Persist worker health independently of the API process. */
export async function heartbeat(id: string, status = "Running") {
  await db.workerHeartbeat.upsert({
    where: { id },
    create: { id, status, seenAt: new Date() },
    update: { status, seenAt: new Date() },
  });
}

/** Process managed simulation work before claiming execution jobs. */
export async function managedTick(workerId:string){const integrations=await import("../features/integrations/service");await integrations.scanDue();await integrations.collectWorkflowEvents();await integrations.deliver();return integrations.tick(workerId);}

/** Process a governed persisted inference claim without domain mutation. */
export async function agentsTick(workerId:string){const agents=await import("../features/agents/service");return agents.tick(workerId);}
