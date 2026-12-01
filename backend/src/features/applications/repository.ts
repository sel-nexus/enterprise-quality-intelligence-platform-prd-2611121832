/** Isolate Prisma inventory access and transactional writes. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
export const applicationSelect = {
  demands: { select: {id:true,code:true,initiativeName:true,status:true,approvalStatus:true,estimatedFte:true,committedFte:true,targetGoLiveDate:true,version:true} },
  releases: {select:{id:true,code:true,name:true,recommendation:true,overallReadinessScore:true,version:true}},
  datasets: { include: { suites:true,operations:true,usageHistory:true } },
  id: true,
  code: true,
  name: true,
  description: true,
  segmentId: true,
  productArea: true,
  businessCapability: true,
  businessOwnerId: true,
  technologyOwnerId: true,
  qeOwnerId: true,
  criticality: true,
  tier: true,
  lifecycleStage: true,
  lifecycleStatus: true,
  technologyStack: true,
  apiServiceRefs: true,
  ownershipContacts: true,
  environmentRefs: true,
  environmentMappings: {include:{environment:{include:{applications:true,readiness:{orderBy:{createdAt:"desc" as const},take:1}}}}},
  testSuiteRefs: true,
  suiteMappings: {select: {suite: {select: {id:true,code:true,name:true,applicationId:true}}}},
  repositoryLink: true,
  pipelineLink: true,
  azureDevOpsProject: true,
  qtestProject: true,
  jiraAlignMapping: true,
  productionMonitoringLink: true,
  automationCoverage: true,
  unitTestCoverage: true,
  securityScanStatus: true,
  performanceTestStatus: true,
  accessibilityTestStatus: true,
  qualityScore: true,
  applicationHealthScore: true,
  createdAt: true,
  updatedAt: true,
  version: true,
  segment: { select: { id: true, name: true } },
  businessOwner: { select: { id: true, name: true } },
  technologyOwner: { select: { id: true, name: true } },
  qeOwner: { select: { id: true, name: true } },
  dependencies: { select: { dependencyId: true } },
  apiServices: {
    select: {
      id: true,
      name: true,
      code: true,
      type: true,
      protocol: true,
      endpoint: true,
      status: true,
    },
  },
  technologies: {
    select: {
      technology: {
        select: {
          id: true,
          name: true,
          releaseVersion: true,
          category: true,
          framework: true,
          applications: { select: { application: { select: { id: true, segmentId: true } } } },
        },
      },
    },
  },
  contacts: {
    select: {
      contact: {
        select: { id: true, name: true, role: true, email: true, phone: true, applications: { select: { application: { select: { id: true, segmentId: true } } } } },
      },
    },
  },
} satisfies Prisma.ApplicationSelect;
export type ApplicationRow = Prisma.ApplicationGetPayload<{
  select: typeof applicationSelect;
}>;
export const segmentSelect = {
  id: true,
  name: true,
  createdAt: true,
  updatedAt: true,
  version: true,
} satisfies Prisma.SegmentSelect;
/** Execute policy checks, writes and audit together with serializable isolation. */
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await db.$transaction(work, { isolationLevel: "Serializable" });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2034"].includes(error.code)
    ) {
      const { AppError } = await import("../../middleware/errors");
      throw new AppError(
        409,
        "CONFLICT",
        "Duplicate, related record, or concurrent change. Refresh and retry.",
      );
    }
    throw error;
  }
}
/** Read a coherent scoped page and all matching metric inputs. */
export async function inventory(
  where: Prisma.ApplicationWhereInput,
  page: number,
  pageSize: number,
  orderBy: Prisma.ApplicationOrderByWithRelationInput,
) {
  return db.$transaction(
    async (tx) => ({
      items: await tx.application.findMany({
        where,
        select: applicationSelect,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [orderBy, { id: "asc" }],
      }),
      signals: await tx.application.findMany({
        where,
        select: {
          id: true,
          segmentId: true,
          environmentMappings: { select: { environmentId: true } },
          criticality: true,
          lifecycleStage: true,
          qualityScore: true,
          businessOwnerId: true,
          technologyOwnerId: true,
          qeOwnerId: true,
          technologyStack: true,
          createdAt: true,
        },
      }),
    }),
    { isolationLevel: "RepeatableRead" },
  );
}
/** Read segment selectors without exposing unauthorized counts. */
export async function segments(
  where: Prisma.SegmentWhereInput,
  page: number,
  pageSize: number,
  direction: "asc" | "desc",
) {
  return db.$transaction(async (tx) => ({
    items: await tx.segment.findMany({
      where,
      select: segmentSelect,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { name: direction },
    }),
    total: await tx.segment.count({ where }),
    page,
    pageSize,
  }));
}
export { db };

/** Serialize shared environment mappings against resource edits. */
export async function environmentLock(tx:Prisma.TransactionClient){await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;}
/** Resolve a persisted resource and all mappings for safe reference checks. */
export function environment(tx:Prisma.TransactionClient,id:string){return tx.environment.findUnique({where:{id},include:{applications:true}});}
/** Replace application mappings without overwriting legacy descriptive metadata. */
export async function mapEnvironments(tx:Prisma.TransactionClient,id:string,refs:string[]){await tx.applicationEnvironment.deleteMany({where:{applicationId:id,environmentId:{notIn:refs}}});for(const environmentId of refs)await tx.applicationEnvironment.upsert({where:{applicationId_environmentId:{applicationId:id,environmentId}},update:{},create:{applicationId:id,environmentId}});}
