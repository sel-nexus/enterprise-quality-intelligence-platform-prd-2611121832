/** Keep personal persistence, current session reads and compare-and-swap writes in named repository operations. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { userInclude } from "../identity/repository";
export const profileSelect = {
  id: true,
  name: true,
  email: true,
  contactEmail: true,
  contactPhone: true,
  version: true,
  role: { select: { name: true } },
} satisfies Prisma.UserSelect;
/** Commit personal changes and audit together. */
export function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return db.$transaction(work);
}
/** Requery the session and assignments instead of trusting a retained actor. */
export function session(tx: Prisma.TransactionClient, id: string) {
  return tx.session.findUnique({
    where: { id },
    include: { user: { include: userInclude } },
  });
}
/** Read only safe own-user fields. */
export function profile(tx: Prisma.TransactionClient, userId: string) {
  return tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: profileSelect,
  });
}
/** Fence concurrent own profile edits. */
export function patchProfile(
  tx: Prisma.TransactionClient,
  userId: string,
  version: number,
  data: Prisma.UserUpdateManyMutationInput,
) {
  return tx.user.updateMany({
    where: { id: userId, version },
    data: { ...data, version: { increment: 1 } },
  });
}
/** Read or initialize an additive personal preference row. */
export function preferences(tx: Prisma.TransactionClient, userId: string) {
  return tx.userPreference.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}
/** Fence concurrent preference edits. */
export function patchPreferences(
  tx: Prisma.TransactionClient,
  userId: string,
  version: number,
  data: Prisma.InputJsonObject,
) {
  return tx.userPreference.updateMany({
    where: { userId, version },
    data: { settings: data, version: { increment: 1 } },
  });
}
/** Read only bookmarks owned by the authenticated user. */
export function bookmarks(tx: Prisma.TransactionClient, userId: string, skip = 0, take = 100) {
  return tx.bookmark.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip, take,
  });
}
/** Insert a validated internal destination. */
export function createBookmark(
  tx: Prisma.TransactionClient,
  userId: string,
  name: string,
  path: string,
  segmentId: string | null,
  applicationId: string | null,
) {
  return tx.bookmark.create({
    data: { userId, name, path, segmentId, applicationId },
  });
}
/** Delete only an owned bookmark with its expected version. */
export function deleteBookmark(
  tx: Prisma.TransactionClient,
  userId: string,
  id: string,
  version: number,
) {
  return tx.bookmark.deleteMany({ where: { userId, id, version } });
}
/** Resolve an existing application before checking its authorized segment. */
export function application(tx: Prisma.TransactionClient, id: string) {
  return tx.application.findUnique({
    where: { id },
    select: { id: true, segmentId: true },
  });
}
/** Resolve a segment without disclosing its label. */
export function segment(tx: Prisma.TransactionClient, id: string) {
  return tx.segment.findUnique({ where: { id }, select: { id: true } });
}

/** Look up one owned bookmark without scanning or exposing other owners. */
export function bookmark(tx: Prisma.TransactionClient, userId: string, id: string) {
  return tx.bookmark.findFirst({where:{userId,id}});
}

/** Resolve actual linked records into scopes before a URL can be persisted or projected. */
export async function linkedScopes(tx: Prisma.TransactionClient, pathname: string, params: URLSearchParams) {
  const scopes: {segmentId?: string; applicationId?: string | null}[] = [];
  const add = (row: {segmentId?: string; applicationId?: string | null} | null) => {
    if (!row) throw new Error("Missing saved destination record");
    scopes.push(row);
  };
  for (const key of ["releaseId", "environmentId", "deploymentId", "procedureId", "agentId", "nodeId", "scenarioId"]) {
    const id = params.get(key); if (!id) continue;
    switch (key) {
      case "releaseId": add(await tx.release.findUnique({where:{id},select:{segmentId:true,applicationId:true}})); break;
      case "environmentId": add(await tx.environment.findUnique({where:{id},select:{segmentId:true}})); break;
      case "deploymentId": add(await tx.deployment.findUnique({where:{id},select:{applicationId:true}})); break;
      case "procedureId": add(await tx.procedure.findUnique({where:{id},select:{segmentId:true,applicationId:true}})); break;
      case "agentId": add(await tx.agent.findUnique({where:{id},select:{applicationId:true}})); break;
      case "nodeId": add(await tx.graphNode.findUnique({where:{id},select:{applicationId:true}})); break;
      case "scenarioId": add(await tx.capacityScenario.findUnique({where:{id},select:{segmentId:true,applicationId:true}})); break;
    }
  }
  const id = params.get("detail") ?? params.get("id");
  if (!id) return scopes;
  const where = {id};
  const app = {applicationId:true} as const;
  const both = {segmentId:true,applicationId:true} as const;
  switch (pathname) {
    case "/applications": { const row = await tx.application.findUnique({where,select:{id:true,segmentId:true}}); add(row && {segmentId:row.segmentId,applicationId:row.id}); break; }
    case "/application-assets":
      switch (params.get("kind") ?? "apis") {
        case "apis": add(await tx.apiService.findUnique({where,select:app})); break;
        case "dependencies": { const row = await tx.applicationDependency.findUnique({where,select:{applicationId:true,dependencyId:true}}); add(row && {applicationId:row.applicationId}); if(row) add({applicationId:row.dependencyId}); break; }
        case "technologies": { const row = await tx.technology.findUnique({where,include:{applications:true}}); if (!row || !row.applications.length) throw new Error("Missing saved destination record"); row.applications.forEach(v => add(v)); break; }
        case "contacts": { const row = await tx.contact.findUnique({where,include:{applications:true}}); if (!row || !row.applications.length) throw new Error("Missing saved destination record"); row.applications.forEach(v => add(v)); break; }
      } break;
    case "/repository": add(params.get("tab") === "suites" ? await tx.testSuite.findUnique({where,select:app}) : await tx.testCase.findUnique({where,select:app})); break;
    case "/sprint": add(params.get("tab") === "defects" ? await tx.defect.findUnique({where,select:app}) : params.get("tab") === "requirements" ? await tx.requirement.findUnique({where,select:app}) : await tx.story.findUnique({where,select:app})); break;
    case "/executions": add(await tx.execution.findUnique({where,select:both})); break;
    case "/environments": add(await tx.environment.findUnique({where,select:{segmentId:true}})); break;
    case "/testdata": add(params.get("tab") === "requests" ? await tx.dataRequest.findUnique({where,select:both}) : await tx.dataSet.findUnique({where,select:both})); break;
    case "/releases": add(await tx.release.findUnique({where,select:both})); break;
    case "/governance":
      switch(params.get("kind") ?? "procedures") {
        case "procedures": add(await tx.procedure.findUnique({where,select:both})); break;
        case "approvals": add(await tx.approval.findUnique({where,select:both})); break;
        case "waivers": add(await tx.waiver.findUnique({where,select:both})); break;
        case "risk-acceptances": add(await tx.riskAcceptance.findUnique({where,select:both})); break;
        case "policy-exceptions": add(await tx.policyException.findUnique({where,select:both})); break;
      } break;
    case "/integrations": add(await tx.integration.findUnique({where,select:both})); break;
    case "/production": add(params.get("tab") === "events" ? await tx.postDeploymentEvent.findUnique({where,select:app}) : params.get("tab") === "lessons" ? await tx.lesson.findUnique({where,select:app}) : await tx.deployment.findUnique({where,select:app})); break;
    case "/agents": add(params.get("tab") === "runs" ? await tx.agentRun.findUnique({where,select:app}) : await tx.agent.findUnique({where,select:app})); break;
    case "/demand": add(await tx.demand.findUnique({where,select:both})); break;
  }
  return scopes;
}
