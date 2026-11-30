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
  await tx.auditEvent.create({
    data: { action, requestId, actorId, entityId },
  });
}
