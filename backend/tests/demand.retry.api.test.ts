/** Exercise demand retries against real PostgreSQL transactions. */
import { it, expect, vi, afterEach } from "vitest";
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
  const portfolio = await db.demandPortfolio.create({
    data: { segmentId: insuranceId, name: "Retry " + randomUUID() },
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

import request from "supertest";
import { createApp } from "../src/app";
const app = createApp();
it.each(["detail", "summary"])(
  "GET %s retries a real concurrent session update and returns scoped data",
  async (endpoint) => {
    const f = await fixture();
    const original = r.sessionActor;
    let calls = 0;
    const failures: unknown[] = [];
    vi.spyOn(r, "sessionActor").mockImplementation(async (tx, actor) => {
      calls++;
      if (calls === 1) {
        const session = await tx.session.findUniqueOrThrow({
          where: { id: actor.sessionId },
        });
        await db.session.update({
          where: { id: session.id },
          data: { expiresAt: new Date(session.expiresAt.getTime() + 1000) },
        });
      }
      try {
        return await original(tx, actor);
      } catch (error) {
        failures.push(error);
        throw error;
      }
    });
    const path =
      endpoint === "detail"
        ? `/demands/${f.row.id}`
        : `/demand/summary?portfolioId=${f.row.portfolioId}`;
    const result = await request(app)
      .get("/api/v1" + path)
      .set("Cookie", `eqip_session=${f.user.token}`);
    expect(result.status).toBe(200);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      code: "P2010",
      meta: { code: "40001" },
    });
    expect(calls).toBe(2);
    if (endpoint === "detail")
      expect(result.body).toMatchObject({
        id: f.row.id,
        version: 1,
        estimatedFte: "2.25",
      });
    else expect(result.body.totalFte).toBe("2.25");
  },
);
it.each(["detail", "summary"])(
  "GET %s returns safe 409 after four real session conflicts",
  async (endpoint) => {
    const f = await fixture();
    const original = r.sessionActor;
    let calls = 0;
    vi.spyOn(r, "sessionActor").mockImplementation(async (tx, actor) => {
      calls++;
      const session = await tx.session.findUniqueOrThrow({
        where: { id: actor.sessionId },
      });
      await db.session.update({
        where: { id: session.id },
        data: { expiresAt: new Date(session.expiresAt.getTime() + 1000) },
      });
      return original(tx, actor);
    });
    const path =
      endpoint === "detail" ? `/demands/${f.row.id}` : "/demand/summary";
    const result = await request(app)
      .get("/api/v1" + path)
      .set("Cookie", `eqip_session=${f.user.token}`);
    expect(result.status).toBe(409);
    expect(calls).toBe(4);
    expect(JSON.stringify(result.body)).not.toMatch(
      /P2010|40001|sessions|SELECT/,
    );
    expect(
      (await db.demand.findUniqueOrThrow({ where: { id: f.row.id } })).version,
    ).toBe(1);
  },
);
