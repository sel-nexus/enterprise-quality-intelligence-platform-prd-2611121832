/** Persist typed domain mappings and idempotent source-derived associations. */
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
export type Tx = Prisma.TransactionClient;
export const nodeInclude = {
  application: true,
  apiService: true,
  requirement: true,
  story: true,
  testCase: true,
  suite: true,
  execution: true,
  defect: true,
  environment: { include: { applications: true } },
  dataSet: true,
  release: true,
  deployment: true,
  incident: true,
  person: {
    select: { id: true, name: true, status: true, version: true, scopes: true },
  },
  contact: { include: { applications: true } },
  policy: true,
  context: true,
} satisfies Prisma.GraphNodeInclude;
export type Node = Prisma.GraphNodeGetPayload<{ include: typeof nodeInclude }>;
/** Synchronize a bounded application slice from real source rows; never synthesize domain facts. */
export async function sync(tx: Tx, applicationId: string, actor: Actor) {
  const app = await tx.application.findUniqueOrThrow({
    where: { id: applicationId },
  });
  let truncated = false;
  const reasons = new Set<string>();
  const allowed = (resource: string) =>
    can(actor, "graph", "View", app.segmentId, app.id) &&
    can(actor, resource, "View", app.segmentId, app.id);
  /** Record every secondary collection cap rather than silently dropping evidence. */
  function bounded<T>(rows: T[], cap: number, reason: string): T[] {
    if (rows.length > cap) {
      truncated = true;
      reasons.add(reason);
    }
    return rows.slice(0, cap);
  }
  /** Map only currently assigned active owners with current display/version metadata. */
  async function person(id: string) {
    if (!allowed("applications")) return;
    const user = await tx.user.findFirst({
      where: {
        id,
        status: "Active",
        scopes: {
          some: {
            segmentId: app.segmentId,
            OR: [{ applicationId: null }, { applicationId: app.id }],
          },
        },
      },
    });
    if (user)
      return put(
        "People",
        "personId",
        user.id,
        user.name,
        user.version,
        "applications",
      );
  }

  const nodes = new Map<string, string>();
  /** Atomically reconcile the exact source identity, advancing its version only on change.
   * Notes: The column is selected exclusively from this internal allowlist, never user input.
   */
  async function put(
    kind: string,
    field: string,
    id: string,
    label: string,
    version: number,
    resource: string,
    scopeId = applicationId,
  ) {
    const columns: Record<string, string> = {
      applicationRefId: "application_ref_id",
      apiServiceId: "api_service_id",
      requirementId: "requirement_id",
      storyId: "story_id",
      testCaseId: "test_case_id",
      suiteId: "suite_id",
      executionId: "execution_id",
      defectId: "defect_id",
      environmentId: "environment_id",
      dataSetId: "data_set_id",
      releaseId: "release_id",
      deploymentId: "deployment_id",
      incidentId: "incident_id",
      personId: "person_id",
      contactId: "contact_id",
      policyId: "policy_id",
      contextId: "context_id",
    };
    const column = columns[field];
    if (!column) throw new Error("Unsupported graph source identity");
    const sourceColumn = Prisma.raw('"' + column + '"');
    const [row] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO graph_nodes (id, application_id, kind, ${sourceColumn}, label, source_version, source_resource, updated_at)
      VALUES (${randomUUID()}::uuid, ${scopeId}::uuid, ${kind}, ${id}::uuid, ${label.slice(0, 160)}, ${version}, ${resource}, now())
      ON CONFLICT (${sourceColumn}, application_id, kind) DO UPDATE
      SET label = EXCLUDED.label, source_version = EXCLUDED.source_version,
          source_resource = EXCLUDED.source_resource, updated_at = now(),
          version = graph_nodes.version + CASE WHEN graph_nodes.source_version <> EXCLUDED.source_version THEN 1 ELSE 0 END
      RETURNING id`);
    nodes.set(kind + ":" + id, row.id);
    return row.id;
  }
  await put(
    "Application",
    "applicationRefId",
    app.id,
    app.name,
    app.version,
    "applications",
  );
  const groups = [
    [
      "API",
      "apiServiceId",
      "applications",
      bounded(
        allowed("applications")
          ? await tx.apiService.findMany({
              where: { applicationId },
              take: 201,
            })
          : [],
        200,
        "source-apiService-limit",
      ),
    ],
    [
      "Requirement",
      "requirementId",
      "repository",
      bounded(
        allowed("repository")
          ? await tx.requirement.findMany({
              where: { applicationId },
              take: 201,
            })
          : [],
        200,
        "source-requirement-limit",
      ),
    ],
    [
      "Story",
      "storyId",
      "repository",
      bounded(
        allowed("repository")
          ? await tx.story.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-story-limit",
      ),
    ],
    [
      "TestCase",
      "testCaseId",
      "repository",
      bounded(
        allowed("repository")
          ? await tx.testCase.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-testCase-limit",
      ),
    ],
    [
      "Suite",
      "suiteId",
      "repository",
      bounded(
        allowed("repository")
          ? await tx.testSuite.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-testSuite-limit",
      ),
    ],
    [
      "Execution",
      "executionId",
      "execution",
      bounded(
        allowed("execution")
          ? await tx.execution.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-execution-limit",
      ),
    ],
    [
      "Defect",
      "defectId",
      "repository",
      bounded(
        allowed("repository")
          ? await tx.defect.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-defect-limit",
      ),
    ],
    [
      "Environment",
      "environmentId",
      "environments",
      bounded(
        allowed("environments")
          ? await tx.environment.findMany({
              where: { applications: { some: { applicationId } } },
              take: 201,
            })
          : [],
        200,
        "source-environment-limit",
      ),
    ],
    [
      "DataSet",
      "dataSetId",
      "testdata",
      bounded(
        allowed("testdata")
          ? await tx.dataSet.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-dataSet-limit",
      ),
    ],
    [
      "Release",
      "releaseId",
      "releases",
      bounded(
        allowed("releases")
          ? await tx.release.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-release-limit",
      ),
    ],
    [
      "Deployment",
      "deploymentId",
      "production",
      bounded(
        allowed("production")
          ? await tx.deployment.findMany({
              where: { applicationId },
              take: 201,
            })
          : [],
        200,
        "source-deployment-limit",
      ),
    ],
    [
      "Incident",
      "incidentId",
      "production",
      bounded(
        allowed("production")
          ? await tx.postDeploymentEvent.findMany({
              where: { applicationId, kind: "Incident" },
              take: 201,
            })
          : [],
        200,
        "source-postDeploymentEvent-limit",
      ),
    ],
    [
      "Policy",
      "policyId",
      "governance",
      bounded(
        allowed("governance")
          ? await tx.procedure.findMany({ where: { applicationId }, take: 201 })
          : [],
        200,
        "source-procedure-limit",
      ),
    ],
  ] as const;
  const desired = new Set<string>();
  /** Reconcile an association only when both real mapped endpoints exist. */
  async function edge(a: string, b: string, kind: string) {
    const sourceId = nodes.get(a),
      targetId = nodes.get(b);
    if (!sourceId || !targetId || sourceId === targetId) return;
    const key = sourceId + ":" + targetId + ":" + kind;
    desired.add(key);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO graph_edges (id, source_id, target_id, kind, provenance, reason, updated_at)
      VALUES (${randomUUID()}::uuid, ${sourceId}::uuid, ${targetId}::uuid, ${kind}, 'domain-v1',
        'Recorded source foreign-key association; causality not established', now())
      ON CONFLICT (source_id, target_id, kind) DO NOTHING`);
  }
  for (const [base, field, resource, rows] of groups) {
    if (rows.length > 200) {
      truncated = true;
      reasons.add("source-" + base + "-limit");
    }
    for (const row of rows.slice(0, 200)) {
      const kind =
        base === "API" && "type" in row && row.type === "Service"
          ? "Service"
          : base;
      await put(
        kind,
        field,
        row.id,
        "name" in row ? row.name : row.code,
        row.version,
        resource,
      );
      await edge("Application:" + app.id, kind + ":" + row.id, "Impact");
      if ("ownerId" in row) {
        await person(row.ownerId);
        await edge("People:" + row.ownerId, kind + ":" + row.id, "Ownership");
      }
    }
  }
  for (const t of bounded(
    allowed("repository")
      ? await tx.testCase.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-testCase-limit",
  )) {
    if (t.linkedRequirementId)
      await edge(
        "Requirement:" + t.linkedRequirementId,
        "TestCase:" + t.id,
        "Coverage",
      );
    if (t.linkedStoryId)
      await edge("Story:" + t.linkedStoryId, "TestCase:" + t.id, "Coverage");
    if (t.linkedReleaseId)
      await edge("TestCase:" + t.id, "Release:" + t.linkedReleaseId, "Impact");
  }
  for (const s of bounded(
    allowed("repository")
      ? await tx.story.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-story-limit",
  ))
    if (s.requirementId)
      await edge(
        "Requirement:" + s.requirementId,
        "Story:" + s.id,
        "Traceability",
      );
  for (const m of bounded(
    allowed("repository")
      ? await tx.suiteMembership.findMany({
          where: { suite: { applicationId } },
          take: 1001,
        })
      : [],
    1000,
    "source-suite-memberships-limit",
  )) {
    await edge("TestCase:" + m.testId, "Suite:" + m.suiteId, "Traceability");
  }
  for (const m of bounded(
    allowed("releases") && allowed("repository")
      ? await tx.releaseSuite.findMany({
          where: { release: { applicationId } },
          take: 1001,
        })
      : [],
    1000,
    "source-release-suites-limit",
  ))
    await edge("Suite:" + m.suiteId, "Release:" + m.releaseId, "Impact");
  for (const e of bounded(
    allowed("execution")
      ? await tx.execution.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-execution-limit",
  )) {
    await edge("Suite:" + e.suiteId, "Execution:" + e.id, "Traceability");
    if (e.releaseId)
      await edge("Execution:" + e.id, "Release:" + e.releaseId, "Impact");
    if (e.environmentId)
      await edge(
        "Environment:" + e.environmentId,
        "Execution:" + e.id,
        "Dependency",
      );
  }
  for (const d of bounded(
    allowed("production")
      ? await tx.deployment.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-deployment-limit",
  ))
    await edge("Release:" + d.releaseId, "Deployment:" + d.id, "Impact");
  for (const e of bounded(
    allowed("production")
      ? await tx.postDeploymentEvent.findMany({
          where: { applicationId, kind: "Incident" },
          take: 201,
        })
      : [],
    200,
    "source-postDeploymentEvent-limit",
  )) {
    await edge("Deployment:" + e.deploymentId, "Incident:" + e.id, "Impact");
    if (e.testId)
      await edge("TestCase:" + e.testId, "Incident:" + e.id, "Traceability");
    if (e.executionId)
      await edge(
        "Execution:" + e.executionId,
        "Incident:" + e.id,
        "Traceability",
      );
  }
  for (const d of bounded(
    allowed("repository")
      ? await tx.defect.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-defect-limit",
  )) {
    if (d.testId)
      await edge("TestCase:" + d.testId, "Defect:" + d.id, "Traceability");
    if (d.storyId) await edge("Story:" + d.storyId, "Defect:" + d.id, "Impact");
  }
  for (const d of bounded(
    allowed("testdata")
      ? await tx.dataSet.findMany({
          where: { applicationId },
          take: 201,
        })
      : [],
    200,
    "source-dataSet-limit",
  ))
    await edge(
      "Environment:" + d.environmentId,
      "DataSet:" + d.id,
      "Dependency",
    );
  for (const m of bounded(
    allowed("testdata") && allowed("repository")
      ? await tx.dataSetSuite.findMany({
          where: { dataset: { applicationId } },
          take: 1001,
        })
      : [],
    1000,
    "source-dataset-suites-limit",
  ))
    await edge("DataSet:" + m.datasetId, "Suite:" + m.suiteId, "Dependency");
  for (const m of bounded(
    allowed("execution") && allowed("repository")
      ? await tx.executionResult.findMany({
          where: { execution: { applicationId } },
          take: 1001,
        })
      : [],
    1000,
    "source-execution-results-limit",
  )) {
    await edge(
      "TestCase:" + m.testId,
      "Execution:" + m.executionId,
      "Traceability",
    );
    if (m.defectId)
      await edge(
        "Execution:" + m.executionId,
        "Defect:" + m.defectId,
        "Traceability",
      );
  }
  if (allowed("applications")) {
    for (const id of [
      app.businessOwnerId,
      app.technologyOwnerId,
      app.qeOwnerId,
    ])
      if (id) {
        await person(id);
        await edge("People:" + id, "Application:" + app.id, "Ownership");
      }
    for (const mapping of bounded(
      await tx.applicationContact.findMany({
        where: { applicationId },
        include: { contact: true },
        take: 1001,
      }),
      1000,
      "source-contacts-limit",
    )) {
      if (mapping.contact.userId) {
        await person(mapping.contact.userId);
        await edge(
          "People:" + mapping.contact.userId,
          "Application:" + app.id,
          "Ownership",
        );
      } else {
        await put(
          "People",
          "contactId",
          mapping.contact.id,
          mapping.contact.name,
          mapping.contact.version,
          "applications",
        );
        await edge(
          "People:" + mapping.contact.id,
          "Application:" + app.id,
          "Ownership",
        );
      }
    }
    for (const mapping of bounded(
      await tx.applicationDependency.findMany({
        where: { applicationId, dependency: scopeWhere(actor, "applications") },
        include: { dependency: true },
        take: 1001,
      }),
      1000,
      "source-application-dependencies-limit",
    )) {
      const dependency = mapping.dependency;
      await put(
        "Application",
        "applicationRefId",
        dependency.id,
        dependency.name,
        dependency.version,
        "applications",
        dependency.id,
      );
      await edge(
        "Application:" + app.id,
        "Application:" + dependency.id,
        "Dependency",
      );
    }
    /** Persist metadata identities for pipeline references, never assert a live pipeline. */
    async function pipeline(key: string, executionId?: string) {
      const [context] = await tx.$queryRaw<
        { id: string; name: string; version: number }[]
      >(Prisma.sql`
        INSERT INTO graph_contexts (id, application_id, kind, key, name, updated_at)
        VALUES (${randomUUID()}::uuid, ${applicationId}::uuid, 'Pipeline', ${key},
          'Recorded pipeline reference (not live)', now())
        ON CONFLICT (application_id, kind, key) DO UPDATE SET key = EXCLUDED.key
        RETURNING id, name, version`);
      await put(
        "Pipeline",
        "contextId",
        context.id,
        context.name,
        context.version,
        "applications",
      );
      await edge(
        "Pipeline:" + context.id,
        executionId ? "Execution:" + executionId : "Application:" + app.id,
        "Dependency",
      );
    }
    if (app.pipelineLink) await pipeline(app.pipelineLink);
    if (allowed("execution"))
      for (const e of bounded(
        await tx.execution.findMany({ where: { applicationId }, take: 201 }),
        200,
        "source-pipeline-executions-limit",
      ))
        if (e.pipelineReference) await pipeline(e.pipelineReference, e.id);
    for (const context of bounded(
      await tx.graphContext.findMany({ where: { applicationId }, take: 201 }),
      200,
      "source-contexts-limit",
    )) {
      await put(
        context.kind,
        "contextId",
        context.id,
        context.name,
        context.version,
        "applications",
      );
      if (context.kind !== "Pipeline")
        await edge(
          context.kind + ":" + context.id,
          "Application:" + app.id,
          "Ownership",
        );
    }
  }
  if (allowed("environments"))
    for (const mapping of bounded(
      await tx.environmentDependency.findMany({
        where: {
          environment: { applications: { some: { applicationId } } },
          dependency: { applications: { some: { applicationId } } },
        },
        take: 1001,
      }),
      1000,
      "source-environment-dependencies-limit",
    ))
      await edge(
        "Environment:" + mapping.environmentId,
        "Environment:" + mapping.dependencyId,
        "Dependency",
      );
  const targetScopes = new Map<string, string[]>();
  for (const resource of [
    "applications",
    "repository",
    "execution",
    "environments",
    "testdata",
    "releases",
    "production",
    "governance",
  ])
    targetScopes.set(
      resource,
      (
        await tx.application.findMany({
          where: scopeWhere(actor, resource),
          select: { id: true },
        })
      ).map((a) => a.id),
    );
  const old = await tx.graphEdge.findMany({
    where: {
      provenance: "domain-v1",
      source: {
        applicationId,
        sourceResource: {
          in: [
            "applications",
            "repository",
            "execution",
            "environments",
            "testdata",
            "releases",
            "production",
            "governance",
          ].filter(allowed),
        },
      },
      target: {
        OR: [
          "applications",
          "repository",
          "execution",
          "environments",
          "testdata",
          "releases",
          "production",
          "governance",
        ].map((resource) => ({
          sourceResource: resource,
          AND: [{ applicationId: { in: targetScopes.get(resource) ?? [] } }],
        })),
        sourceResource: {
          in: [
            "applications",
            "repository",
            "execution",
            "environments",
            "testdata",
            "releases",
            "production",
            "governance",
          ].filter(allowed),
        },
      },
    },
    include: { source: true, target: true },
    take: 5001,
  });
  if (old.length > 5000) {
    truncated = true;
    reasons.add("source-reconciliation-limit");
  }
  if (!truncated)
    for (const e of old)
      if (
        allowed(e.source.sourceResource) &&
        allowed(e.target.sourceResource) &&
        !desired.has(e.sourceId + ":" + e.targetId + ":" + e.kind)
      )
        await tx.graphEdge.delete({ where: { id: e.id } });
  return { truncated, truncationReasons: [...reasons] };
}
/** Translate assigned scope grants into a database predicate before any scan limit. */
export function scopeWhere(
  actor: Actor,
  resource: string,
): Prisma.ApplicationWhereInput {
  const grant = (ps: Actor["permissions"], r: string) =>
    ps.some((p) => p.resource === r && p.permission === "View");
  const scope = (r: string): Prisma.ApplicationWhereInput =>
    actor.platformAdmin && grant(actor.permissions, r)
      ? {}
      : {
          OR: actor.scopes
            .filter(
              (s) =>
                grant(s.permissions, r) &&
                (s.role !== "Vendor Partner" || s.applicationId !== null),
            )
            .map((s) => ({
              segmentId: s.segmentId,
              ...(s.applicationId ? { id: s.applicationId } : {}),
            })),
        };
  return { AND: [scope("graph"), scope(resource)] };
}
/** Resolve valid authorized identities without allowing hidden rows to consume scan caps. */
export async function authorizedIds(
  tx: Tx,
  actor: Actor,
  applicationId?: string,
) {
  const clauses: Prisma.Sql[] = [];
  for (const resource of [
    "applications",
    "repository",
    "execution",
    "environments",
    "testdata",
    "releases",
    "production",
    "governance",
  ]) {
    const apps = await tx.application.findMany({
      where: {
        AND: [
          scopeWhere(actor, resource),
          ...(applicationId ? [{ id: applicationId }] : []),
        ],
      },
      select: { id: true },
    });
    if (apps.length)
      clauses.push(
        Prisma.sql`(source_resource=${resource} AND application_id IN (${Prisma.join(apps.map((a) => Prisma.sql`${a.id}::uuid`))}) )`,
      );
  }
  if (!clauses.length) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT id FROM graph_nodes n WHERE (${Prisma.join(clauses, " OR ")}) AND graph_reference_valid(n)`,
  );
  return rows.map((row) => row.id);
}
/** Fetch authorized incident edges only; both endpoints must pass before the scan cap. */
export function adjacent(
  tx: Tx,
  ids: string[],
  kinds: string[],
  authorized: string[],
) {
  return tx.graphEdge.findMany({
    where: {
      retired: false,
      kind: { in: kinds },
      sourceId: { in: authorized },
      targetId: { in: authorized },
      OR: [{ sourceId: { in: ids } }, { targetId: { in: ids } }],
    },
    include: {
      source: { include: nodeInclude },
      target: { include: nodeInclude },
    },
    orderBy: { id: "asc" },
    take: 1001,
  });
}
