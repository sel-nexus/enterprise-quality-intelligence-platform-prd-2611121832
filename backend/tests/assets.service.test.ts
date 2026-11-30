/** Verify asset policy and real PostgreSQL state, including audited rollback and scope denial. */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId, seedAssets, syntheticAssetApps, syntheticAppMarker } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/assets/service";
import * as repo from "../src/features/assets/repository";
import { shapes, Kind } from "../src/features/assets/schema";
/** Resolve policy from a real persisted session. */
export async function actor(email = "admin@eqip.example") {
  const session = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return (await resolveSession(session.token)).actor;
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
describe("asset service PostgreSQL policy", () => {
  it.each(kinds)("reads %s detail outside pages and rejects missing/hidden scope", async (kind) => {
    const admin = await actor(); const { source, target } = await applications();
    const asset = await service.createAsset(admin, kind, input(kind, source.id, target.id, admin.userId), randomUUID());
    const page = await service.listAssets(admin, kind, { applicationId: source.id, page: "2", pageSize: "1" });
    expect(page.items).toEqual([]);
    expect(await service.getAsset(admin, kind, asset.id)).toMatchObject({ id: asset.id, kind, version: 1 });
    await expect(service.getAsset(admin, kind, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(service.getAsset({ ...admin, platformAdmin: false, permissions: [], scopes: [] }, kind, asset.id)).rejects.toMatchObject({ status: 403 });
  });
  it("seeds coherent owned assets idempotently without creating apps or touching unrelated fixtures", async () => {
    const admin = await actor();
    const before = await db.application.count();
    await db.$transaction(seedAssets);
    expect(await db.application.count()).toBe(before);
    // Reserve fixtures only in this test; ordinary test-mode seed never creates them.
    for (const app of syntheticAssetApps) await db.application.create({ data: { ...app, segmentId: insuranceId, description: syntheticAppMarker } });
    await db.$transaction(seedAssets);
    const snapshot = await service.listAssets(admin, "technologies", { applicationId: syntheticAssetApps[0].id });
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0].applicationIds).toEqual(expect.arrayContaining(syntheticAssetApps.map((a) => a.id)));
    await db.$transaction(seedAssets);
    expect(await service.listAssets(admin, "technologies", { applicationId: syntheticAssetApps[0].id })).toEqual(snapshot);
    expect((await service.listAssets(admin, "contacts", { applicationId: syntheticAssetApps[0].id })).total).toBe(1);
    expect((await service.listAssets(admin, "apis", { applicationId: syntheticAssetApps[0].id })).total).toBe(1);
    expect((await service.listAssets(admin, "dependencies", { applicationId: syntheticAssetApps[0].id })).total).toBe(1);
    // Clean only these reserved test-owned records, preserving append-only history and other fixtures.
    await db.applicationDependency.deleteMany({ where: { applicationId: syntheticAssetApps[0].id } });
    await db.apiService.deleteMany({ where: { applicationId: syntheticAssetApps[0].id } });
    await db.applicationTechnology.deleteMany({ where: { applicationId: { in: syntheticAssetApps.map((a) => a.id) } } });
    await db.applicationContact.deleteMany({ where: { applicationId: { in: syntheticAssetApps.map((a) => a.id) } } });
    await db.technology.delete({ where: { id: snapshot.items[0].id } });
    await db.contact.delete({ where: { email: "synthetic-assets@eqip.example" } });
    await db.application.deleteMany({ where: { id: { in: syntheticAssetApps.map((a) => a.id) } } });
  });
  it.each(kinds)(
    "persists, filters, edits and deletes %s with durable audits",
    async (kind) => {
      const admin = await actor();
      const { source, target } = await applications();
      const body = input(kind, source.id, target.id, admin.userId);
      const requestId = randomUUID();
      const row = await service.createAsset(admin, kind, body, requestId);
      expect(await repo.find(db, kind, row.id)).toMatchObject({
        id: row.id,
        version: 1,
      });
      const page = await service.listAssets(admin, kind, {
        applicationId: source.id,
        segmentId: insuranceId,
        pageSize: "1",
        sort: "updatedAt",
        direction: "desc",
        type:
          kind === "apis"
            ? "API"
            : kind === "dependencies"
              ? "Data"
              : undefined,
      });
      expect(page.total).toBe(1);
      expect(page.items[0].id).toBe(row.id);
      const changed =
        kind === "dependencies"
          ? { description: "Edited dependency" }
          : { name: "Edited asset" };
      await service.patchAsset(
        admin,
        kind,
        row.id,
        { kind, version: 1, ...changed },
        requestId,
      );
      expect(await repo.find(db, kind, row.id)).toMatchObject({
        ...changed,
        version: 2,
      });
      await expect(
        service.patchAsset(
          admin,
          kind,
          row.id,
          { kind, version: 1, ...changed },
          requestId,
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.deleteAsset(admin, kind, row.id, { version: 1 }, requestId),
      ).rejects.toMatchObject({ status: 409 });
      let version = 2;
      if (kind === "technologies" || kind === "contacts") {
        await expect(
          service.deleteAsset(admin, kind, row.id, { version }, requestId),
        ).rejects.toMatchObject({ status: 409 });
        await service.patchAsset(
          admin,
          kind,
          row.id,
          { kind, version, applicationIds: [] },
          requestId,
        );
        version++;
      }
      await service.deleteAsset(admin, kind, row.id, { version }, requestId);
      expect(await repo.find(db, kind, row.id)).toBeNull();
      expect(
        await db.auditEvent.count({ where: { requestId, entityId: row.id } }),
      ).toBe(kind === "technologies" || kind === "contacts" ? 4 : 3);
    },
  );
  it.each(kinds)(
    "rejects denied, missing, invalid and duplicate %s without new audit",
    async (kind) => {
      const admin = await actor();
      const reader = await actor("reader@eqip.example");
      const { source, target } = await applications();
      const body = input(kind, source.id, target.id, admin.userId);
      const id = randomUUID();
      await expect(
        service.createAsset(reader, kind, body, id),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        service.patchAsset(
          admin,
          kind,
          randomUUID(),
          {
            kind,
            version: 1,
            ...(kind === "dependencies"
              ? { description: "missing" }
              : { name: "Missing" }),
          },
          id,
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.deleteAsset(admin, kind, randomUUID(), { version: 1 }, id),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.createAsset(admin, kind, { ...body, extra: true }, id),
      ).rejects.toBeTruthy();
      const row = await service.createAsset(admin, kind, body, randomUUID());
      await expect(
        service.createAsset(admin, kind, body, id),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.patchAsset(
          reader,
          kind,
          row.id,
          {
            kind,
            version: 1,
            ...(kind === "dependencies"
              ? { description: "denied" }
              : { name: "Denied" }),
          },
          id,
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        service.deleteAsset(reader, kind, row.id, { version: 1 }, id),
      ).rejects.toMatchObject({ status: 403 });
      expect(await db.auditEvent.count({ where: { requestId: id } })).toBe(0);
      expect(await repo.find(db, kind, row.id)).toMatchObject({ version: 1 });
    },
  );
  it.each(kinds)(
    "filters foreign %s before totals and rejects cross-scope mutation",
    async (kind) => {
      const admin = await actor();
      const { source, target } = await applications(
        "10000000-0000-4000-8000-000000000002",
      );
      const body = input(kind, source.id, target.id, admin.userId);
      // Foreign API/contact owners must be explicitly assigned, so use the global
      // admin's additional test-only scope in the persisted user record.
      const role = await db.role.findUniqueOrThrow({
        where: { name: "Platform Administrator" },
      });
      await db.userScope.create({
        data: {
          userId: admin.userId,
          roleId: role.id,
          segmentId: source.segmentId,
          applicationId: source.id,
        },
      });
      const foreignBody =
        kind === "contacts" ? { ...body, userId: null } : body;
      const row = await service.createAsset(
        admin,
        kind,
        foreignBody,
        randomUUID(),
      );
      const reader = await actor("reader@eqip.example");
      const page = await service.listAssets(reader, kind, {
        applicationId: source.id,
      });
      expect(page.total).toBe(0);
      expect(page.items).toEqual([]);
      await expect(
        service.patchAsset(
          reader,
          kind,
          row.id,
          {
            kind,
            version: 1,
            ...(kind === "dependencies"
              ? { description: "denied" }
              : { name: "Denied" }),
          },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
  it("rejects cross-segment, missing application and inactive or unassigned user references", async () => {
    const admin = await actor();
    const { source, target } = await applications();
    const foreign = await applications("10000000-0000-4000-8000-000000000002");
    await expect(
      service.createAsset(
        admin,
        "dependencies",
        input("dependencies", source.id, foreign.source.id, admin.userId),
        "cross",
      ),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      service.createAsset(
        admin,
        "technologies",
        {
          ...input("technologies", source.id, target.id, admin.userId),
          applicationIds: [randomUUID()],
        },
        "missing",
      ),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      service.createAsset(
        admin,
        "apis",
        {
          ...input("apis", source.id, target.id, admin.userId),
          ownerId: randomUUID(),
        },
        "owner",
      ),
    ).rejects.toMatchObject({ status: 422 });
    await db.user.update({
      where: { id: admin.userId },
      data: { status: "Disabled" },
    });
    await expect(
      service.createAsset(
        admin,
        "contacts",
        input("contacts", source.id, target.id, admin.userId),
        "disabled",
      ),
    ).rejects.toMatchObject({ status: 422 });
    await db.user.update({
      where: { id: admin.userId },
      data: { status: "Active" },
    });
  });
  it("rejects self, indirect and edit cycles while preserving graph and audit", async () => {
    const admin = await actor();
    const { source, target } = await applications();
    const third = (await applications()).source;
    const edge = await service.createAsset(
      admin,
      "dependencies",
      input("dependencies", source.id, target.id, admin.userId),
      randomUUID(),
    );
    await service.createAsset(
      admin,
      "dependencies",
      input("dependencies", target.id, third.id, admin.userId),
      randomUUID(),
    );
    await expect(
      service.createAsset(
        admin,
        "dependencies",
        input("dependencies", source.id, source.id, admin.userId),
        "cycle",
      ),
    ).rejects.toMatchObject({ status: 409, code: "DEPENDENCY_CYCLE" });
    await expect(
      service.createAsset(
        admin,
        "dependencies",
        input("dependencies", third.id, source.id, admin.userId),
        "cycle",
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.patchAsset(
        admin,
        "dependencies",
        edge.id,
        { kind: "dependencies", version: 1, sourceApplicationId: third.id },
        "cycle",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await repo.find(db, "dependencies", edge.id)).toMatchObject({
      applicationId: source.id,
      dependencyId: target.id,
      version: 1,
    });
    expect(await db.auditEvent.count({ where: { requestId: "cycle" } })).toBe(
      0,
    );
  });
  it.each(kinds)(
    "rolls back %s when audit cannot reference its actor",
    async (kind) => {
      const admin = await actor();
      const { source, target } = await applications();
      const body = input(kind, source.id, target.id, admin.userId);
      const before = (
        await service.listAssets(admin, kind, { applicationId: source.id })
      ).total;
      const requestId = randomUUID();
      await expect(
        service.createAsset(
          { ...admin, userId: randomUUID() },
          kind,
          body,
          requestId,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await service.listAssets(admin, kind, { applicationId: source.id }))
          .total,
      ).toBe(before);
      expect(await db.auditEvent.count({ where: { requestId } })).toBe(0);
    },
  );
  it("requires all mapped application grants and global authority for unmapped records", async () => {
    const admin = await actor();
    const { source, target } = await applications();
    const row = await service.createAsset(
      admin,
      "technologies",
      {
        ...input("technologies", source.id, target.id, admin.userId),
        applicationIds: [source.id, target.id],
      },
      randomUUID(),
    );
    const scoped = {
      ...admin,
      platformAdmin: false,
      permissions: [],
      scopes: [
        {
          ...admin.scopes[0],
          applicationId: source.id,
          permissions: ["View", "Create", "Edit", "Delete"].map(
            (permission) => ({ resource: "applications", permission }),
          ),
        },
      ],
    };
    expect(
      (
        await service.listAssets(scoped, "technologies", {
          applicationId: source.id,
        })
      ).total,
    ).toBe(0);
    await expect(
      service.patchAsset(
        scoped,
        "technologies",
        row.id,
        { kind: "technologies", version: 1, name: "Hidden mapping" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createAsset(
        scoped,
        "technologies",
        {
          ...input("technologies", source.id, target.id, admin.userId),
          applicationIds: [],
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createAsset(
        scoped,
        "dependencies",
        input("dependencies", source.id, target.id, admin.userId),
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("enforces database FKs, uniqueness and check constraints directly", async () => {
    const admin = await actor();
    const { source, target } = await applications();
    const body = shapes.apis.parse(
      input("apis", source.id, target.id, admin.userId),
    );
    const { kind, ...data } = body;
    await expect(
      db.apiService.create({ data: { ...data, applicationId: randomUUID() } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      db.apiService.create({ data: { ...data, protocol: "Unsafe" } }),
    ).rejects.toBeTruthy();
    const row = await db.apiService.create({ data });
    await expect(db.apiService.create({ data })).rejects.toMatchObject({
      code: "P2002",
    });
    await expect(
      db.application.delete({ where: { id: source.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
    expect(
      await db.apiService.findUnique({ where: { id: row.id } }),
    ).toMatchObject(data);
  });
});
