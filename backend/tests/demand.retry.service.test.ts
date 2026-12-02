/** Exercise demand retries against real PostgreSQL transactions. */
import { it, expect, vi, afterEach } from "vitest";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as demand from "../src/features/demand/service";
import * as r from "../src/features/demand/repository";
afterEach(() => vi.restoreAllMocks());
/** Create one authenticated intake in the file-owned database schema. */
async function fixture() {
  const user = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(user.token)).actor;
  const portfolio = await db.demandPortfolio.findFirstOrThrow({
    where: { segmentId: insuranceId, name: "Insurance" },
  });
  const row = (await demand.create(
    actor,
    {
      initiativeName: "Retry " + randomUUID(),
      requestType: "Test Automation Request",
      segmentId: insuranceId,
      portfolioId: portfolio.id,
      applicationId: null,
      businessPriority: "High",
      riskLevel: "Medium",
      requestedDate: new Date().toISOString(),
      targetGoLiveDate: new Date(Date.now() + 86400000).toISOString(),
      estimatedFte: "2.25",
      expectedValue: "Coverage",
    },
    randomUUID(),
  ))!;
  return { user, actor, row };
}

it("reproduces the RepeatableRead snapshot/session FOR UPDATE SQL40001 cause", async () => {
  const f = await fixture();
  await expect(
    db.$transaction(
      async (tx) => {
        const session = await tx.session.findUniqueOrThrow({
          where: { id: f.actor.sessionId },
        });
        await db.session.update({
          where: { id: session.id },
          data: { expiresAt: new Date(session.expiresAt.getTime() + 1000) },
        });
        return r.sessionActor(tx, f.actor);
      },
      { isolationLevel: "RepeatableRead" },
    ),
  ).rejects.toMatchObject({ code: "P2010", meta: { code: "40001" } });
});
it.each(["lock", "write"])(
  "retries a real concurrent session-version %s with a fresh snapshot",
  async (mode) => {
    const f = await fixture();
    let attempts = 0;
    const observed: unknown[] = [];
    const result = await r.transaction(async (tx) => {
      attempts++;
      const session = await tx.session.findUniqueOrThrow({
        where: { id: f.actor.sessionId },
      });
      expect(
        (
          await tx.$queryRaw<
            { transaction_isolation: string }[]
          >`SHOW transaction_isolation`
        )[0].transaction_isolation,
      ).toBe("serializable");
      if (attempts === 1)
        await db.session.update({
          where: { id: session.id },
          data: { expiresAt: new Date(session.expiresAt.getTime() + 1000) },
        });
      try {
        if (mode === "write")
          await tx.session.update({
            where: { id: session.id },
            data: { expiresAt: new Date(session.expiresAt.getTime() + 1000) },
          });
        return await r.sessionActor(tx, f.actor);
      } catch (error) {
        observed.push(error);
        throw error;
      }
    }, f.actor);
    expect(result.userId).toBe(f.actor.userId);
    expect(attempts).toBe(2);
    expect(observed[0]).toMatchObject(
      mode === "lock"
        ? { code: "P2010", meta: { code: "40001" } }
        : { code: "P2034" },
    );
  },
);
it.each([false, true])(
  "rolls back complete demand/history/audit/outbox on serialization failure; exhaust=%s",
  async (exhaust) => {
    const f = await fixture();
    const requestId = randomUUID();
    const original = r.find;
    let calls = 0;
    // Fail the final detail read after demand, history, audit and outbox writes.
    vi.spyOn(r, "find").mockImplementation(async (tx, actor, id) => {
      calls++;
      if (calls % 2 === 0 && (exhaust || calls === 2))
        await tx.$executeRaw`DO $$ BEGIN RAISE EXCEPTION 'test serialization' USING ERRCODE = '40001'; END $$`;
      return original(tx, actor, id);
    });
    const operation = demand.patch(
      f.actor,
      f.row.id,
      { version: 1, notes: "Retried", reason: "Concurrent session" },
      requestId,
    );
    if (exhaust)
      await expect(operation).rejects.toMatchObject({
        status: 409,
        code: "CONFLICT",
      });
    else expect((await operation)!.version).toBe(2);
    expect(calls).toBe(exhaust ? 8 : 4);
    expect(
      (await db.demand.findUniqueOrThrow({ where: { id: f.row.id } })).version,
    ).toBe(exhaust ? 1 : 2);
    expect(
      await db.demandHistory.count({ where: { demandId: f.row.id } }),
    ).toBe(exhaust ? 1 : 2);
    expect(await db.auditEvent.count({ where: { requestId } })).toBe(
      exhaust ? 0 : 1,
    );
    expect(
      await db.notificationEvent.count({ where: { entityId: f.row.id } }),
    ).toBe(exhaust ? 1 : 2);
  },
);
it.each(["40001", "23505", "42601"])(
  "classifies raw SQL %s without blanket retries",
  async (sqlState) => {
    let attempts = 0;
    const operation = r.transaction(async (tx) => {
      attempts++;
      await tx.$executeRawUnsafe(
        `DO $$ BEGIN RAISE EXCEPTION 'test failure' USING ERRCODE = '${sqlState}'; END $$`,
      );
    });
    if (sqlState === "40001")
      await expect(operation).rejects.toMatchObject({ status: 409 });
    else
      await expect(operation).rejects.toMatchObject({
        code: "P2010",
        meta: { code: sqlState },
      });
    expect(attempts).toBe(sqlState === "40001" ? 4 : 1);
  },
);
it("does not retry authorization, validation, missing or stale-version failures", async () => {
  const f = await fixture();
  const original = r.sessionActor;
  const spy = vi.spyOn(r, "sessionActor").mockImplementation(original);
  await expect(
    demand.patch(
      f.actor,
      f.row.id,
      { version: 99, reason: "Stale", notes: "No" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockClear();
  await expect(demand.detail(f.actor, randomUUID())).rejects.toMatchObject({
    status: 404,
  });
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockClear();
  await expect(demand.summary(f.actor, { sort: "invalid" })).rejects.toThrow();
  expect(spy).not.toHaveBeenCalled();
  await db.session.update({
    where: { id: f.actor.sessionId },
    data: { revokedAt: new Date() },
  });
  await expect(demand.detail(f.actor, f.row.id)).rejects.toMatchObject({
    status: 401,
  });
  expect(spy).toHaveBeenCalledTimes(1);
});
it("recognizes only known Prisma serialization conflicts", () => {
  const known = (code: string, meta?: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError("failure", {
      code,
      meta,
      clientVersion: "6.19.0",
    });
  expect(r.retryableConflict(known("P2034"))).toBe(true);
  expect(r.retryableConflict(known("P2010", { code: "40001" }))).toBe(true);
  for (const error of [
    known("P2010"),
    known("P2010", { code: "23505" }),
    known("P2002"),
    { code: "P2034" },
    new Error("40001"),
  ])
    expect(r.retryableConflict(error)).toBe(false);
});
