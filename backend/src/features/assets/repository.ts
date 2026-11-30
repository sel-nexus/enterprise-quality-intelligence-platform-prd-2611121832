/** Persist assets through explicit projections and the existing dependency edge model. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { AssetInput, Kind } from "./schema";
export { transaction } from "../applications/repository";
export { db };
const common = {
  id: true,
  createdAt: true,
  updatedAt: true,
  version: true,
} as const;
export const apiSelect = {
  ...common,
  name: true,
  code: true,
  applicationId: true,
  type: true,
  protocol: true,
  endpoint: true,
  ownerId: true,
  status: true,
} satisfies Prisma.ApiServiceSelect;
export const technologySelect = {
  ...common,
  name: true,
  releaseVersion: true,
  category: true,
  framework: true,
  applications: { select: { applicationId: true } },
} satisfies Prisma.TechnologySelect;
export const contactSelect = {
  ...common,
  name: true,
  role: true,
  email: true,
  phone: true,
  userId: true,
  applications: { select: { applicationId: true } },
} satisfies Prisma.ContactSelect;
export const dependencySelect = {
  ...common,
  applicationId: true,
  dependencyId: true,
  type: true,
  criticality: true,
  description: true,
} satisfies Prisma.ApplicationDependencySelect;
export type Row = {
  id: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  name?: string;
  applications?: { applicationId: string }[];
  applicationId?: string;
  dependencyId?: string;
  [key: string]: unknown;
};
/** Fetch only allowlisted asset fields; no user credentials enter the result. */
export async function find(
  tx: Prisma.TransactionClient,
  kind: Kind,
  id: string,
): Promise<Row | null> {
  switch (kind) {
    case "apis":
      return tx.apiService.findUnique({ where: { id }, select: apiSelect });
    case "technologies":
      return tx.technology.findUnique({
        where: { id },
        select: technologySelect,
      });
    case "contacts":
      return tx.contact.findUnique({ where: { id }, select: contactSelect });
    case "dependencies":
      return tx.applicationDependency.findUnique({
        where: { id },
        select: dependencySelect,
      });
  }
}
/** Query scoped records before pagination and counts in one consistent snapshot. */
export async function inventory(
  tx: Prisma.TransactionClient,
  kind: Kind,
  visible: Prisma.ApplicationWhereInput,
): Promise<Row[]> {
  switch (kind) {
    case "apis":
      return tx.apiService.findMany({
        where: { application: visible },
        select: apiSelect,
      });
    case "technologies":
      return tx.technology.findMany({
        where: {
          applications: {
            some: { application: visible },
            every: { application: visible },
          },
        },
        select: technologySelect,
      });
    case "contacts":
      return tx.contact.findMany({
        where: {
          applications: {
            some: { application: visible },
            every: { application: visible },
          },
        },
        select: contactSelect,
      });
    case "dependencies":
      return tx.applicationDependency.findMany({
        where: { application: visible, dependency: visible },
        select: dependencySelect,
      });
  }
}
/** Write complete validated records and replace mappings atomically on edits. */
export async function write(
  tx: Prisma.TransactionClient,
  input: AssetInput,
  id?: string,
  version?: number,
): Promise<Row> {
  const commonUpdate = { version: { increment: 1 } };
  switch (input.kind) {
    case "apis": {
      const { kind, ...data } = input;
      return id
        ? tx.apiService.update({
            where: { id, version },
            data: { ...data, ...commonUpdate },
            select: apiSelect,
          })
        : tx.apiService.create({ data, select: apiSelect });
    }
    case "technologies": {
      const { kind, applicationIds, ...data } = input;
      const applications = {
        create: applicationIds.map((applicationId) => ({ applicationId })),
      };
      return id
        ? tx.technology.update({
            where: { id, version },
            data: {
              ...data,
              ...commonUpdate,
              applications: { deleteMany: {}, ...applications },
            },
            select: technologySelect,
          })
        : tx.technology.create({
            data: { ...data, applications },
            select: technologySelect,
          });
    }
    case "contacts": {
      const { kind, applicationIds, ...data } = input;
      const applications = {
        create: applicationIds.map((applicationId) => ({ applicationId })),
      };
      return id
        ? tx.contact.update({
            where: { id, version },
            data: {
              ...data,
              ...commonUpdate,
              applications: { deleteMany: {}, ...applications },
            },
            select: contactSelect,
          })
        : tx.contact.create({
            data: { ...data, applications },
            select: contactSelect,
          });
    }
    case "dependencies": {
      const {
        kind,
        sourceApplicationId: applicationId,
        targetApplicationId: dependencyId,
        ...fields
      } = input;
      const data = { ...fields, applicationId, dependencyId };
      return id
        ? tx.applicationDependency.update({
            where: { id, version },
            data: { ...data, ...commonUpdate },
            select: dependencySelect,
          })
        : tx.applicationDependency.create({ data, select: dependencySelect });
    }
  }
}
/** Delete only the version checked by policy; related mappings remain restrictive. */
export async function remove(
  tx: Prisma.TransactionClient,
  kind: Kind,
  id: string,
  version: number,
) {
  switch (kind) {
    case "apis":
      await tx.apiService.delete({ where: { id, version } });
      break;
    case "technologies":
      await tx.technology.delete({ where: { id, version } });
      break;
    case "contacts":
      await tx.contact.delete({ where: { id, version } });
      break;
    case "dependencies":
      await tx.applicationDependency.delete({ where: { id, version } });
      break;
  }
}
