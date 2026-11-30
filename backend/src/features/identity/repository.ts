/** Encapsulate Prisma identity reads and transactional writes. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
export const userInclude = {
  role: { include: { permissions: true } },
  scopes: {
    include: {
      role: { include: { permissions: true } },
      segment: true,
      application: true,
    },
  },
} satisfies Prisma.UserInclude;
/** Read a credential record and its current assignments. */
export function findUser(email: string) {
  return db.user.findUnique({ where: { email }, include: userInclude });
}
/** Read a session and refresh authorization from persisted assignments. */
export function findSession(tokenHash: string) {
  return db.session.findUnique({
    where: { tokenHash },
    include: { user: { include: userInclude } },
  });
}
/** Commit all identity and audit changes together; propagate rollback failures. */
export function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(work);
}
/** Append denial evidence without including the submitted email or password. */
export function recordDenial(requestId: string) {
  return db.auditEvent.create({ data: { action: "LoginDenied", requestId } });
}
