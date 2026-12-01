/** Exercise each reporting endpoint through actual cookie/CSRF HTTP and PostgreSQL authority changes. */
import { beforeEach, describe, it, expect } from "vitest";
import { db } from "../src/db/client";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as service from "../src/features/reporting/service";
import { Actor } from "../src/types/contracts";
import { randomUUID, createHash } from "node:crypto";
let actor: Actor, appId: string;
beforeEach(async () => {
  await db.reportExport.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed", leaseUntil: null, workerId: null },
  });
  actor = (
    await resolveSession(
      (
        await login(
          { email: "admin@eqip.example", password: config.DEV_PASSWORD },
          undefined,
          randomUUID(),
        )
      ).token,
    )
  ).actor;
  const segment = await db.segment.findUniqueOrThrow({
    where: { name: "Insurance" },
  });
  appId = (
    await db.application.create({
      data: {
        name: "Excluded narrative",
        code: "SSN 123-45-6789 " + randomUUID(),
        segmentId: segment.id,
      },
    })
  ).id;
});
import request from "supertest";
import { createApp } from "../src/app";
const app = createApp();
let cookie: string, csrf: string;
beforeEach(async () => {
  const auth = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email: "admin@eqip.example", password: config.DEV_PASSWORD });
  cookie = auth.headers["set-cookie"][0];
  csrf = auth.body.csrfToken;
});
function call(method: "get" | "post", url: string) {
  return request(app)
    [method]("/api/v1" + url)
    .set("Cookie", cookie)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", csrf);
}
describe("reporting API", () => {
  it("reads real scoped page, queues, checks status and downloads audited bytes", async () => {
    const report = await call(
      "get",
      "/reports/application?applicationId=" + appId,
    );
    expect(report.status).toBe(200);
    expect(report.body.items[0].code).toContain("[MASKED SSN]");
    const q = await call("post", "/exports").send({
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    expect(q.status).toBe(202);
    expect((await call("get", "/exports/" + q.body.id)).body.status).toBe(
      "Queued",
    );
    expect(
      (await call("get", "/exports/" + q.body.id + "/download")).status,
    ).toBe(409);
    await service.tick("api-worker");
    const done = await call("get", "/exports/" + q.body.id);
    expect(done.body.status).toBe("Completed");
    expect(JSON.stringify(done.body)).not.toMatch(/storage|https?:/);
    const file = await call("get", "/exports/" + q.body.id + "/download");
    expect(file.status).toBe(200);
    expect(file.headers["content-disposition"]).toContain("attachment");
    expect(file.text).toContain("MASKED EXPORT");
    expect(
      await db.auditEvent.count({
        where: { entityId: q.body.id, action: "ExportDownloaded" },
      }),
    ).toBe(1);
  });
  it.each([
    "/reports/application",
    "/exports/00000000-0000-4000-8000-000000000001",
    "/exports/00000000-0000-4000-8000-000000000001/download",
  ])("requires authentication %s", async (url) =>
    expect((await request(app).get("/api/v1" + url)).status).toBe(401),
  );
  it("requires auth and CSRF to queue without changing the DB", async () => {
    const count = await db.reportExport.count();
    expect((await request(app).post("/api/v1/exports").send({})).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .post("/api/v1/exports")
          .set("Cookie", cookie)
          .set("Origin", config.origins[0])
          .send({ category: "application", format: "csv" })
      ).status,
    ).toBe(403);
    expect(await db.reportExport.count()).toBe(count);
  });
  it.each([
    "/reports/unknown",
    "/reports/application?pageSize=101",
    "/reports/application?ownerId=other",
    "/reports/application?from=bad",
    "/reports/application?page=0",
    "/exports/bad",
    "/exports/bad/download",
    "/exports/%2e%2e%2fetc%2fpasswd/download",
  ])("rejects malformed query/path %s", async (url) =>
    expect((await call("get", url)).status).toBe(422),
  );
  it.each([
    { category: "bad", format: "csv" },
    { category: "application", format: "exe" },
    { category: "application", format: "csv", ownerId: "other" },
    {
      category: "application",
      format: "csv",
      filters: { from: "2030-01-02T00:00:00Z", to: "2030-01-01T00:00:00Z" },
    },
  ])("rejects invalid queue %j", async (body) =>
    expect((await call("post", "/exports").send(body)).status).toBe(422),
  );
  it("returns 404 for missing owned status/download", async () => {
    for (const suffix of ["", "/download"])
      expect(
        (await call("get", "/exports/" + randomUUID() + suffix)).status,
      ).toBe(404);
  });
  it("denies other owner's status and download even for administrator", async () => {
    const q = await call("post", "/exports").send({
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    const auth = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", config.origins[0])
      .send({ email: "reviewer@eqip.example", password: config.DEV_PASSWORD });
    cookie = auth.headers["set-cookie"][0];
    for (const suffix of ["", "/download"])
      expect((await call("get", "/exports/" + q.body.id + suffix)).status).toBe(
        404,
      );
  });
  it("rechecks export grant at generation, status and download", async () => {
    const q = await call("post", "/exports").send({
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    const user = await db.user.findUniqueOrThrow({
      where: { id: actor.userId },
    });
    const grant = await db.rolePermission.findFirstOrThrow({
      where: {
        roleId: user.roleId,
        resource: "reporting",
        permission: "Export",
      },
    });
    await db.rolePermission.delete({
      where: {
        roleId_resource_permission: {
          roleId: grant.roleId,
          resource: grant.resource,
          permission: grant.permission,
        },
      },
    });
    try {
      await service.tick("revoked");
      expect(
        (await db.reportExport.findUniqueOrThrow({ where: { id: q.body.id } }))
          .status,
      ).toBe("Failed");
      for (const suffix of ["", "/download"])
        expect(
          (await call("get", "/exports/" + q.body.id + suffix)).status,
        ).toBe(403);
      expect(
        (
          await call("post", "/exports").send({
            category: "application",
            format: "csv",
            filters: { applicationId: appId },
          })
        ).status,
      ).toBe(403);
    } finally {
      await db.rolePermission.create({ data: grant });
    }
  });
  it("filters dates and pages over persisted source data", async () => {
    const page = await call("get", "/reports/application?pageSize=1&page=2");
    expect(page.body.items).toHaveLength(1);
    expect(page.body.page).toBe(2);
    expect(
      (await call("get", "/reports/application?to=2000-01-01T00:00:00Z")).body
        .items,
    ).toEqual([]);
  });
  it("denies foreign scope and export to a readonly user", async () => {
    const auth = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", config.origins[0])
      .send({ email: "reader@eqip.example", password: config.DEV_PASSWORD });
    cookie = auth.headers["set-cookie"][0];
    csrf = auth.body.csrfToken;
    expect(
      (
        await call(
          "get",
          "/reports/application?segmentId=10000000-0000-4000-8000-000000000002",
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call("post", "/exports").send({
          category: "application",
          format: "csv",
          filters: { applicationId: appId },
        })
      ).status,
    ).toBe(403);
  });
});

it("independently denies adoption generation and completed download after original resource grant revocation", async () => {
  await db.usageEvent.create({ data: { userId: actor.userId, applicationId: appId, resource: "repository", action: "View", requestId: randomUUID() } });
  const completed = await service.submit(actor, { category: "adoption", format: "csv", filters: { applicationId: appId } });
  await service.tick("complete");
  expect((await service.status(actor, completed.id)).status).toBe("Completed");
  const queued = await service.submit(actor, { category: "adoption", format: "csv", filters: { applicationId: appId } });
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
  const key = { roleId: user.roleId, resource: "repository", permission: "View" };
  const grant = await db.rolePermission.findUniqueOrThrow({ where: { roleId_resource_permission: key } });
  await db.rolePermission.delete({ where: { roleId_resource_permission: key } });
  try {
    expect((await call("get", "/exports/" + completed.id + "/download")).status).toBe(403);
    await service.tick("revoked-source");
    expect((await db.reportExport.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe("Failed");
    expect((await call("get", "/reports/adoption?applicationId=" + appId)).status).toBe(403);
  } finally { await db.rolePermission.create({ data: grant }); }
});
