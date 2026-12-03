/** Verify reporting snapshot reads and retained authorization fences against real PostgreSQL. */
import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { Client } from "pg";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config, databaseUrl } from "../src/config";
import { createApp } from "../src/app";
import { login, resolveSession } from "../src/features/identity/service";
import { readTransaction } from "../src/features/reporting/repository";
import { read } from "../src/features/reporting/service";
import { Actor } from "../src/types/contracts";

const app = createApp();
let actor: Actor, cookie: string, appId: string;
beforeEach(async () => {
  const auth = await login({ email: "admin@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  actor = (await resolveSession(auth.token)).actor;
  const httpAuth = await request(app).post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email: "admin@eqip.example", password: config.DEV_PASSWORD });
  cookie = httpAuth.headers["set-cookie"][0];
  const segment = await db.segment.findUniqueOrThrow({ where: { name: "Insurance" } });
  appId = (await db.application.create({ data: { name: "Snapshot fixture", code: randomUUID(), segmentId: segment.id } })).id;
});

/** Expose a deterministic transaction barrier without a timing-only lock probe. */
function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

const page = () => request(app).get(`/api/v1/reports/application?applicationId=${appId}`).set("Cookie", cookie);

describe("reporting read snapshot", () => {
  it("finishes scoped HTTP metrics while advisory 9009 remains held, without export/audit changes", async () => {
    const before = await db.reportExport.findMany();
    const audits = await db.auditEvent.count();
    const locked = barrier(), unlock = barrier();
    const holder = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
      locked.release();
      await unlock.promise;
    }, { timeout: 10000 });
    try {
      await locked.promise;
      const response = await page().timeout({ deadline: 4000 });
      expect(response.status).toBe(200);
      expect(response.body.items.some((x: { id: string }) => x.id === appId)).toBe(true);
      expect(response.body.metrics.length).toBeGreaterThan(0);
      expect(await db.reportExport.findMany()).toEqual(before);
      expect(await db.auditEvent.count()).toBe(audits);
    } finally { unlock.release(); await holder; }
  });

  it("serves concurrent HTTP reads sharing a session without transaction errors", async () => {
    const responses = await Promise.all(Array.from({ length: 4 }, () => page()));
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body.metrics.length).toBeGreaterThan(0);
      expect(response.body.items.some((x: { id: string }) => x.id === appId)).toBe(true);
    }
  });

  it.each(["revoked", "expired"])("rejects a %s session even with a previously resolved actor", async (state) => {
    await db.session.update({ where: { id: actor.sessionId }, data: state === "revoked"
      ? { revokedAt: new Date() } : { createdAt: new Date(Date.now() - 2000), expiresAt: new Date(Date.now() - 1000) } });
    await expect(read(actor, "application", { applicationId: appId })).rejects.toMatchObject({ status: 401, code: "SESSION_REQUIRED" });
  });

  it("checks wall-clock expiry again after the read callback", async () => {
    await db.session.update({ where: { id: actor.sessionId }, data: { expiresAt: new Date(Date.now() + 500) } });
    await expect(readTransaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_sleep(0.7)`;
      return "must not escape";
    }, actor)).rejects.toMatchObject({ status: 401, code: "SESSION_REQUIRED" });
  });

  it("serializes revocation against the operation and rejects the next read", async () => {
    const entered = barrier(), finish = barrier();
    const connectionString = databaseUrl(config.TEST_DB_NAME);
    const revoker = new Client({ connectionString, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    let operation: Promise<string> | undefined;
    let revocation: ReturnType<Client["query"]> | undefined;
    let readPid!: number;
    try {
      await revoker.connect();
      const schema = new URL(connectionString).searchParams.get("schema")!;
      await revoker.query("SELECT set_config('search_path', $1, false)", [`"${schema.replaceAll('"', '""')}"`]);
      const revokerPid = (await revoker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      operation = readTransaction(async (tx) => {
        readPid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0].pid;
        entered.release();
        await finish.promise;
        return "authorized";
      }, actor);
      await entered.promise;
      const updateSql = "UPDATE sessions SET revoked_at = clock_timestamp() WHERE id = $1::uuid";
      revocation = revoker.query(updateSql, [actor.sessionId]);
      // Observe the actual UPDATE waiting on this read, not merely an unfinished promise.
      let blocked = false;
      const deadline = Date.now() + 3000;
      do {
        const activity = await db.$queryRaw<{ blocked: boolean }[]>`
          SELECT state = 'active' AND wait_event_type = 'Lock'
            AND ${readPid}::int = ANY(pg_blocking_pids(pid)) AS blocked
          FROM pg_stat_activity WHERE pid = ${revokerPid}::int AND query = ${updateSql}`;
        blocked = activity[0]?.blocked === true;
        if (!blocked) await new Promise((resolve) => setTimeout(resolve, 25));
      } while (!blocked && Date.now() < deadline);
      expect(blocked, "revocation UPDATE must wait on the reporting read transaction").toBe(true);
      finish.release();
      expect(await operation).toBe("authorized");
      expect((await revocation).rowCount).toBe(1);
      await expect(read(actor, "application", { applicationId: appId })).rejects.toMatchObject({ status: 401 });
    } finally {
      finish.release();
      try { await Promise.allSettled([operation, revocation]); }
      finally { await revoker.end(); }
    }
  });

  it("reloads source grants rather than trusting the presented actor", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const key = { roleId: user.roleId, resource: "applications", permission: "View" };
    const grant = await db.rolePermission.findUniqueOrThrow({ where: { roleId_resource_permission: key } });
    await db.rolePermission.delete({ where: { roleId_resource_permission: key } });
    try { await expect(read(actor, "application", { applicationId: appId })).rejects.toMatchObject({ status: 403 }); }
    finally { await db.rolePermission.create({ data: grant }); }
  });

  it("keeps source and authority queries in one repeatable snapshot", async () => {
    const original = await db.application.findUniqueOrThrow({ where: { id: appId } });
    try {
      await readTransaction(async (tx) => {
        expect((await tx.$queryRaw<{ transaction_isolation: string }[]>`SHOW transaction_isolation`)[0].transaction_isolation).toBe("repeatable read");
        expect((await tx.application.findUniqueOrThrow({ where: { id: appId } })).name).toBe(original.name);
        await db.application.update({ where: { id: appId }, data: { name: "Concurrent mapping snapshot" } });
        expect((await tx.application.findUniqueOrThrow({ where: { id: appId } })).name).toBe(original.name);
      }, actor);
    } finally { await db.application.update({ where: { id: appId }, data: { name: original.name } }); }
  });

  it.each(["40001", "40P01"])("retries the whole aborted callback for PostgreSQL %s", async (code) => {
    let attempts = 0;
    const result = await readTransaction(async (tx) => {
      attempts++;
      if (attempts === 1) {
        if (code === "40001") await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'test conflict' USING ERRCODE = '40001'; END $$`;
        else await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'test deadlock' USING ERRCODE = '40P01'; END $$`;
      }
      return tx.application.count();
    }, actor);
    expect(result).toBeGreaterThan(0);
    expect(attempts).toBe(2);
  });

  it.each(["P2034", "40001", "40P01"])("bounds repeated %s conflicts to four complete attempts", async (code) => {
    let attempts = 0;
    await expect(readTransaction(async (tx) => {
      attempts++;
      if (code === "P2034") throw new Prisma.PrismaClientKnownRequestError("Aborted transaction", { code, clientVersion: Prisma.prismaVersion.client });
      if (code === "40001") await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'conflict' USING ERRCODE = '40001'; END $$`;
      else await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'deadlock' USING ERRCODE = '40P01'; END $$`;
    }, actor)).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    expect(attempts).toBe(4);
  });

  it.each(["P2028", "P2010", "P2002"])("does not retry unrelated %s errors", async (code) => {
    let attempts = 0;
    const error = new Prisma.PrismaClientKnownRequestError("Not an aborted conflict", { code, clientVersion: Prisma.prismaVersion.client, meta: { code: "23505" } });
    const operation = readTransaction(async (tx) => { attempts++; await tx.application.count(); throw error; }, actor);
    if (code === "P2002") await expect(operation).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
    else await expect(operation).rejects.toBe(error);
    expect(attempts).toBe(1);
  });
});
