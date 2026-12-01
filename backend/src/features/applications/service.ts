import * as production from "../production/service";
import * as productionRepository from "../production/repository";
/** Enforce scoped inventory integrity and calculate grounded portfolio signals. */
import { dto as datasetDto } from "../testdata/service";
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as repo from "./repository";
import * as schema from "./schema";
/** Require the exact persisted grant at the target scope. */
function authorize(
  actor: Actor,
  resource: string,
  permission: string,
  segmentId: string,
  id?: string,
) {
  if (!can(actor, resource, permission, segmentId, id))
    throw new AppError(
      403,
      "FORBIDDEN",
      "You do not have permission in this scope.",
    );
}
/** Compile grants into database predicates before counts, search and pagination. */
export function scopeWhere(actor: Actor): Prisma.ApplicationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "applications" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((s) =>
      can(
        actor,
        "applications",
        "View",
        s.segmentId,
        s.applicationId ?? undefined,
      ),
    )
    .map((s) => ({
      segmentId: s.segmentId,
      ...(s.applicationId ? { id: s.applicationId } : {}),
    }));
  return { OR };
}
/** Project a safe public context; never serialize full user records. */
export function dto(row: repo.ApplicationRow, actor: Actor) {
  const visible = (mappings: { application: { id: string; segmentId: string } }[]) =>
    mappings.every(({ application }) => can(actor, "applications", "View", application.segmentId, application.id));
  const technologies = row.technologies.filter(({ technology }) => visible(technology.applications))
    .map(({ technology: { applications, ...technology } }) => ({ technology }));
  const contacts = row.contacts.filter(({ contact }) => visible(contact.applications))
    .map(({ contact: { applications, ...contact } }) => ({ contact }));
  return {
    ...row,
    demands: can(actor,"demand","View",row.segmentId,row.id) ? row.demands.map(x => ({...x,estimatedFte:x.estimatedFte.toFixed(2),committedFte:x.committedFte.toFixed(2),targetGoLiveDate:x.targetGoLiveDate.toISOString()})) : [],
    demandAccess: can(actor,"demand","View",row.segmentId,row.id),
    releases: can(actor,"releases","View",row.segmentId,row.id) ? row.releases : [],
    datasets: can(actor,"testdata","View",row.segmentId,row.id) ? row.datasets.map(datasetDto) : [],
    suiteMappings: undefined,
    environmentMappings: undefined,
    environmentRefs: row.environmentMappings.filter(()=>can(actor,"environments","View",row.segmentId,row.id)).map(m=>m.environmentId),
    environments: row.environmentMappings.filter(()=>can(actor,"environments","View",row.segmentId,row.id)).map(m=>({id:m.environmentId,name:m.environment.name,healthStatus:m.environment.healthStatus,readiness:m.environment.readiness})),
    technologies,
    contacts,
    testSuiteRefs: row.suiteMappings.filter(m => can(actor,"repository","View",row.segmentId,m.suite.applicationId)).map(m => m.suite.id),
    testSuites: row.suiteMappings.filter(m => can(actor,"repository","View",row.segmentId,m.suite.applicationId)).map(m => m.suite),
    technologyRefs: technologies.map((t) => t.technology.id),
    ownershipContacts: row.ownershipContacts.filter((id) => contacts.some((c) => c.contact.id === id)),
    apiServiceRefs: row.apiServiceRefs.filter((id) => row.apiServices.some((a) => a.id === id)),
    lifecycleStage:
      row.lifecycleStage === "PreProd" ? "Pre-Prod" : row.lifecycleStage,
    dependencies: row.dependencies
      .filter((d) =>
        can(actor, "applications", "View", row.segmentId, d.dependencyId),
      )
      .map((d) => d.dependencyId),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    environmentCount: row.environmentMappings.filter(()=>can(actor,"environments","View",row.segmentId,row.id)).length,
    connectedAvailability:
      "Connected assets, environments and releases persisted",
  };
}
/** Read the inventory and derive metrics from the same authorized filtered snapshot. */
export async function listApplications(actor: Actor, input: unknown) {
  const q = schema.listSchema.parse(input);
  const where: Prisma.ApplicationWhereInput = {
    AND: [
      scopeWhere(actor),
      {
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { id: q.applicationId } : {}),
        ...(q.businessCapability
          ? { businessCapability: q.businessCapability }
          : {}),
        ...(q.ownerId ? { businessOwnerId: q.ownerId } : {}),
        ...(q.lifecycleStage
          ? {
              lifecycleStage:
                q.lifecycleStage === "Pre-Prod" ? "PreProd" : q.lifecycleStage,
            }
          : {}),
        ...(q.criticality ? { criticality: q.criticality } : {}),
        ...(q.minQuality !== undefined || q.maxQuality !== undefined
          ? { qualityScore: { gte: q.minQuality, lte: q.maxQuality } }
          : {}),
        ...(q.q
          ? {
              OR: [
                { name: { contains: q.q, mode: "insensitive" } },
                { code: { contains: q.q, mode: "insensitive" } },
                {
                  businessOwner: {
                    name: { contains: q.q, mode: "insensitive" },
                  },
                },
                { technologyStack: { has: q.q } },
              ],
            }
          : {}),
        ...(q.insight === "highCriticality"
          ? { criticality: "High" }
          : q.insight === "production"
            ? { lifecycleStage: "Production" }
            : q.insight === "below70"
              ? { qualityScore: { lt: 70 } }
              : q.insight === "orphaned"
                ? {
                    businessOwnerId: null,
                    technologyOwnerId: null,
                    qeOwnerId: null,
                  }
                : {}),
      },
    ],
  };
  const result = await repo.inventory(where, q.page, q.pageSize, {
    [q.sort]: q.direction,
  });
  const total = result.signals.length;
  const metric = (count: number) => ({
    count,
    percentage: total ? Math.round((count / total) * 1000) / 10 : null,
  });
  const signals = result.signals;
  return {
    items: result.items.map((row) => dto(row, actor)),
    total,
    page: q.page,
    pageSize: q.pageSize,
    insights: {
      highCriticality: metric(
        signals.filter((s) => s.criticality === "High").length,
      ),
      production: metric(
        signals.filter((s) => s.lifecycleStage === "Production").length,
      ),
      below70: metric(
        signals.filter((s) => s.qualityScore !== null && s.qualityScore < 70)
          .length,
      ),
      orphaned: metric(
        signals.filter(
          (s) => !s.businessOwnerId && !s.technologyOwnerId && !s.qeOwnerId,
        ).length,
      ),
    },
    kpis: {
      totalApplications: total,
      technologies: new Set(signals.flatMap((s) => s.technologyStack)).size,
      applicationOwners: new Set(
        signals.flatMap((s) =>
          [s.businessOwnerId, s.technologyOwnerId, s.qeOwnerId].filter(Boolean),
        ),
      ).size,
      activeIntegrations: null,
      environments: new Set(signals.filter(s => can(actor, "environments", "View", s.segmentId, s.id)).flatMap(s => s.environmentMappings.map(m => m.environmentId))).size,
      monthOverMonthDelta: null,
    },
    calculationContext:
      "Counts use authorized filtered inventory; orphan = no assigned owner; unknown quality is excluded from below 70. Trends and future entity counts are unavailable.",
  };
}
/** Read detail after checking existence and exact assignment. */
export async function getApplication(actor: Actor, id: string) {
  schema.uuid.parse(id);
  const row = await repo.db.application.findUnique({
    where: { id },
    select: repo.applicationSelect,
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Application not found.");
  authorize(actor, "applications", "View", row.segmentId, id);
  return { ...dto(row, actor), production: await productionRepository.transaction(tx => production.summary(tx, actor, {applicationId:id})) };
}
/** Validate owners, dependency scope, duplicates and cycles inside the write transaction. */
async function relationships(
  tx: Prisma.TransactionClient,
  actor: Actor,
  data: schema.ApplicationInput,
  id?: string,
) {
  if (!(await tx.segment.findUnique({ where: { id: data.segmentId } })))
    throw new AppError(404, "NOT_FOUND", "Segment not found.");
  for (const ownerId of [
    data.businessOwnerId,
    data.technologyOwnerId,
    data.qeOwnerId,
  ].filter((v): v is string => !!v)) {
    const owner = await tx.user.findFirst({
      where: {
        id: ownerId,
        status: "Active",
        scopes: {
          some: {
            segmentId: data.segmentId,
            OR: [
              { applicationId: null },
              ...(id ? [{ applicationId: id }] : []),
            ],
          },
        },
      },
      select: { id: true },
    });
    if (!owner)
      throw new AppError(
        422,
        "INVALID_OWNER",
        "Owner must be active and assigned to this context.",
      );
  }
  if (new Set(data.dependencies).size !== data.dependencies.length)
    throw new AppError(
      422,
      "INVALID_DEPENDENCY",
      "Duplicate dependencies are not allowed.",
    );
  for (const dependencyId of data.dependencies) {
    const target = await tx.application.findUnique({
      where: { id: dependencyId },
      select: { segmentId: true },
    });
    if (!target)
      throw new AppError(
        422,
        "INVALID_DEPENDENCY",
        "Dependency does not exist.",
      );
    authorize(actor, "applications", "View", target.segmentId, dependencyId);
    if (target.segmentId !== data.segmentId)
      throw new AppError(
        422,
        "INVALID_DEPENDENCY",
        "Dependency must belong to the same segment.",
      );
    const queue = [dependencyId];
    const seen = new Set<string>();
    while (queue.length) {
      const current = queue.pop()!;
      if (current === id)
        throw new AppError(
          409,
          "DEPENDENCY_CYCLE",
          "Dependency would create a cycle.",
        );
      if (seen.has(current)) continue;
      seen.add(current);
      queue.push(
        ...(
          await tx.applicationDependency.findMany({
            where: { applicationId: current },
            select: { dependencyId: true },
          })
        ).map((d) => d.dependencyId),
      );
    }
  }
  for (const ref of data.technologyRefs ?? []) {
    const technology = await tx.technology.findUnique({
      where: { id: ref },
      select: {
        applications: {
          select: { application: { select: { id: true, segmentId: true } } },
        },
      },
    });
    if (!technology)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Technology does not exist.",
      );
    for (const mapping of technology.applications) {
      authorize(
        actor,
        "applications",
        "View",
        mapping.application.segmentId,
        mapping.application.id,
      );
      if (mapping.application.segmentId !== data.segmentId)
        throw new AppError(
          422,
          "CROSS_SCOPE_REFERENCE",
          "Technology mappings must belong to this segment.",
        );
    }
  }
  for (const ref of data.apiServiceRefs) {
    const asset = await tx.apiService.findUnique({
      where: { id: ref },
      select: { applicationId: true },
    });
    if (!asset || asset.applicationId !== id)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "API must belong to this application.",
      );
  }
  for (const ref of data.ownershipContacts) {
    const mapped =
      id &&
      (await tx.applicationContact.findUnique({
        where: {
          applicationId_contactId: { applicationId: id, contactId: ref },
        },
      }));
    if (!mapped)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Contact must be mapped to this application.",
      );
  }
  for(const ref of data.environmentRefs){const env=await repo.environment(tx,ref);if(!env||env.segmentId!==data.segmentId||!can(actor,"environments","View",env.segmentId,id) || (env && !env.applications.every(m=>can(actor,"environments","Edit",env.segmentId,m.applicationId))))throw new AppError(422,"INVALID_REFERENCE","Environment must be accessible in this segment.");}
  for (const suiteId of data.testSuiteRefs) {
    const suite = await tx.testSuite.findUnique({where:{id:suiteId},select:{applicationId:true}});
    if(!suite || suite.applicationId !== id || !can(actor,"repository","View",data.segmentId,suite.applicationId)) throw new AppError(422,"INVALID_REFERENCE","Suite must be accessible and belong to this application.");
  }
  if (data.lifecycleStatus === "Retired" && data.lifecycleStage !== "Retiring")
    throw new AppError(
      422,
      "INVALID_LIFECYCLE",
      "Retired applications must use Retiring stage.",
    );
}
/** Persist a complete application and its audit atomically. */
export async function createApplication(
  actor: Actor,
  input: unknown,
  requestId: string,
) {
  const data = schema.applicationSchema.parse(input);
  authorize(actor, "applications", "Create", data.segmentId);
  return repo.transaction(async (tx) => {
    await repo.environmentLock(tx);
    await relationships(tx, actor, data);
    const { dependencies, lifecycleStage, technologyRefs, testSuiteRefs, environmentRefs, ...fields } = data;
    const row = await tx.application.create({
      data: {
        ...fields,
        ...(technologyRefs
          ? {
              technologies: {
                create: technologyRefs.map((technologyId) => ({
                  technologyId,
                })),
              },
            }
          : {}),
        lifecycleStage:
          lifecycleStage === "Pre-Prod" ? "PreProd" : lifecycleStage,
        dependencies: {
          create: dependencies.map((dependencyId) => ({ dependencyId })),
        },
      },
      select: repo.applicationSelect,
    });
    await repo.mapEnvironments(tx,row.id,environmentRefs);
    const mapped=await tx.application.findUniqueOrThrow({where:{id:row.id},select:repo.applicationSelect});
    await audit(tx, "ApplicationCreated", requestId, actor.userId, row.id);
    return dto(mapped, actor);
  });
}
/** Compare versions under serializable isolation and restrict scope moves with assignments. */
export async function patchApplication(
  actor: Actor,
  id: string,
  input: unknown,
  requestId: string,
) {
  schema.uuid.parse(id);
  const patch = schema.patchApplicationSchema.parse(input);
  return repo.transaction(async (tx) => {
    await repo.environmentLock(tx);
    const old = await tx.application.findUnique({
      where: { id },
      select: repo.applicationSelect,
    });
    if (!old) throw new AppError(404, "NOT_FOUND", "Application not found.");
    authorize(actor, "applications", "Edit", old.segmentId, id);
    if (old.version !== patch.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload before editing.",
      );
    const merged = schema.applicationSchema.parse({
      ...Object.fromEntries(
        Object.keys(schema.applicationSchema.shape).map((k) => [
          k,
          (dto(old, actor) as Record<string, unknown>)[k],
        ]),
      ),
      // Merge from complete persisted references, never from a visibility-redacted DTO.
      technologyRefs: old.technologies.map((t) => t.technology.id),
      ownershipContacts: old.ownershipContacts,
      apiServiceRefs: old.apiServiceRefs,
      testSuiteRefs: old.suiteMappings.map(m => m.suite.id),
      environmentRefs: old.environmentMappings.map(m=>m.environmentId),
      dependencies: old.dependencies.map((d) => d.dependencyId),
      ...Object.fromEntries(
        Object.entries(patch).filter(([k]) => k !== "version"),
      ),
    });
    if (merged.segmentId !== old.segmentId) {
      authorize(actor, "applications", "Create", merged.segmentId);
      if (
        old.demands.length ||
        old.environmentMappings.length ||
        (await tx.release.count({ where: { applicationId: id } })) ||
        (await tx.requirement.count({ where: { applicationId: id } })) ||
        (await tx.story.count({ where: { applicationId: id } })) ||
        (await tx.defect.count({ where: { applicationId: id } })) ||
        (await tx.sprintSnapshot.count({ where: { applicationId: id } })) ||
        (await tx.testCase.count({where:{applicationId:id}})) ||
        (await tx.testSuite.count({where:{applicationId:id}})) ||
        (await tx.userScope.count({ where: { applicationId: id } })) ||
        (await tx.apiService.count({ where: { applicationId: id } })) ||
        (await tx.applicationTechnology.count({
          where: { applicationId: id },
        })) ||
        (await tx.applicationContact.count({ where: { applicationId: id } })) ||
        (await tx.applicationDependency.count({
          where: { OR: [{ applicationId: id }, { dependencyId: id }] },
        }))
      )
        throw new AppError(
          409,
          "RELATED_RECORDS",
          "Assigned or connected applications cannot change segment.",
        );
    }
    await relationships(tx, actor, merged, id);
    const { dependencies, lifecycleStage, technologyRefs, testSuiteRefs, environmentRefs, ...fields } = merged;
    await repo.mapEnvironments(tx,id,environmentRefs);
    await tx.applicationSuite.deleteMany({where:{applicationId:id}});
    for(const suiteId of testSuiteRefs) await tx.applicationSuite.create({data:{applicationId:id,suiteId}});
    if (technologyRefs) {
      await tx.applicationTechnology.deleteMany({
        where: { applicationId: id, technologyId: { notIn: technologyRefs } },
      });
      for (const technologyId of technologyRefs)
        await tx.applicationTechnology.upsert({
          where: {
            applicationId_technologyId: { applicationId: id, technologyId },
          },
          update: {},
          create: { applicationId: id, technologyId },
        });
    }
    await tx.applicationDependency.deleteMany({
      where: { applicationId: id, dependencyId: { notIn: dependencies } },
    });
    const row = await tx.application.update({
      where: { id, version: patch.version },
      data: {
        ...fields,
        lifecycleStage:
          lifecycleStage === "Pre-Prod" ? "PreProd" : lifecycleStage,
        version: { increment: 1 },
        dependencies: {
          connectOrCreate: dependencies.map((dependencyId) => ({
            where: {
              applicationId_dependencyId: { applicationId: id, dependencyId },
            },
            create: { dependencyId },
          })),
        },
      },
      select: repo.applicationSelect,
    });
    await audit(tx, "ApplicationUpdated", requestId, actor.userId, id);
    return dto(row, actor);
  });
}
/** Restrict destructive deletion to unassigned, disconnected non-production records. */
export async function deleteApplication(
  actor: Actor,
  id: string,
  input: unknown,
  requestId: string,
) {
  schema.uuid.parse(id);
  const { version } = schema.deleteSchema.parse(input);
  return repo.transaction(async (tx) => {
    const row = await tx.application.findUnique({ where: { id } });
    if (!row) throw new AppError(404, "NOT_FOUND", "Application not found.");
    authorize(actor, "applications", "Delete", row.segmentId, id);
    if (row.version !== version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload first.",
      );
    if (
      row.lifecycleStage === "Production" ||
      (await tx.testCase.count({where:{applicationId:id}})) ||
        (await tx.testSuite.count({where:{applicationId:id}})) ||
        (await tx.userScope.count({ where: { applicationId: id } })) ||
      (await tx.applicationDependency.count({
        where: { OR: [{ applicationId: id }, { dependencyId: id }] },
      })) ||
      row.environmentRefs.length ||
      row.testSuiteRefs.length ||
      row.apiServiceRefs.length ||
      (await tx.apiService.count({ where: { applicationId: id } })) ||
      (await tx.applicationTechnology.count({
        where: { applicationId: id },
      })) ||
      (await tx.applicationContact.count({ where: { applicationId: id } }))
    )
      throw new AppError(
        409,
        "RELATED_RECORDS",
        "Retire production or related applications instead of deleting them.",
      );
    // Resolve deletion scope while live; history keeps its independent identity FK.
    await audit(tx, "ApplicationDeleted", requestId, actor.userId, id);
    await tx.application.delete({ where: { id, version } });
  });
}
/** Limit selectors to explicitly permitted segments, including application-only metadata access. */
export async function listSegments(actor: Actor, input: unknown) {
  const q = schema.listSchema.parse(input);
  const permitted = actor.scopes
    .filter(
      (s) =>
        can(actor, "segments", "View", s.segmentId) ||
        can(
          actor,
          "applications",
          "View",
          s.segmentId,
          s.applicationId ?? undefined,
        ),
    )
    .map((s) => s.segmentId);
  const global =
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "segments" && p.permission === "View",
    );
  return repo.segments(
    {
      AND: [
        global ? {} : { id: { in: permitted } },
        q.segmentId ? { id: q.segmentId } : {},
        q.q ? { name: { contains: q.q, mode: "insensitive" } } : {},
      ],
    },
    q.page,
    q.pageSize,
    q.direction,
  );
}
/** Read segment metadata without leaking application totals. */
export async function getSegment(actor: Actor, id: string) {
  schema.uuid.parse(id);
  const row = await repo.db.segment.findUnique({
    where: { id },
    select: repo.segmentSelect,
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Segment not found.");
  if (
    !can(actor, "segments", "View", id) &&
    !actor.scopes.some(
      (s) =>
        s.segmentId === id &&
        can(actor, "applications", "View", id, s.applicationId ?? undefined),
    )
  )
    throw new AppError(403, "FORBIDDEN", "Segment access denied.");
  return row;
}
/** Create segments only with an explicit global persisted grant. */
export async function createSegment(
  actor: Actor,
  input: unknown,
  requestId: string,
) {
  const data = schema.segmentSchema.parse(input);
  if (!actor.platformAdmin)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Global segment creation requires administrator access.",
    );
  authorize(actor, "segments", "Create", "");
  return repo.transaction(async (tx) => {
    const row = await tx.segment.create({ data, select: repo.segmentSelect });
    await audit(tx, "SegmentCreated", requestId, actor.userId, row.id);
    return row;
  });
}
/** Version segment edits and record their audit in the same commit. */
export async function patchSegment(
  actor: Actor,
  id: string,
  input: unknown,
  requestId: string,
) {
  schema.uuid.parse(id);
  const { name, version } = schema.patchSegmentSchema.parse(input);
  return repo.transaction(async (tx) => {
    const row = await tx.segment.findUnique({ where: { id } });
    if (!row) throw new AppError(404, "NOT_FOUND", "Segment not found.");
    authorize(actor, "segments", "Edit", id);
    if (row.version !== version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload first.",
      );
    const updated = await tx.segment.update({
      where: { id, version },
      data: { name, version: { increment: 1 } },
      select: repo.segmentSelect,
    });
    await audit(tx, "SegmentUpdated", requestId, actor.userId, id);
    return updated;
  });
}
