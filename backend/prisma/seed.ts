import { catalog as agentCatalog } from "../src/features/agents/schema";
import { baseline as metricBaseline } from "../src/features/intelligence/service";
import { catalog, triggers } from "../src/features/integrations/schema";
import { baseline } from "../src/features/releases/service";
/** Seed synthetic identity references idempotently without overwriting existing policy. */
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { db } from "../src/db/client";
import { config } from "../src/config";
// Seed-only deadline: the full development bootstrap performs hundreds of sequential
// permission/fixture writes. Allow modest DB latency without changing request transactions.
export const seedTransactionTimeoutMs = 30_000;

/** Describe seed failures without exposing SQL, connection URLs or arbitrary error text.
 * Args: error: The original failure, which callers still receive unchanged.
 * Returns: Allowlisted Prisma code and safe transaction-expiry classification.
 */
export function seedFailureDetails(error: unknown): { code: string; meta?: { reason: string; timeoutMs: number } } {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return { code: "SEED_FAILED" };
  const code = /^P\d{4}$/.test(error.code) ? error.code : "SEED_FAILED";
  if (code === "P2028") return { code, meta: { reason: "Transaction closed or expired", timeoutMs: seedTransactionTimeoutMs } };
  return { code };
}

export const roles = [
  "Executive Leadership",
  "Segment Leader",
  "VP Quality Engineering",
  "AVP Quality Engineering",
  "Director Quality Engineering",
  "Quality Engineering Manager",
  "Quality Engineer",
  "Automation Engineer",
  "SDET",
  "Developer",
  "Product Owner",
  "Scrum Master",
  "Release Manager",
  "Program Manager",
  "Application Owner",
  "Environment Manager",
  "Test Data Engineer",
  "Performance Engineer",
  "Security Engineer",
  "Accessibility Engineer",
  "Production Support",
  "Vendor Partner",
  "Auditor",
  "Platform Administrator",
  "Read Only User",
];
export const syntheticAssetApps = [
  { id: "20000000-0000-4000-8000-000000000001", code: "EQIP-DEMO-CLAIMS", name: "Synthetic Claims" },
  { id: "20000000-0000-4000-8000-000000000002", code: "EQIP-DEMO-POLICY", name: "Synthetic Policy" },
] as const;
export const syntheticAppMarker = "EQIP development seed owned synthetic application";
/** Create absent reserved demo apps in development only; never adopt or overwrite collisions.
 * Notes: Require the actual active administrator and its existing segment-wide assignment.
 */
export async function seedSyntheticApplications(tx: Prisma.TransactionClient): Promise<void> {
  if (config.NODE_ENV === "production") throw new Error("Synthetic applications are forbidden in production");
  if (config.NODE_ENV !== "development") return;
  const segment = await tx.segment.findFirst({ where: { id: insuranceId, name: "Insurance" } });
  const owner = await tx.user.findFirst({ where: { email: "admin@eqip.example", status: "Active", role: { name: "Platform Administrator" }, scopes: { some: { segmentId: insuranceId, applicationId: null, role: { name: "Platform Administrator" } } } } });
  if (!segment || !owner) return;
  for (const reserved of syntheticAssetApps) {
    if (await tx.application.findFirst({ where: { OR: [{ id: reserved.id }, { code: reserved.code }, { name: reserved.name }] } })) continue;
    await tx.application.create({ data: { ...reserved, description: syntheticAppMarker, segmentId: insuranceId, businessOwnerId: owner.id, technologyOwnerId: owner.id, qeOwnerId: owner.id } });
  }
}
/** Add missing synthetic assets only to positively identified seed-owned applications.
 * Notes: Never create applications or modify existing assets, users, grants or scalar refs.
 */
export async function seedAssets(tx: Prisma.TransactionClient): Promise<void> {
  const apps = await tx.application.findMany({ where: { OR: syntheticAssetApps.map(({ id, code }) => ({ id, code, description: syntheticAppMarker, segmentId: insuranceId })) } });
  if (apps.length !== 2) return;
  const [source, target] = syntheticAssetApps;
  const owner = await tx.user.findFirst({ where: { email: "admin@eqip.example", status: "Active", scopes: { some: { segmentId: insuranceId, OR: [{ applicationId: null }, { applicationId: source.id }] } } } });
  if (!owner) return;
  const technologyId = "30000000-0000-4000-8000-000000000001";
  const contactId = "30000000-0000-4000-8000-000000000002";
  // Never attach a preexisting catalog record merely because its natural key matches.
  if (!(await tx.technology.findFirst({ where: { OR: [{ id: technologyId }, { name: "Synthetic Claims Framework", releaseVersion: "1.0" }] } })))
    await tx.technology.create({ data: { id: technologyId, name: "Synthetic Claims Framework", releaseVersion: "1.0", category: "Framework", framework: "React", applications: { create: apps.map((app) => ({ applicationId: app.id })) } } });
  if (!(await tx.contact.findFirst({ where: { OR: [{ id: contactId }, { email: "synthetic-assets@eqip.example" }] } })))
    await tx.contact.create({ data: { id: contactId, name: "Synthetic Asset Support", role: "QE Support", email: "synthetic-assets@eqip.example", phone: "+1 555 0100", userId: null, applications: { create: apps.map((app) => ({ applicationId: app.id })) } } });
  const apiId = "30000000-0000-4000-8000-000000000003";
  if (!(await tx.apiService.findFirst({ where: { OR: [{ id: apiId }, { code: "EQIP-DEMO-CLAIMS-API" }] } })))
    await tx.apiService.create({ data: { id: apiId, code: "EQIP-DEMO-CLAIMS-API", name: "Synthetic Claims API", applicationId: source.id, type: "API", protocol: "REST", endpoint: "https://simulation.example/claims", ownerId: owner.id, status: "Active" } });
  const edgeId = "30000000-0000-4000-8000-000000000004";
  if (!(await tx.applicationDependency.findFirst({ where: { OR: [{ id: edgeId }, { applicationId: source.id, dependencyId: target.id }] } }))) {
    // Existing user edges may make the synthetic edge cyclic; leave their graph untouched.
    const queue = [target.id as string]; const seen = new Set<string>();
    while (queue.length) {
      const id = queue.pop()!;
      if (id === source.id) return;
      if (seen.has(id)) continue; seen.add(id);
      queue.push(...(await tx.applicationDependency.findMany({ where: { applicationId: id }, select: { dependencyId: true } })).map((edge) => edge.dependencyId));
    }
    await tx.applicationDependency.create({ data: { id: edgeId, applicationId: source.id, dependencyId: target.id, type: "Data", criticality: "Medium", description: "Synthetic policy lookup dependency" } });
  }
}
/** Seed repository fixtures only for positively identified owned demo applications.
 * Notes: Preserve all existing tests, suites and policy; never attach matching user records.
 */
export async function seedRepository(tx: Prisma.TransactionClient): Promise<void> {
 const apps=await tx.application.findMany({where:{OR:syntheticAssetApps.map(({id,code})=>({id,code,description:syntheticAppMarker,segmentId:insuranceId}))}});
 const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active",scopes:{some:{segmentId:insuranceId,applicationId:null}}}});
 if(!owner)return;
 for(const app of apps) {
  const code=`${app.code}-TEST`;const suiteCode=`${app.code}-SUITE`;
  if(await tx.testCase.findUnique({where:{code}}))continue;
  if(await tx.testSuite.findUnique({where:{code:suiteCode}}))continue;
  const test=await tx.testCase.create({data:{code,name:`${app.name} synthetic contract`,type:"ApiTest",testingType:"API",applicationId:app.id,ownerId:owner.id,createdById:owner.id,priority:"Medium",status:"Active",automationStatus:"Automated",framework:"Vitest",coverageArea:"Synthetic contract",portfolio:"Synthetic CTO",project:"Demo",tags:["Synthetic"],evidenceRequirements:["Contract response"]}});
  await tx.testVersion.create({data:{testId:test.id,version:1,snapshot:JSON.parse(JSON.stringify(test)),actorId:owner.id,action:"Created",reason:"Synthetic development fixture"}});
  await tx.testSuite.create({data:{code:suiteCode,name:`${app.name} synthetic smoke`,type:"SmokeSuite",applicationId:app.id,ownerId:owner.id,executionFrequency:"OnDemand",environmentRequirements:["Synthetic QA"],testDataRequirements:["Non-sensitive fixtures"],linkedReleaseIds:[],memberships:{create:{testId:test.id}},mappings:{create:{applicationId:app.id}}}});
 }
}
/** Add coherent synthetic PI inputs without modifying existing fixtures or grants. */
export async function seedSprint(tx: Prisma.TransactionClient): Promise<void> {
 const apps=await tx.application.findMany({where:{OR:syntheticAssetApps.map(({id,code})=>({id,code,description:syntheticAppMarker,segmentId:insuranceId}))}});
 const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active",scopes:{some:{segmentId:insuranceId,applicationId:null}}}});
 if(!owner)return;
 for(const app of apps)for(let pi=1;pi<=6;pi++){
 const base={name:`Synthetic PI ${pi}`,description:"Synthetic development input; no live Jira exchange",applicationId:app.id,ownerId:owner.id,portfolio:"Synthetic CTO",project:"Demo",squad:"Synthetic squad",sprint:`Sprint ${pi}`,pi,synthetic:true};
 const reqCode=`${app.code}-REQ-${pi}`;
 if(await tx.requirement.findUnique({where:{code:reqCode}}))continue;
 const requirement=await tx.requirement.create({data:{...base,code:reqCode,status:"Completed",acceptanceCriteria:"Synthetic contract verified"}});
 for(let category=0;category<4;category++){
 const code=`${app.code}-STORY-${pi}-${category}`;if(await tx.story.findUnique({where:{code}}))continue;
 const story=await tx.story.create({data:{...base,code,name:`Synthetic ${["automated","manual","uncovered","exempt"][category]} PI ${pi}`,status:pi<6?"Completed":"InProgress",requirementId:requirement.id,jiraKey:`DEMO-${app.code}-${pi}-${category}`,acceptanceCriteria:"Synthetic contract",storyPoints:3,automationBacklog:category===1}});
 if(category!==2){const testCode=`${code}-TEST`;if(!(await tx.testCase.findUnique({where:{code:testCode}}))){const test=await tx.testCase.create({data:{code:testCode,name:story.name,type:"ApiTest",testingType:"API",applicationId:app.id,ownerId:owner.id,createdById:owner.id,priority:"Medium",status:"Active",automationStatus:category===0?"Automated":category===1?"Manual":"NotRequired",framework:"Synthetic",coverageArea:"Demo",portfolio:base.portfolio,project:base.project,tags:["Synthetic"],evidenceRequirements:[],linkedStoryId:story.id,linkedRequirementId:requirement.id}});await tx.testVersion.create({data:{testId:test.id,version:1,snapshot:JSON.parse(JSON.stringify(test)),actorId:owner.id,action:"Created",reason:"Synthetic sprint fixture"}});}}
 const defectCode=`${code}-DEFECT`;if(category===1&&!(await tx.defect.findUnique({where:{code:defectCode}})))await tx.defect.create({data:{...base,code:defectCode,status:pi<6?"Closed":"Open",storyId:story.id,requirementId:requirement.id,testId:null,acherId:pi<6?`SYNTHETIC-${app.code}-${pi}`:null,severity:"Medium",resolution:pi<6?"Synthetic fix":""}});
 }
 }
}
/** Add immutable synthetic builds only to positively identified demo suite/test pairs.
 * Notes: No queued jobs, live artifacts, user records or existing builds are changed.
 */
export async function seedExecution(tx: Prisma.TransactionClient): Promise<void> {
 const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active",scopes:{some:{segmentId:insuranceId,applicationId:null}}}});
 if(!owner)return;
 for(const reserved of syntheticAssetApps){
 const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker,segmentId:insuranceId}});
 if(!app)continue;
 const suite=await tx.testSuite.findFirst({where:{code:`${app.code}-SUITE`,applicationId:app.id,name:`${app.name} synthetic smoke`,ownerId:owner.id},include:{memberships:{include:{test:true}}}});
 if(!suite||suite.memberships.length!==1)continue;
 const test=suite.memberships[0].test;
 if(test.code!==`${app.code}-TEST`||test.applicationId!==app.id||test.createdById!==owner.id||!test.tags.includes("Synthetic"))continue;
 for(let i=0;i<14;i++){
 const code=`${app.code}-SIMULATED-BUILD-${i+1}`;
 if(await tx.execution.findUnique({where:{code}}))continue;
 const createdAt=new Date(Date.UTC(2026,0,1+i,12));
 const failed=i%3===0;
 await tx.execution.create({data:{code,suiteId:suite.id,applicationId:app.id,segmentId:app.segmentId,actorId:owner.id,triggerType:"Manual",browser:"None",testingType:"API",businessUnit:"Synthetic",vp:"Synthetic",squad:"Synthetic squad",buildNumber:String(i+1),commitId:"",description:"SIMULATED seed build; no external runner or artifact",scenario:failed?"failed":"passed",status:failed?"Failed":"Passed",simulated:true,createdAt,startTime:createdAt,endTime:new Date(createdAt.getTime()+1000),duration:1000,results:{create:{testId:test.id,testVersion:test.version,testKey:test.code,testSummary:test.name,automationStatus:test.automationStatus,requiredArtifacts:test.evidenceRequirements,status:failed?"FAILED":"PASSED",duration:1000,errorDescription:failed?"SIMULATED seed assertion":null}}}});
 }
 }
}
export const insuranceId = "10000000-0000-4000-8000-000000000001";
/** Populate missing references and explicit synthetic accounts without replacing existing policy. */
export async function seed(): Promise<void> {
  if (config.NODE_ENV === "production")
    throw new Error("Synthetic seed is forbidden in production");
  const passwordHash = await bcrypt.hash(config.DEV_PASSWORD, 12);
  await db.$transaction(async (tx) => {
    for (const name of roles) {
      const role = await tx.role.upsert({
        where: { name },
        update: {},
        create: { name },
      });
      if (!await tx.adminSetting.findUnique({where:{kind_key:{kind:"reference-data",key:"admin-policy-installed"}}})) {
        const grants = name === "Platform Administrator" ? ["View","Administer","Configure"] : name === "Auditor" ? ["View"] : [];
        for (const permission of grants) await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"admin",permission}},update:{},create:{roleId:role.id,resource:"admin",permission}});
      }
      const permissions =
        name === "Platform Administrator"
          ? [
              "View",
              "Create",
              "Edit",
              "Delete",
              "Approve",
              "Waive",
              "Export",
              "Configure",
              "Execute",
              "Administer",
            ]
          : ["View"];
      for (const permission of permissions)
        await tx.rolePermission.upsert({
          where: {
            roleId_resource_permission: {
              roleId: role.id,
              resource: "identity",
              permission,
            },
          },
          update: {},
          create: { roleId: role.id, resource: "identity", permission },
        });
      // Connected assets reuse exact application grants, never a competing grant.
      for (const resource of ["applications", "segments", "repository", "execution", "scheduling", "environments", "testdata", "data-requests", "releases", "production"]) {
        const maintainers = [
          "Application Owner",
          "Product Owner",
          "Quality Engineering Manager",
          "Director Quality Engineering",
        ];
        const grants = resource === "production" ? ["Platform Administrator","Production Support","Quality Engineer","Release Manager"].includes(name) ? ["View","Create","Edit"] : ["View"] : resource === "releases" ? ["Platform Administrator","Release Manager","Quality Engineering Manager"].includes(name) ? ["View","Create","Edit","Configure","Execute"] : ["View"] : resource === "testdata" ? ["Platform Administrator","Test Data Engineer"].includes(name) ? ["View","Create","Edit","Execute"] : ["View"] : resource === "data-requests" ? ["Platform Administrator","Test Data Engineer"].includes(name) ? ["View","Create","Edit","Execute"] : ["Quality Engineer","SDET","Automation Engineer"].includes(name) ? ["View","Create","Edit"] : ["View"] : resource === "environments" ? ["Platform Administrator","Environment Manager"].includes(name) ? ["View","Create","Edit","Execute"] : ["Quality Engineer","Automation Engineer","SDET"].includes(name) ? ["View","Create","Execute"] : ["View"] : resource === "scheduling" ? name === "Platform Administrator" ? ["View","Create","Edit","Delete","Execute"] : ["Quality Engineer","Automation Engineer","SDET","Quality Engineering Manager"].includes(name) ? ["View","Create","Edit","Execute"] : ["View"] : resource === "execution" ? name === "Platform Administrator" || ["Quality Engineer","Automation Engineer","SDET","Quality Engineering Manager"].includes(name) ? ["View","Execute","Edit"] : ["View"] : resource === "repository"
          ? name === "Platform Administrator" ? ["View", "Create", "Edit", "Approve"] : ["Quality Engineering Manager", "Director Quality Engineering", "Release Manager"].includes(name) ? ["View", "Approve"] : ["Quality Engineer", "Automation Engineer", "SDET"].includes(name) ? ["View", "Create", "Edit"] : ["View"]
          : name === "Platform Administrator"
            ? ["View", "Create", "Edit", "Delete"]
            : resource === "applications" && maintainers.includes(name)
              ? ["View", "Create", "Edit"]
              : ["View"];
        for (const permission of grants)
          await tx.rolePermission.upsert({
            where: {
              roleId_resource_permission: {
                roleId: role.id,
                resource,
                permission,
              },
            },
            update: {},
            create: { roleId: role.id, resource, permission },
          });
      }
    }
    for (const roleName of roles) {
      const role = await tx.role.findUniqueOrThrow({where:{name:roleName}});
      const grants = ["Platform Administrator","Release Manager","Quality Engineering Manager"].includes(roleName) ? ["View","Create","Edit","Approve","Waive","Configure"] : ["Quality Engineer","SDET","Automation Engineer"].includes(roleName) ? ["View","Create","Edit"] : ["View"];
      for (const permission of grants) await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"governance",permission}},update:{},create:{roleId:role.id,resource:"governance",permission}});
    }
    for(const roleName of roles){const role=await tx.role.findUniqueOrThrow({where:{name:roleName}});const grants=roleName==="Platform Administrator"?["View","Configure","Execute"]:["View"];for(const permission of grants)await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"integrations",permission}},update:{},create:{roleId:role.id,resource:"integrations",permission}});}
    await tx.adminSetting.upsert({where:{kind_key:{kind:"reference-data",key:"admin-policy-installed"}},update:{},create:{kind:"reference-data",key:"admin-policy-installed",label:"Administration development policy installed",enabled:true}});
    const segments = [
      "Insurance",
      "CenterWell",
      "Growth",
      "Corporate Functions",
      "Shared Tech",
    ];
    for (const [index, name] of segments.entries())
      await tx.segment.upsert({
        where: { name },
        update: {},
        create: { id: `10000000-0000-4000-8000-00000000000${index + 1}`, name },
      });
    for (const [email, name, roleName] of [
      ["admin@eqip.example", "Alex Morgan", "Platform Administrator"],
      ["reader@eqip.example", "Jordan Lee", "Read Only User"],
      ["reviewer@eqip.example", "Synthetic Repository Reviewer", "Release Manager"],
      ["agents-reviewer@eqip.example", "Synthetic Agents Reviewer", "Quality Engineering Manager"],
    ]) {
      if (email === "agents-reviewer@eqip.example" && config.NODE_ENV === "development") await seedSyntheticApplications(tx);
      if (email === "agents-reviewer@eqip.example" && !(await tx.application.findFirst({ where: { id: syntheticAssetApps[0].id, code: syntheticAssetApps[0].code, description: syntheticAppMarker, segmentId: insuranceId } }))) continue;
      const role = await tx.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await tx.user.upsert({
        where: { email },
        update: {},
        create: {
          name,
          email,
          passwordHash,
          roleId: role.id,
          status: "Active",
          manager: "Synthetic QE Leadership",
        },
      });
      await tx.userPreference.upsert({where:{userId:user.id},create:{userId:user.id},update:{}});
      const applicationId = email === "agents-reviewer@eqip.example" ? syntheticAssetApps[0].id : null;
      if (
        !(await tx.userScope.findFirst({
          where: {
            userId: user.id,
            segmentId: insuranceId,
            applicationId,
          },
        }))
      )
        await tx.userScope.create({
          data: { userId: user.id, roleId: role.id, segmentId: insuranceId, applicationId },
        });
    }
    await seedIntegrations(tx);
    if (config.NODE_ENV === "development") { await seedAssets(tx); await seedRepository(tx); await seedSprint(tx); await seedExecution(tx); await seedEnvironments(tx); await seedTestdata(tx); await seedReleases(tx); }
    await seedProduction(tx);
    await seedIntelligence(tx);
    await seedAgents(tx);
    await seedGraph(tx);
    await seedDemand(tx);
    await seedCapacity(tx);
    // Install this feature policy once, preserving subsequent administrator revocations.
    if(!await tx.adminSetting.findUnique({where:{kind_key:{kind:"reference-data",key:"reporting-policy-installed"}}})) {
      for(const role of await tx.role.findMany()) {
        const grants=role.name==="Vendor Partner"?[]:["Platform Administrator","Executive Leadership","Segment Leader","Release Manager","Quality Engineering Manager","Director Quality Engineering"].includes(role.name)?["View","Export"]:["View"];
        for(const permission of grants)await tx.rolePermission.create({data:{roleId:role.id,resource:"reporting",permission}});
      }
      await tx.adminSetting.create({data:{kind:"reference-data",key:"reporting-policy-installed",label:"Reporting policy installed",enabled:true}});
    }
  }, { timeout: seedTransactionTimeoutMs });
}
if (require.main === module)
  seed()
    .catch((error: unknown) => {
      console.error("Synthetic seed failed.", seedFailureDetails(error));
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());

/** Insert coherent resources only for positively identified seed-owned apps; preserve edits. */
export async function seedEnvironments(tx:Prisma.TransactionClient){
 const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active",scopes:{some:{segmentId:insuranceId,applicationId:null}}}});if(!owner)return;
 for(const reserved of syntheticAssetApps){const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker,segmentId:insuranceId}});if(!app)continue;
 for(const type of ["Prod","Pre-Prod","QA","SIT","Dev"]){const code=`${app.code}-${type}-ENV`;if(await tx.environment.findUnique({where:{code}}))continue;await tx.environment.create({data:{code,name:`${app.name} ${type}`,type,segmentId:app.segmentId,ownerId:owner.id,availabilityStatus:"Available",healthStatus:"Healthy",activeUsers:0,capacity:10,lastRefreshDate:new Date("2026-01-01T00:00:00Z"),dataRefreshStatus:"Current",monitoringLink:"https://simulation.example/environments",monitoringSimulated:true,applications:{create:{applicationId:app.id}}}});}}
}

/** Seed only missing metadata for positively identified owned demo resources; never real PHI. */
export async function seedTestdata(tx:Prisma.TransactionClient){
 const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active"}});if(!owner)return;
 for(const reserved of syntheticAssetApps){const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker,segmentId:insuranceId}});if(!app)continue;
 const suite=await tx.testSuite.findFirst({where:{code:`${app.code}-SUITE`,applicationId:app.id,ownerId:owner.id,name:`${app.name} synthetic smoke`}});if(!suite)continue;
 const envs=await tx.environment.findMany({where:{ownerId:owner.id,applications:{some:{applicationId:app.id}},OR:["Prod","Pre-Prod","QA","SIT","Dev"].map(type=>({code:`${app.code}-${type}-ENV`,name:`${app.name} ${type}`,type,segmentId:app.segmentId}))}});
 for(const env of envs){const code=env.code+"-DATA";if(await tx.dataSet.findUnique({where:{code}}))continue;await tx.dataSet.create({data:{code,name:app.name+" synthetic reference",applicationId:app.id,segmentId:app.segmentId,environmentId:env.id,ownerId:owner.id,dataType:"Reference",sourceSystem:"Synthetic generator",sensitivity:"Internal",synthetic:true,requirementKeys:["Non-sensitive fixtures"],provisioningStatus:"Available",refreshDate:new Date("2026-01-01T00:00:00Z"),recordCount:10,outcomeDigest:"SIMULATED synthetic catalog metadata only",expirationDate:new Date("2030-01-01T00:00:00Z"),suites:{create:{suiteId:suite.id}},operations:{create:{actorId:owner.id,action:"Created",sourceVersion:1,status:"Available",simulated:true}}}});}
 }
}

/** Seed unevaluated releases only under positively identified owned demo contexts. */
export async function seedReleases(tx:Prisma.TransactionClient){const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active"}});if(!owner)return;for(const reserved of syntheticAssetApps){const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker,segmentId:insuranceId}});if(!app)continue;const suite=await tx.testSuite.findFirst({where:{applicationId:app.id,code:app.code+"-SUITE",ownerId:owner.id}});const env=await tx.environment.findFirst({where:{code:app.code+"-QA-ENV",ownerId:owner.id,applications:{some:{applicationId:app.id}}}});if(!suite||!env||await tx.release.findUnique({where:{code:app.code+"-RELEASE"}}))continue;const row=await tx.release.create({data:{code:app.code+"-RELEASE",name:app.name+" readiness",applicationId:app.id,segmentId:app.segmentId,ownerId:owner.id,qeOwnerId:owner.id,releaseDate:new Date("2030-01-01T00:00:00Z"),suites:{create:{suiteId:suite.id}}}});for(const data of baseline(row.id))await tx.gateDefinition.create({data});}}

/** Seed all named simulated catalog entries while preserving existing records and preferences. */
export async function seedIntegrations(tx:Prisma.TransactionClient){const owner=await tx.user.findFirst({where:{email:"admin@eqip.example",status:"Active"}});if(!owner)return;for(const [name,systemType,object] of catalog){await tx.integration.upsert({where:{name},update:{},create:{name,systemType,segmentId:insuranceId,ownerId:owner.id,dataObjects:[object],authenticationMethod:systemType==="Identity"?"Simulated SAML":systemType==="Notification"?"None":"Simulated OAuth2"}});}for(const user of await tx.user.findMany({select:{id:true}}))await tx.notificationPreference.upsert({where:{userId:user.id},update:{},create:{userId:user.id,triggers:[...triggers],channels:["InApp"]}});}

/** Add missing production fixtures only to positively identified owned contexts; preserve edits. */
export async function seedProduction(tx:Prisma.TransactionClient){
 for(const reserved of syntheticAssetApps){
 const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker,segmentId:insuranceId}});if(!app)continue;
 const release=await tx.release.findFirst({where:{applicationId:app.id,code:app.code+"-RELEASE",name:app.name+" readiness"}});if(!release)continue;
 const code=app.code+"-DEPLOYMENT";if(await tx.deployment.findUnique({where:{code}}))continue;
 await tx.deployment.create({data:{code,applicationId:app.id,releaseId:release.id,deployedAt:new Date("2026-01-01T00:00:00Z"),status:"Succeeded",productionHealth:"Unknown",customerImpact:"Synthetic fixture only; no live monitoring",monitoringSimulated:true}});
 }
}

/** Seed definitions and missing grants, never financial observations or usage events. */
export async function seedIntelligence(tx:Prisma.TransactionClient){
 for(const data of metricBaseline()) {const def=await tx.metricDefinition.upsert({where:{key:data.key},update:{},create:data});await tx.metricConfigHistory.upsert({where:{definitionId_version:{definitionId:def.id,version:1}},update:{},create:{definitionId:def.id,version:1,effectiveFrom:def.effectiveFrom,snapshot:JSON.parse(JSON.stringify(def)),reason:"Configurable development baseline, not authoritative enterprise formula"}});}
 for(const role of await tx.role.findMany())for(const permission of role.name==="Platform Administrator"?["View","Configure"]:["View"])await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"intelligence",permission}},update:{},create:{roleId:role.id,resource:"intelligence",permission}});
}

/** Add only missing agent grants and demo catalog; preserve existing policy and configuration. */
export async function seedAgents(tx:Prisma.TransactionClient){
 for(const role of await tx.role.findMany()){
 const permissions=role.name==="Platform Administrator"?["View","Configure","Execute","Approve"]:["Quality Engineering Manager","Director Quality Engineering","AVP Quality Engineering","VP Quality Engineering"].includes(role.name)?["View","Execute","Approve"]:["Quality Engineer","Automation Engineer","SDET"].includes(role.name)?["View","Execute"]:["View"];
 for(const permission of permissions)await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"agents",permission}},update:{},create:{roleId:role.id,resource:"agents",permission}});
 }
 const app=await tx.application.findFirst({where:{id:syntheticAssetApps[0].id,description:syntheticAppMarker}});
 const actor=await tx.user.findUnique({where:{email:"admin@eqip.example"}});if(!app||!actor)return;
 for(let i=0;i<agentCatalog.length;i++){const [name,purpose]=agentCatalog[i];const code=`EQIP-AGENT-${i+1}`;if(await tx.agent.findUnique({where:{code}}))continue;const agent=await tx.agent.create({data:{code,name,type:name,purpose,applicationId:app.id,status:"Active"}});await tx.promptVersion.create({data:{agentId:agent.id,version:1,content:"Analyze recorded scoped facts only; mandatory human review.",reason:"Synthetic initial template",actorId:actor.id}});}
}

/** Add minimal graph grants; contextual records are not live team/vendor/pipeline systems. */
export async function seedGraph(tx:Prisma.TransactionClient){
 for(const role of await tx.role.findMany())for(const permission of role.name==="Platform Administrator"?["View","Create","Delete"]:["View"])await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"graph",permission}},update:{},create:{roleId:role.id,resource:"graph",permission}});
 for(const reserved of syntheticAssetApps){const app=await tx.application.findFirst({where:{id:reserved.id,code:reserved.code,description:syntheticAppMarker}});if(!app)continue;
 for(const kind of ["Team","Vendor","Pipeline"]){const context=await tx.graphContext.upsert({where:{applicationId_kind_key:{applicationId:app.id,kind,key:"synthetic-context"}},update:{},create:{applicationId:app.id,kind,key:"synthetic-context",name:app.name+" "+kind+" context (synthetic, not live)"}});if(!await tx.graphNode.findFirst({where:{contextId:context.id}}))await tx.graphNode.create({data:{kind,label:context.name,applicationId:app.id,sourceResource:"applications",sourceVersion:context.version,contextId:context.id}});}
 }
}

/** Add demand reference policy and synthetic intake without overwriting existing records. */
export async function seedDemand(tx:Prisma.TransactionClient){
 for(const name of roles){const role=await tx.role.findUniqueOrThrow({where:{name}});const grants=["Platform Administrator","Release Manager","Quality Engineering Manager"].includes(name)?["View","Create","Edit","Approve"]:["Product Owner","Program Manager","Quality Engineer"].includes(name)?["View","Create","Edit"]:["View"];for(const permission of grants)await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"demand",permission}},update:{},create:{roleId:role.id,resource:"demand",permission}});}
 const reviewer=await tx.user.findUnique({where:{email:"reviewer@eqip.example"}});
 const owner=await tx.user.findUnique({where:{email:"admin@eqip.example"}});
 for(const segment of await tx.segment.findMany()){
 const portfolio=await tx.demandPortfolio.upsert({where:{segmentId_name:{segmentId:segment.id,name:segment.name}},update:{},create:{segmentId:segment.id,name:segment.name}});
 await tx.demandTeam.upsert({where:{portfolioId_name:{portfolioId:portfolio.id,name:"Synthetic QE Squad"}},update:{},create:{portfolioId:portfolio.id,name:"Synthetic QE Squad"}});
 if(segment.id===insuranceId&&reviewer)await tx.demandApprovalRoute.upsert({where:{portfolioId_reviewerId:{portfolioId:portfolio.id,reviewerId:reviewer.id}},update:{},create:{portfolioId:portfolio.id,reviewerId:reviewer.id,roleName:"Release Manager"}});
 if(owner&&!await tx.demand.findUnique({where:{code:"EQIP-DEMO-DEMAND-"+segment.name}}))await tx.demand.create({data:{code:"EQIP-DEMO-DEMAND-"+segment.name,initiativeName:segment.name+" quality intake (synthetic)",requestType:"Test Automation Request",requestorId:owner.id,segmentId:segment.id,portfolioId:portfolio.id,businessPriority:"Medium",riskLevel:"Medium",requestedDate:new Date(),targetGoLiveDate:new Date(Date.now()+45*86400000),estimatedFte:"1.25",expectedValue:"Synthetic regression coverage"}});
 }
}

/** Seed missing capacity grants and synthetic rates without overwriting actuals. */
export async function seedCapacity(tx:Prisma.TransactionClient){
 for(const name of roles){const role=await tx.role.findUniqueOrThrow({where:{name}});const grants=name==="Platform Administrator"?["View","Create","Edit"]:["Quality Engineering Manager","Release Manager"].includes(name)?["View","Create","Edit"]:["View"];for(const permission of grants)await tx.rolePermission.upsert({where:{roleId_resource_permission:{roleId:role.id,resource:"capacity",permission}},update:{},create:{roleId:role.id,resource:"capacity",permission}});}
 const portfolios=await tx.demandPortfolio.findMany({include:{teams:true}});for(const p of portfolios){if(!p.teams.length)continue;const sourceKey="EQIP-SEED-CAPACITY-"+p.id;if(await tx.capacitySnapshot.findUnique({where:{sourceKey}}))continue;const now=new Date(),start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)),end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+3,1));await tx.capacitySnapshot.create({data:{sourceKey,segmentId:p.segmentId,portfolioId:p.id,squadId:p.teams[0].id,skill:"Quality Engineering",availableFte:"5.00",committedFte:"3.00",periodStart:start,periodEnd:end,simulated:true,source:"Seed",provenance:"Synthetic non-sensitive development capacity"}});}
}
