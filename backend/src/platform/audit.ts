/** Append security events inside the business transaction without secret payloads. */
import { Prisma } from "@prisma/client";
/** Persist an event containing only actor, action, entity, and correlation identifiers. */
export async function audit(
  tx: Prisma.TransactionClient,
  action: string,
  requestId: string,
  actorId: string | null = null,
  entityId: string | null = null,
): Promise<void> {
  const category = /Login|Logout/.test(action)
    ? "Security"
    : /Access|User|Role/.test(action)
      ? "Access"
      : /Waiv/.test(action)
        ? "Waiver"
        : /Approv|Review|Decision/.test(action)
          ? "Approval"
          : /Integrat|Sync|Simulat/.test(action)
            ? "Integration"
            : /Configur|Gate/.test(action)
              ? "Configuration"
              : /Status|Execut|Schedule|Demand/.test(action)
                ? "Workflow"
                : "Data";
  let segmentId: string | null = null;
  let applicationId: string | null = null;
  if (entityId) {
    const app = await tx.application.findUnique({
      where: { id: entityId },
      select: { id: true, segmentId: true },
    });
    if (app) {
      applicationId = app.id;
      segmentId = app.segmentId;
    } else {
      const [
        release,
        execution,
        schedule,
        request,
        demand,
        integration,
        procedure,
      ] = await Promise.all([
        tx.release.findUnique({
          where: { id: entityId },
          select: { applicationId: true, segmentId: true },
        }),
        tx.execution.findUnique({
          where: { id: entityId },
          select: { applicationId: true },
        }),
        tx.schedule.findUnique({
          where: { id: entityId },
          select: { applicationId: true },
        }),
        tx.accessRequest.findUnique({
          where: { id: entityId },
          select: { segmentId: true },
        }),
        tx.demand.findUnique({
          where: { id: entityId },
          select: { applicationId: true, segmentId: true },
        }),
        tx.integration.findUnique({
          where: { id: entityId },
          select: { applicationId: true, segmentId: true },
        }),
        tx.procedure.findUnique({
          where: { id: entityId },
          select: { applicationId: true, segmentId: true },
        }),
      ]);
      const scope = release ?? demand ?? integration ?? procedure;
      if (scope) {
        segmentId = scope.segmentId;
        applicationId = scope.applicationId;
      } else if (execution ?? schedule) {
        applicationId = (execution ?? schedule)!.applicationId;
        segmentId =
          (
            await tx.application.findUnique({
              where: { id: applicationId },
              select: { segmentId: true },
            })
          )?.segmentId ?? null;
      } else if (request) segmentId = request.segmentId;
    }
  }
  await tx.auditEvent.create({
    data: {
      action,
      requestId,
      actorId,
      entityId,
      category,
      segmentId,
      applicationId,
    },
  });
}
