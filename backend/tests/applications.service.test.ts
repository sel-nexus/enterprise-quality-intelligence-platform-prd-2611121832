/** Verify real PostgreSQL context integrity, isolation, writes and audited rollback. */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import * as service from "../src/features/applications/service";
import { login, resolveSession } from "../src/features/identity/service";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
/** Build a complete valid record without invented connected entities. */
export function record(overrides = {}) {
  return {
    code: randomUUID(),
    name: "Synthetic Inventory",
    description: "Synthetic test context",
    segmentId: insuranceId,
    productArea: "Claims",
    businessCapability: "Claims",
    businessOwnerId: null,
    technologyOwnerId: null,
    qeOwnerId: null,
    criticality: "High",
    tier: "Tier 1",
    lifecycleStage: "UAT",
    lifecycleStatus: "Active",
    technologyStack: ["React"],
    apiServiceRefs: [],
    dependencies: [],
    ownershipContacts: [],
    environmentRefs: [],
    testSuiteRefs: [],
    repositoryLink: null,
    pipelineLink: null,
    azureDevOpsProject: null,
    qtestProject: null,
    jiraAlignMapping: null,
    productionMonitoringLink: null,
    automationCoverage: 0,
    unitTestCoverage: 100,
    securityScanStatus: "NotAssessed",
    performanceTestStatus: "Pass",
    accessibilityTestStatus: "Warning",
    qualityScore: 69,
    applicationHealthScore: 100,
    ...overrides,
  };
}
/** Resolve actor from persisted synthetic login rather than trusting a test persona. */
async function actor(email = "admin@eqip.example") {
  const session = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return (await resolveSession(session.token)).actor;
}
describe("application service", () => {
  it("excludes partly hidden nested catalogs and refs without silently dropping persisted refs on edits", async () => {
    const admin = await actor();
    const source = await service.createApplication(admin, record(), randomUUID());
    const target = await service.createApplication(admin, record(), randomUUID());
    const tech = await db.technology.create({ data: { name: randomUUID(), releaseVersion: "1", category: "Tool", framework: "Synthetic", applications: { create: [source.id, target.id].map((applicationId) => ({ applicationId })) } } });
    const contact = await db.contact.create({ data: { name: "Shared contact", role: "QE", email: `${randomUUID()}@eqip.example`, phone: "+1 555 0100", applications: { create: [source.id, target.id].map((applicationId) => ({ applicationId })) } } });
    await service.patchApplication(admin, source.id, { version: 1, ownershipContacts: [contact.id], technologyRefs: [tech.id] }, randomUUID());
    const scoped = { ...admin, platformAdmin: false, permissions: [], scopes: [{ ...admin.scopes[0], applicationId: source.id, permissions: ["View", "Edit"].map((permission) => ({ resource: "applications", permission })) }] };
    for (const result of [await service.getApplication(scoped, source.id), (await service.listApplications(scoped, {})).items[0]]) {
      expect(result.contacts).toEqual([]); expect(result.technologies).toEqual([]);
      expect(result.ownershipContacts).toEqual([]); expect(result.technologyRefs).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(target.id);
      expect(JSON.stringify(result)).not.toContain(contact.id);
      expect(JSON.stringify(result)).not.toContain(tech.id);
    }
    await expect(service.patchApplication(scoped, source.id, { version: 2, name: "Unrelated edit" }, randomUUID())).rejects.toMatchObject({ status: 403 });
    expect((await db.application.findUniqueOrThrow({ where: { id: source.id } })).ownershipContacts).toEqual([contact.id]);
    expect(await db.applicationTechnology.count({ where: { applicationId: source.id, technologyId: tech.id } })).toBe(1);
    const full = await service.getApplication(admin, source.id);
    expect(full.contacts[0].contact.id).toBe(contact.id);
    expect(JSON.stringify(full.contacts)).not.toContain("applications");
    expect(JSON.stringify(full.technologies)).not.toContain("applications");
  });
  it("rolls back writes when transactional audit cannot reference the actor", async () => {
    const admin = await actor();
    const input = record();
    await expect(
      service.createApplication(
        { ...admin, userId: randomUUID() },
        input,
        "audit-failure",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.application.count({ where: { code: input.code } })).toBe(0);
    expect(
      await db.auditEvent.count({ where: { requestId: "audit-failure" } }),
    ).toBe(0);
  });
  it("persists full records, updates versions, computes signals and deletes with audit", async () => {
    const admin = await actor();
    const input = record();
    const row = await service.createApplication(admin, input, "service-create");
    expect(
      (await db.application.findUniqueOrThrow({ where: { id: row.id } }))
        .qualityScore,
    ).toBe(69);
    expect(await service.getApplication(admin, row.id)).toMatchObject(input);
    const page = await service.listApplications(admin, { q: input.code });
    expect(page.total).toBe(1);
    expect(page.insights.below70.count).toBe(1);
    expect(page.insights.orphaned.percentage).toBe(100);
    const changed = await service.patchApplication(
      admin,
      row.id,
      { name: "Changed inventory", version: 1 },
      "service-edit",
    );
    expect(changed.version).toBe(2);
    expect(
      (await db.application.findUniqueOrThrow({ where: { id: row.id } })).name,
    ).toBe("Changed inventory");
    await expect(
      service.patchApplication(
        admin,
        row.id,
        { name: "Stale", version: 1 },
        "stale",
      ),
    ).rejects.toMatchObject({ status: 409 });
    await service.deleteApplication(
      admin,
      row.id,
      { version: 2 },
      "service-delete",
    );
    expect(
      await db.application.findUnique({ where: { id: row.id } }),
    ).toBeNull();
    expect(await db.auditEvent.count({ where: { entityId: row.id } })).toBe(3);
  });
  it("isolates assigned scopes before totals and disallows reader writes", async () => {
    const admin = await actor();
    const reader = await actor("reader@eqip.example");
    const row = await service.createApplication(
      admin,
      record({ segmentId: "10000000-0000-4000-8000-000000000002" }),
      "foreign",
    );
    expect(
      (await service.listApplications(reader, { q: row.code })).total,
    ).toBe(0);
    await expect(service.getApplication(reader, row.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.createApplication(reader, record(), "denied"),
    ).rejects.toMatchObject({ status: 403 });
    await service.deleteApplication(admin, row.id, { version: 1 }, "cleanup");
  });
  it("checks dependencies, rejects cycles and restricts destructive deletion", async () => {
    const admin = await actor();
    const first = await service.createApplication(admin, record(), "first");
    const second = await service.createApplication(
      admin,
      record({ dependencies: [first.id] }),
      "second",
    );
    await expect(
      service.patchApplication(
        admin,
        first.id,
        { version: 1, dependencies: [second.id] },
        "cycle",
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.applicationDependency.count({
        where: { applicationId: first.id },
      }),
    ).toBe(0);
    await expect(
      service.deleteApplication(admin, first.id, { version: 1 }, "related"),
    ).rejects.toMatchObject({ status: 409 });
    await service.patchApplication(
      admin,
      second.id,
      { version: 1, dependencies: [] },
      "unlink",
    );
    await service.deleteApplication(
      admin,
      second.id,
      { version: 2 },
      "cleanup",
    );
    await service.deleteApplication(admin, first.id, { version: 1 }, "cleanup");
  });
  it("isolates application-only grants and hides dependency identifiers", async () => {
    const admin = await actor();
    const target = await service.createApplication(admin, record(), "target");
    const source = await service.createApplication(
      admin,
      record({ dependencies: [target.id] }),
      "source",
    );
    const restricted = {
      ...admin,
      platformAdmin: false,
      permissions: [],
      scopes: [
        {
          id: randomUUID(),
          segmentId: insuranceId,
          segmentName: "Insurance",
          applicationId: source.id,
          applicationName: source.name,
          role: "Vendor Partner",
          permissions: [{ resource: "applications", permission: "View" }],
        },
      ],
    };
    const page = await service.listApplications(restricted, {});
    expect(page.total).toBe(1);
    expect(page.items[0].dependencies).toEqual([]);
    expect(
      (await service.getApplication(restricted, source.id)).dependencies,
    ).toEqual([]);
    await expect(
      service.getApplication(restricted, target.id),
    ).rejects.toMatchObject({ status: 403 });
    await service.patchApplication(
      admin,
      source.id,
      { version: 1, dependencies: [] },
      "unlink",
    );
    await service.deleteApplication(
      admin,
      source.id,
      { version: 2 },
      "cleanup",
    );
    await service.deleteApplication(
      admin,
      target.id,
      { version: 1 },
      "cleanup",
    );
  });
  it.each([
    { qualityScore: 101 },
    { qualityScore: -1 },
    { unitTestCoverage: 1.5 },
    { repositoryLink: "javascript:alert(1)" },
    { apiServiceRefs: [randomUUID()] },
    { businessOwnerId: randomUUID() },
    { dependencies: [randomUUID()] },
    { lifecycleStatus: "Retired" },
  ])(
    "rejects invalid field or relationship %j without audit",
    async (override) => {
      const admin = await actor();
      const input = record(override);
      await expect(
        service.createApplication(admin, input, "invalid-record"),
      ).rejects.toBeTruthy();
      expect(await db.application.count({ where: { code: input.code } })).toBe(
        0,
      );
      expect(
        await db.auditEvent.count({ where: { requestId: "invalid-record" } }),
      ).toBe(0);
    },
  );
  it("supports segment create/detail/patch, duplicate and stale conflicts", async () => {
    const admin = await actor();
    const row = await service.createSegment(
      admin,
      { name: `Service ${randomUUID()}` },
      "segment",
    );
    expect(await service.getSegment(admin, row.id)).toMatchObject({
      name: row.name,
    });
    expect((await service.listSegments(admin, { q: row.name })).total).toBe(1);
    await expect(
      service.createSegment(admin, { name: row.name }, "duplicate"),
    ).rejects.toMatchObject({ status: 409 });
    const next = await service.patchSegment(
      admin,
      row.id,
      { name: row.name + " revised", version: 1 },
      "patch",
    );
    expect(next.version).toBe(2);
    expect(
      (await db.segment.findUniqueOrThrow({ where: { id: row.id } })).name,
    ).toBe(next.name);
    await expect(
      service.patchSegment(
        admin,
        row.id,
        { name: row.name, version: 1 },
        "stale",
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
});

it.each(["requirement","story","defect","snapshot"])("rejects segment moves with an isolated %s and preserves provenance/audit",async kind => {
 const admin=await actor();
 const app=await service.createApplication(admin,record(),randomUUID());
 const target=await db.segment.create({data:{name:randomUUID()}});
 const common={code:randomUUID(),name:"Retained cohort",description:"Synthetic",applicationId:app.id,ownerId:admin.userId,portfolio:"CTO",project:"Demo",squad:"Alpha",sprint:"Sprint 1",pi:1,synthetic:true};
 if(kind==="requirement") await db.requirement.create({data:{...common,status:"New",acceptanceCriteria:"Contract"}});
 if(kind==="story") await db.story.create({data:{...common,status:"New",acceptanceCriteria:"Contract",storyPoints:1,automationBacklog:false}});
 if(kind==="defect") await db.defect.create({data:{...common,status:"Open",severity:"High",resolution:""}});
 if(kind==="snapshot") await db.sprintSnapshot.create({data:{...common,status:"Captured",measuredAt:new Date(),source:"Measured synthetic cohort",inputs:{totalStories:0}}});
 const requestId=randomUUID();
 await expect(service.patchApplication(admin,app.id,{version:1,segmentId:target.id},requestId)).rejects.toMatchObject({status:409,code:"RELATED_RECORDS"});
 expect(await db.application.findUniqueOrThrow({where:{id:app.id}})).toMatchObject({version:1,segmentId:insuranceId});
 expect(await db.auditEvent.count({where:{requestId}})).toBe(0);
});
it("allows an unconnected application segment move",async()=>{
 const admin=await actor(); const app=await service.createApplication(admin,record(),randomUUID());
 const target=await db.segment.create({data:{name:randomUUID()}});
 expect(await service.patchApplication(admin,app.id,{version:1,segmentId:target.id},randomUUID())).toMatchObject({version:2,segmentId:target.id});
});

it("application environment KPI counts distinct actual mappings across all filtered rows and respects resource grants", async () => {
  const admin = await actor();
  const app = await service.createApplication(admin, record(), randomUUID());
  const env = await db.environment.create({ data: { code: randomUUID(), name: "KPI QA", type: "QA", segmentId: insuranceId, ownerId: admin.userId, availabilityStatus: "Available", healthStatus: "Healthy", activeUsers: 0, capacity: 5, dataRefreshStatus: "Current", applications: { create: { applicationId: app.id } } } });
  expect((await service.listApplications(admin, { applicationId: app.id })).kpis.environments).toBe(1);
  const noResources = { ...admin, permissions: admin.permissions.filter(p => p.resource !== "environments"), scopes: admin.scopes.map(s => ({ ...s, permissions: s.permissions.filter(p => p.resource !== "environments") })) };
  expect((await service.listApplications(noResources, { applicationId: app.id })).kpis.environments).toBe(0);
  expect((await service.getApplication(admin, app.id)).environmentRefs).toEqual([env.id]);
});


it("retains immutable audit and usage identities through deletion and rolls back audit failure", async () => {
  const admin = await actor();
  const app = await service.createApplication(admin, record(), randomUUID());
  const usage = await db.usageEvent.create({ data: { userId: admin.userId, applicationId: app.id, resource: "applications", action: "View", requestId: randomUUID() } });
  const history = await db.applicationHistoryContext.findUniqueOrThrow({ where: { id: app.id } });
  const before = await db.auditEvent.findMany({ where: { applicationId: app.id }, orderBy: { id: "asc" } });
  for (const [who, version, status] of [[admin, 2, 409], [{ ...admin, permissions: [], scopes: [], platformAdmin: false }, 1, 403], [{ ...admin, userId: randomUUID() }, 1, 409]] as const) {
    const requestId = randomUUID();
    await expect(service.deleteApplication(who, app.id, { version }, requestId)).rejects.toMatchObject({ status });
    expect(await db.application.findUnique({ where: { id: app.id } })).not.toBeNull();
    expect(await db.auditEvent.count({ where: { requestId } })).toBe(0);
    expect(await db.usageEvent.findUnique({ where: { id: usage.id } })).toEqual(usage);
  }
  const requestId = randomUUID();
  await service.deleteApplication(admin, app.id, { version: 1 }, requestId);
  expect(await db.application.findUnique({ where: { id: app.id } })).toBeNull();
  expect((await service.listApplications(admin, { applicationId: app.id })).total).toBe(0);
  await expect(service.getApplication(admin, app.id)).rejects.toMatchObject({ status: 404 });
  expect(await db.applicationHistoryContext.findUnique({ where: { id: app.id } })).toEqual(history);
  expect(await db.usageEvent.findUnique({ where: { id: usage.id } })).toEqual(usage);
  expect(await db.auditEvent.findMany({ where: { id: { in: before.map(x => x.id) } }, orderBy: { id: "asc" } })).toEqual(before);
  const deletion = await db.auditEvent.findFirstOrThrow({ where: { requestId } });
  expect(deletion).toMatchObject({ action: "ApplicationDeleted", applicationId: app.id, segmentId: app.segmentId, entityId: app.id, actorId: admin.userId });
  expect(await db.intelligenceUsageOutbox.count({ where: { sourceId: app.id, operation: "DELETE", auditId: deletion.id, actorId: admin.userId, requestId } })).toBe(1);
  await expect(db.auditEvent.update({ where: { id: deletion.id }, data: { action: "Tampered" } })).rejects.toThrow();
  await expect(db.auditEvent.delete({ where: { id: deletion.id } })).rejects.toThrow();
  await expect(db.usageEvent.update({ where: { id: usage.id }, data: { action: "Tampered" } })).rejects.toThrow();
  await expect(db.usageEvent.delete({ where: { id: usage.id } })).rejects.toThrow();
  await expect(db.applicationHistoryContext.update({ where: { id: app.id }, data: { name: "Tampered" } })).rejects.toThrow();
  await expect(db.applicationHistoryContext.delete({ where: { id: app.id } })).rejects.toThrow();
  await expect(db.usageEvent.create({ data: { userId: admin.userId, applicationId: app.id, resource: "applications", action: "View", requestId: randomUUID() } })).rejects.toThrow();
  await expect(db.auditEvent.create({ data: { action: "InvalidContext", applicationId: randomUUID(), requestId: randomUUID() } })).rejects.toThrow();
});
