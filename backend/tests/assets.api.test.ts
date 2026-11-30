/** Exercise every asset endpoint against real sessions and PostgreSQL, without mocks. */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { Kind, shapes } from "../src/features/assets/schema";
import * as repo from "../src/features/assets/repository";
/** Authenticate with a cookie and origin/CSRF proofs for unsafe requests. */
async function session(email = "admin@eqip.example") {
  const app = createApp();
  const response = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(response.status).toBe(200);
  return {
    app,
    userId: response.body.user.id,
    call: (method: "get" | "post" | "patch" | "delete", path: string) =>
      request(app)
        [method]("/api/v1" + path)
        .set("Cookie", response.headers["set-cookie"][0])
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", response.body.csrfToken),
  };
}
/** Create unique application fixtures in the real database. */
export async function applications(segmentId = insuranceId) {
  const source = await db.application.create({
    data: { code: randomUUID(), name: "Asset source", segmentId },
  });
  const target = await db.application.create({
    data: { code: randomUUID(), name: "Asset target", segmentId },
  });
  return { source, target };
}
/** Build complete contracts with unique natural identifiers. */
export function input(
  kind: Kind,
  source: string,
  target: string,
  ownerId: string,
) {
  const name = `Asset ${randomUUID()}`;
  switch (kind) {
    case "apis":
      return {
        kind,
        name,
        code: randomUUID(),
        applicationId: source,
        type: "API",
        protocol: "REST",
        endpoint: "https://simulation.example/api",
        ownerId,
        status: "Active",
      };
    case "technologies":
      return {
        kind,
        name,
        releaseVersion: "1.0",
        category: "Framework",
        framework: "React",
        applicationIds: [source],
      };
    case "contacts":
      return {
        kind,
        name,
        role: "QE owner",
        email: `${randomUUID()}@eqip.example`,
        phone: "+1 555 0100",
        userId: ownerId,
        applicationIds: [source],
      };
    case "dependencies":
      return {
        kind,
        sourceApplicationId: source,
        targetApplicationId: target,
        type: "Data",
        criticality: "High",
        description: name,
      };
  }
}

const kinds: Kind[] = ["apis", "technologies", "contacts", "dependencies"];
describe("asset HTTP contracts", () => {
  it.each(kinds)(
    "serves happy, invalid, missing, denied, duplicate and version endpoints for %s",
    async (kind) => {
      const admin = await session();
      const { source, target } = await applications();
      const body = input(kind, source.id, target.id, admin.userId);
      const path = `/application-assets/${kind}`;
      expect((await request(admin.app).get(`/api/v1${path}`)).status).toBe(401);
      const created = await admin.call("post", path).send(body);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject(body);
      expect(created.body.passwordHash).toBeUndefined();
      const id = created.body.id;
      expect((await request(admin.app).get(`/api/v1${path}/${id}`)).status).toBe(401);
      const detail = await admin.call("get", `${path}/${id}`);
      expect(detail.status).toBe(200); expect(detail.body).toMatchObject(body);
      expect((await admin.call("get", `${path}/${randomUUID()}`)).status).toBe(404);
      expect((await admin.call("get", `${path}/invalid`)).status).toBe(422);
      expect((await admin.call("get", path + `?applicationId=${source.id}&page=2&pageSize=1`)).body.items).toEqual([]);
      expect((await admin.call("get", `${path}/${id}`)).body.id).toBe(id);
      expect(await repo.find(db, kind, id)).toMatchObject({ version: 1 });
      expect(
        await db.auditEvent.count({
          where: { entityId: id, action: "AssetCreated" },
        }),
      ).toBe(1);
      const page = await admin.call(
        "get",
        path +
          `?applicationId=${source.id}&segmentId=${insuranceId}&page=1&pageSize=1&sort=updatedAt&direction=desc`,
      );
      expect(page.status).toBe(200);
      expect(page.body.total).toBe(1);
      expect(page.body.items[0].id).toBe(id);
      expect((await admin.call("post", path).send(body)).status).toBe(409);
      expect(
        (await admin.call("post", path).send({ ...body, kind: "wrong" }))
          .status,
      ).toBe(422);
      const changed =
        kind === "dependencies"
          ? { description: "Edited via HTTP" }
          : { name: "Edited via HTTP" };
      const updated = await admin
        .call("patch", `${path}/${id}`)
        .send({ kind, version: 1, ...changed });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ ...changed, version: 2 });
      expect(await repo.find(db, kind, id)).toMatchObject({
        ...changed,
        version: 2,
      });
      expect(
        (
          await admin
            .call("patch", `${path}/${id}`)
            .send({ kind, version: 1, ...changed })
        ).status,
      ).toBe(409);
      expect(
        (await admin.call("patch", `${path}/${id}`).send({ kind, version: 2 }))
          .status,
      ).toBe(422);
      expect(
        (
          await admin
            .call("patch", `${path}/${randomUUID()}`)
            .send({ kind, version: 1, ...changed })
        ).status,
      ).toBe(404);
      expect(
        (
          await admin
            .call("delete", `${path}/${randomUUID()}`)
            .send({ version: 1 })
        ).status,
      ).toBe(404);
      expect(
        (await admin.call("delete", `${path}/${id}`).send({ version: "2" }))
          .status,
      ).toBe(422);
      expect(
        (await admin.call("delete", `${path}/${id}`).send({ version: 1 }))
          .status,
      ).toBe(409);
      const reader = await session("reader@eqip.example");
      expect(
        (await reader.call("get", path + `?applicationId=${source.id}`)).body
          .total,
      ).toBe(1);
      expect((await reader.call("post", path).send(body)).status).toBe(403);
      expect(
        (
          await reader
            .call("patch", `${path}/${id}`)
            .send({ kind, version: 2, ...changed })
        ).status,
      ).toBe(403);
      expect(
        (await reader.call("delete", `${path}/${id}`).send({ version: 2 }))
          .status,
      ).toBe(403);
      let version = 2;
      if (kind === "contacts" || kind === "technologies") {
        expect(
          (await admin.call("delete", `${path}/${id}`).send({ version }))
            .status,
        ).toBe(409);
        expect(
          (
            await admin
              .call("patch", `${path}/${id}`)
              .send({ kind, version, applicationIds: [] })
          ).status,
        ).toBe(200);
        version++;
      }
      expect(
        (await admin.call("delete", `${path}/${id}`).send({ version })).status,
      ).toBe(204);
      expect(await repo.find(db, kind, id)).toBeNull();
      expect(await db.auditEvent.count({ where: { entityId: id } })).toBe(
        version + 1,
      );
      expect(
        (await admin.call("delete", `${path}/${id}`).send({ version })).status,
      ).toBe(404);
    },
  );
  it.each(kinds)(
    "rejects every missing required field and malformed input for %s",
    async (kind) => {
      const admin = await session();
      const { source, target } = await applications();
      const body = input(kind, source.id, target.id, admin.userId);
      const path = `/application-assets/${kind}`;
      for (const field of Object.keys(body)) {
        const bad = { ...body } as Record<string, unknown>;
        delete bad[field];
        expect((await admin.call("post", path).send(bad)).status, field).toBe(
          422,
        );
      }
      for (const bad of [
        null,
        [],
        { ...body, extra: true },
        { ...body, kind: 3 },
        {
          ...body,
          ...(kind === "dependencies"
            ? { description: "<script>bad</script>" }
            : { name: "<script>bad</script>" }),
        },
      ])
        expect((await admin.call("post", path).send(bad)).status).toBe(422);
      expect((await admin.call("get", path + "?page=0")).status).toBe(422);
      expect((await admin.call("get", path + "?pageSize=101")).status).toBe(
        422,
      );
      expect((await admin.call("get", path + "?sort=unsafe")).status).toBe(422);
      expect(
        (
          await admin.call(
            "get",
            path + "?q=%27%3BDROP%20TABLE%20applications--",
          )
        ).body.total,
      ).toBe(0);
      expect(
        (
          await admin.call("post", path).send({
            ...body,
            ...(kind === "dependencies"
              ? { description: "x".repeat(17000) }
              : { name: "x".repeat(17000) }),
          })
        ).status,
      ).toBe(413);
    },
  );
  it("denies invalid kinds and tests relation, cycle, filter and CSRF boundaries", async () => {
    const admin = await session();
    const { source, target } = await applications();
    expect(
      (await admin.call("get", "/application-assets/unknown")).status,
    ).toBe(422);
    const edge = input("dependencies", source.id, target.id, admin.userId);
    expect(
      (await admin.call("post", "/application-assets/dependencies").send(edge))
        .status,
    ).toBe(201);
    expect(
      (
        await admin
          .call("post", "/application-assets/dependencies")
          .send(input("dependencies", target.id, source.id, admin.userId))
      ).status,
    ).toBe(409);
    expect(
      (
        await admin.call("post", "/application-assets/apis").send({
          ...input("apis", source.id, target.id, admin.userId),
          ownerId: randomUUID(),
        })
      ).status,
    ).toBe(422);
    expect(
      (await admin.call("get", "/application-assets/contacts?status=Active"))
        .status,
    ).toBe(422);
    expect(
      (
        await admin
          .call("post", "/application-assets/apis")
          .set("X-CSRF-Token", "wrong")
          .send(input("apis", source.id, target.id, admin.userId))
      ).status,
    ).toBe(403);
    expect(
      (
        await admin
          .call("post", "/application-assets/apis")
          .set("Origin", "https://untrusted.example")
          .send(input("apis", source.id, target.id, admin.userId))
      ).status,
    ).toBe(403);
  });
  it("uses persisted assets in application detail and restricts referenced deletes", async () => {
    const admin = await session();
    const { source, target } = await applications();
    const api = (
      await admin
        .call("post", "/application-assets/apis")
        .send(input("apis", source.id, target.id, admin.userId))
    ).body;
    const contact = (
      await admin
        .call("post", "/application-assets/contacts")
        .send(input("contacts", source.id, target.id, admin.userId))
    ).body;
    const tech = (
      await admin
        .call("post", "/application-assets/technologies")
        .send(input("technologies", source.id, target.id, admin.userId))
    ).body;
    const patched = await admin
      .call("patch", `/applications/${source.id}`)
      .send({
        version: 1,
        apiServiceRefs: [api.id],
        ownershipContacts: [contact.id],
        technologyRefs: [tech.id],
      });
    expect(patched.status).toBe(200);
    const detail = await admin.call("get", `/applications/${source.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.apiServices[0]).toMatchObject({
      id: api.id,
      name: api.name,
    });
    expect(detail.body.contacts[0].contact.id).toBe(contact.id);
    expect(detail.body.technologies[0].technology.id).toBe(tech.id);
    expect(detail.body.technologyRefs).toEqual([tech.id]);
    expect(
      (
        await admin
          .call("patch", `/applications/${source.id}`)
          .send({ version: 2, technologyRefs: [randomUUID()] })
      ).status,
    ).toBe(422);
    expect(
      (
        await admin
          .call("delete", `/application-assets/apis/${api.id}`)
          .send({ version: 1 })
      ).status,
    ).toBe(409);
    expect(
      (
        await admin
          .call("patch", `/application-assets/apis/${api.id}`)
          .send({ kind: "apis", version: 1, applicationId: target.id })
      ).status,
    ).toBe(409);
    expect(
      (
        await admin
          .call("patch", `/application-assets/contacts/${contact.id}`)
          .send({ kind: "contacts", version: 1, applicationIds: [] })
      ).status,
    ).toBe(409);
    expect(
      (
        await admin
          .call("patch", `/applications/${target.id}`)
          .send({ version: 1, apiServiceRefs: [api.id] })
      ).status,
    ).toBe(422);
    expect(
      (
        await admin
          .call("patch", `/applications/${source.id}`)
          .send({ version: 2, apiServiceRefs: [randomUUID()] })
      ).status,
    ).toBe(422);
    expect(
      (
        await admin
          .call("delete", `/applications/${source.id}`)
          .send({ version: 2 })
      ).status,
    ).toBe(409);
    expect(
      await db.application.findUnique({ where: { id: source.id } }),
    ).toMatchObject({
      version: 2,
      apiServiceRefs: [api.id],
      ownershipContacts: [contact.id],
    });
  });
});
