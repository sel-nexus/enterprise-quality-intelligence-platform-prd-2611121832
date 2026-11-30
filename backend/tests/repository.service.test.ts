/** Verify repository transitions and rollback against real PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { seed, seedRepository, syntheticAssetApps, syntheticAppMarker, insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/repository/service";
/** Resolve a real session and create isolated application input. */
async function fixture() {
  const session = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(session.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Repository fixture",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Coverage test",
    type: "ManualTestCase",
    testingType: "Functional",
    applicationId: app.id,
    ownerId: actor.userId,
    priority: "High",
    status: "Active",
    automationStatus: "Manual",
    framework: "",
    coverageArea: "Claims",
    portfolio: "CTO",
    project: "Claims",
    tags: [],
    evidenceRequirements: ["Screenshot"],
    linkedRequirementId: null,
    linkedStoryId: null,
    linkedReleaseId: null,
  };
  return { actor, app, input };
}
it("creates, edits, versions, clones and retires without losing snapshots", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const edited = await service.patchTest(
    actor,
    row.id,
    { version: 1, name: "Changed" },
    randomUUID(),
  );
  expect(edited.version).toBe(2);
  await expect(
    service.patchTest(
      actor,
      row.id,
      { version: 1, name: "Stale" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.action(
      actor,
      row.id,
      "approve",
      { version: 2, reason: "Review" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const clone = await service.action(
    actor,
    row.id,
    "clone",
    { version: 2, reason: "Reuse", code: randomUUID(), name: "Clone" },
    randomUUID(),
  );
  expect(clone.id).not.toBe(row.id);
  expect(clone.approvalStatus).toBe("Pending");
  await service.action(
    actor,
    row.id,
    "retire",
    { version: 2, reason: "Obsolete" },
    randomUUID(),
  );
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("Retired");
  expect((await service.versions(actor, row.id)).items).toHaveLength(3);
  expect(
    (
      await db.testVersion.findFirstOrThrow({
        where: { testId: row.id, version: 1 },
      })
    ).snapshot,
  ).toMatchObject({ name: "Coverage test" });
  await expect(
    service.patchTest(actor, row.id, { version: 3, name: "No" }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("rolls back an entire duplicate import and its audit/history", async () => {
  const { actor, input } = await fixture();
  const count = await db.auditEvent.count();
  await expect(
    service.importTests(actor, { items: [input, input] }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(await db.auditEvent.count()).toBe(count);
  await expect(
    service.importTests(
      actor,
      {
        items: [
          input,
          { ...input, code: randomUUID(), applicationId: randomUUID() },
        ],
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(
    (await service.importTests(actor, { items: [input] }, randomUUID())).items,
  ).toHaveLength(1);
});
it("denies hidden counts/detail, invalid owners, traceability and distinct maintenance grants", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const hidden = {
    ...actor,
    platformAdmin: false,
    permissions: [],
    scopes: [],
  };
  expect((await service.list(hidden, "tests", {})).total).toBe(0);
  await expect(service.detail(hidden, "tests", row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.createTest(hidden, { ...input, code: randomUUID() }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.createTest(
      actor,
      { ...input, code: randomUUID(), ownerId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    service.createTest(
      actor,
      { ...input, linkedStoryId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.createTest(actor, { ...input, type: "Unknown" }, randomUUID()),
  ).rejects.toThrow();
  const read = {
    ...actor,
    scopes: [],
    permissions: actor.permissions.filter((p) => p.permission === "View"),
  };
  await expect(
    service.patchTest(
      read,
      row.id,
      { version: 1, name: "Denied" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it("links real suite tests, computes coverage and rejects duplicate/cross-application membership", async () => {
  const { actor, input, app } = await fixture();
  const test = await service.createTest(actor, input, randomUUID());
  const body = {
    code: randomUUID(),
    name: "Regression",
    type: "RegressionSuite",
    applicationId: app.id,
    ownerId: actor.userId,
    testIds: [test.id],
    executionFrequency: "Daily",
    environmentRequirements: ["QA"],
    testDataRequirements: ["Synthetic claims"],
    linkedReleaseIds: [],
  };
  const suite = await service.writeSuite(actor, body, randomUUID());
  expect(suite.automationCoverage).toBe(0);
  expect(suite.passRate).toBeNull();
  expect(
    await db.applicationSuite.count({ where: { suiteId: suite.id } }),
  ).toBe(1);
  const changed = await service.writeSuite(
    actor,
    { version: 1, name: "Renamed" },
    randomUUID(),
    suite.id,
  );
  expect(changed.version).toBe(2);
  await expect(
    service.writeSuite(
      actor,
      { version: 1, name: "Stale" },
      randomUUID(),
      suite.id,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.writeSuite(
      actor,
      { ...body, code: randomUUID(), testIds: [test.id, test.id] },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.writeSuite(
      actor,
      { ...body, code: randomUUID(), testIds: [randomUUID()] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await service.detail(actor, "suites", suite.id)).toMatchObject({
    name: "Renamed",
  });
  expect(
    (await service.list(actor, "suites", { applicationId: app.id })).total,
  ).toBe(1);
});

it("supports every asset type and rejects missing required fields and strict enum branches", async () => {
  const { actor, input } = await fixture();
  for (const type of [
    "ManualTestCase",
    "AutomatedTestCase",
    "RegressionSuite",
    "SmokeSuite",
    "SanitySuite",
    "ApiTest",
    "PerformanceTest",
    "SecurityTest",
    "AccessibilityTest",
    "EndToEndTest",
    "ComponentTest",
    "SyntheticMonitoringTest",
    "AiGeneratedTest",
  ]) {
    const row = await service.createTest(
      actor,
      { ...input, code: randomUUID(), type },
      randomUUID(),
    );
    expect(
      (await db.testCase.findUniqueOrThrow({ where: { id: row.id } })).type,
    ).toBe(type);
  }
  for (const patch of [
    { status: "Retired" },
    { automationStatus: "Unknown" },
    { priority: 2 },
    { ownerId: "bad" },
    { lastExecutionResult: "Passed" },
  ])
    await expect(
      service.createTest(actor, { ...input, ...patch }, randomUUID()),
    ).rejects.toThrow();
  const { name, ...missing } = input;
  await expect(
    service.createTest(actor, missing, randomUUID()),
  ).rejects.toThrow();
});

/** Resolve the seeded independent reviewer without changing policy in a test. */
async function reviewerActor() {
 const session = await login({email:"reviewer@eqip.example",password:config.DEV_PASSWORD},undefined,randomUUID());
 return (await resolveSession(session.token)).actor;
}
it("enforces immutable history UPDATE and DELETE and database self-approval constraints", async () => {
 const {actor,input}=await fixture(); const row=await service.createTest(actor,input,randomUUID());
 const history=await db.testVersion.findFirstOrThrow({where:{testId:row.id}});
 await expect(db.testVersion.update({where:{id:history.id},data:{reason:"Tampered"}})).rejects.toThrow("append-only");
 await expect(db.testVersion.delete({where:{id:history.id}})).rejects.toThrow("append-only");
 await expect(db.testCase.update({where:{id:row.id},data:{approvedById:actor.userId}})).rejects.toThrow();
 expect(await db.testVersion.findUniqueOrThrow({where:{id:history.id}})).toEqual(history);
 expect((await db.testCase.findUniqueOrThrow({where:{id:row.id}})).approvedById).toBeNull();
});
it("rejects stale actions, duplicate clones, missing actions and scope moves with no history or audit",async()=>{
 const {actor,input}=await fixture();const row=await service.createTest(actor,input,randomUUID());
 const audits=await db.auditEvent.count();
 for(const op of ["approve","retire","clone"] as const) {
 const body={version:2,reason:"Stale",...(op==="clone"?{code:randomUUID(),name:"Clone"}:{})};
 await expect(service.action(actor,row.id,op,body,randomUUID())).rejects.toMatchObject({status:409});
 await expect(service.action(actor,randomUUID(),op,{...body,version:1},randomUUID())).rejects.toMatchObject({status:404});
 }
 await expect(service.action(actor,row.id,"clone",{version:1,reason:"Duplicate",code:row.code,name:"Duplicate"},randomUUID())).rejects.toMatchObject({status:409});
 await expect(service.patchTest(actor,row.id,{version:1,applicationId:randomUUID()},randomUUID())).rejects.toMatchObject({status:409,code:"SCOPE_IMMUTABLE"});
 expect((await service.versions(actor,row.id)).items).toHaveLength(1);expect(await db.auditEvent.count()).toBe(audits);
});
it("derives suite approval, resets it after test edits and excludes retired members from coverage",async()=>{
 const {actor,input}=await fixture(); const review=await reviewerActor();
 const test=await service.createTest(actor,input,randomUUID());
 const body={code:randomUUID(),name:"Derived",type:"SmokeSuite",applicationId:input.applicationId,ownerId:actor.userId,testIds:[test.id],executionFrequency:"OnDemand",environmentRequirements:[],testDataRequirements:[],linkedReleaseIds:[]};
 const suite=await service.writeSuite(actor,body,randomUUID());
 expect(suite.approvalStatus).toBe("Pending");
 await service.action(review,test.id,"approve",{version:1,reason:"Independent"},randomUUID());
 expect((await service.detail(actor,"suites",suite.id)).approvalStatus).toBe("Approved");
 await expect(service.action(review,test.id,"approve",{version:2,reason:"Again"},randomUUID())).rejects.toMatchObject({status:409});
 const edited=await service.patchTest(actor,test.id,{version:2,name:"New content"},randomUUID());
 expect(edited.approvedById).toBeNull();expect(edited.approvedAt).toBeNull();expect(edited.approvalReason).toBeNull();
 expect((await service.detail(actor,"suites",suite.id)).approvalStatus).toBe("Pending");
 await service.action(actor,test.id,"retire",{version:3,reason:"Obsolete"},randomUUID());
 const retired=await service.detail(actor,"suites",suite.id); expect(retired.testIds).toEqual([test.id]);expect(retired.automationCoverage).toBeNull();
 await expect(service.writeSuite(actor,{version:1,name:"Cannot retain retired member"},randomUUID(),suite.id)).rejects.toMatchObject({status:422});
 await expect(service.action(review,test.id,"approve",{version:4,reason:"Retired"},randomUUID())).rejects.toMatchObject({status:409});
});
it("rejects owner and latest-editor self approval independently of creator",async()=>{
 const {actor,input}=await fixture();const review=await reviewerActor();
 const owned=await service.createTest(actor,{...input,ownerId:review.userId},randomUUID());
 await expect(service.action(review,owned.id,"approve",{version:1,reason:"Own"},randomUUID())).rejects.toMatchObject({status:403,code:"SELF_APPROVAL"});
 const edited=await service.createTest(actor,{...input,code:randomUUID()},randomUUID());
 const manager=await db.role.findUniqueOrThrow({where:{name:"Quality Engineer"}});
 const assignment=await db.userScope.create({data:{userId:review.userId,roleId:manager.id,segmentId:insuranceId}});
 try {
 const refreshed=await reviewerActor(); await service.patchTest(refreshed,edited.id,{version:1,name:"Reviewer edited"},randomUUID());
 await expect(service.action(refreshed,edited.id,"approve",{version:2,reason:"Own edit"},randomUUID())).rejects.toMatchObject({status:403,code:"SELF_APPROVAL"});
 } finally {await db.userScope.delete({where:{id:assignment.id}});}
 expect((await service.versions(actor,owned.id)).items).toHaveLength(1);
 expect((await service.versions(actor,edited.id)).items).toHaveLength(2);
});
it("computes all dispositions and application/type shares before pagination and after filters",async()=>{
 const {actor,input}=await fixture();
 for(const [index,automationStatus] of ["Manual","Automated","NotRequired","NotFeasible"].entries()) await service.createTest(actor,{...input,code:randomUUID(),automationStatus,testingType:index===0?"Smoke":"Functional"},randomUUID());
 await service.createTest(actor,{...input,code:randomUUID(),status:"Draft"},randomUUID());
 const page=await service.list(actor,"tests",{applicationId:input.applicationId,pageSize:"1"});
 expect(page.items).toHaveLength(1);expect(page.total).toBe(5);expect(page.metrics?.active).toBe(4);
 expect(page.metrics?.dispositions).toEqual(Object.fromEntries(["Manual","Automated","NotRequired","NotFeasible"].map(k=>[k,{count:1,percentage:25}])));
 expect(page.metrics?.eligibleAutomation).toBe(50);expect(page.metrics?.testBedAutomation).toBe(25);expect(page.metrics?.byApplication[0]).toMatchObject({total:4,share:100,manualPercentage:25});
 expect(page.metrics?.testingTypes.Smoke).toBe(1);
 const filtered=await service.list(actor,"tests",{applicationId:input.applicationId,automationStatus:"Manual",testingType:"Smoke"});expect(filtered.total).toBe(1);expect(filtered.metrics?.testBedAutomation).toBe(0);
 const empty=await service.list(actor,"tests",{applicationId:input.applicationId,project:"Absent"});expect(empty.metrics?.testBedAutomation).toBeNull();
});
it("seeds repository pairs and independent reviewer idempotently while preserving edited fixtures",async()=>{
 await seed(); const review=await reviewerActor();expect(review.platformAdmin).toBe(false);
 expect(review.scopes.some(s=>s.segmentId===insuranceId && s.permissions.some(p=>p.resource==="repository"&&p.permission==="Approve"))).toBe(true);
 const user=await db.user.findUniqueOrThrow({where:{id:review.userId}});
 for(const app of syntheticAssetApps) await db.application.upsert({where:{id:app.id},update:{},create:{...app,segmentId:insuranceId,description:syntheticAppMarker}});
 await db.$transaction(tx=>seedRepository(tx));
 const tests=await db.testCase.findMany({where:{code:{in:syntheticAssetApps.map(a=>`${a.code}-TEST`)}}});expect(tests).toHaveLength(2);
 const {actor}=await fixture();await service.patchTest(actor,tests[0].id,{version:tests[0].version,name:"Preserved synthetic edit"},randomUUID());
 const before=await db.testVersion.count();const scopes=await db.userScope.count({where:{userId:user.id}});const grants=await db.rolePermission.count();
 await seed();await db.$transaction(tx=>seedRepository(tx));await db.$transaction(tx=>seedRepository(tx));
 expect(await db.testVersion.count()).toBe(before);expect(await db.rolePermission.count()).toBe(grants);expect(await db.userScope.count({where:{userId:user.id}})).toBe(scopes);
 expect((await db.user.findUniqueOrThrow({where:{id:user.id}})).passwordHash).toBe(user.passwordHash);
 expect((await db.testCase.findUniqueOrThrow({where:{id:tests[0].id}})).name).toBe("Preserved synthetic edit");
 expect(await db.testSuite.count({where:{code:{in:syntheticAssetApps.map(a=>`${a.code}-SUITE`)}}})).toBe(2);
});
