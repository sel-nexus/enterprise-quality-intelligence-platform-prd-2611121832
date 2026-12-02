/** Verify development-only reserved application creation against isolated PostgreSQL. */
import { beforeEach, it as baseIt, expect } from "vitest";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import {
  seedSyntheticApplications,
  syntheticAssetApps,
  syntheticAppMarker,
  insuranceId,
} from "../prisma/seed";
// Roll back each case, including trigger-created immutable history and owner changes.
// Deleting live applications cannot reset their retained IDs for the next case.
const rollback = new Error("Rollback seed application fixture");
const it = baseIt.extend<{ tx: Prisma.TransactionClient }>({
  tx: async ({}, use) => {
    try {
      await db.$transaction(
        async (tx) => {
          expect(await tx.application.count()).toBe(0);
          expect(await tx.applicationHistoryContext.count()).toBe(0);
          await use(tx);
          // Exercise commit-time integrity checks even though this fixture rolls back.
          await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
          throw rollback;
        },
        { timeout: 20000 },
      );
    } catch (error) {
      if (error !== rollback) throw error;
    } finally {
      config.NODE_ENV = "test";
    }
    expect(await db.application.count()).toBe(0);
    expect(await db.applicationHistoryContext.count()).toBe(0);
  },
});
let ownerId: string;
beforeEach(async () => {
  config.NODE_ENV = "test";
  const owner = await db.user.findUniqueOrThrow({
    where: { email: "admin@eqip.example" },
  });
  ownerId = owner.id;
});
it("ordinary test-mode seed and direct helper leave demo applications absent", async ({
  tx,
}) => {
  expect(await tx.application.count()).toBe(0);
  await seedSyntheticApplications(tx);
  expect(await tx.application.count()).toBe(0);
});
it("creates missing development apps with actual admin ownership and preserves edits on rerun", async ({
  tx,
}) => {
  config.NODE_ENV = "development";
  await seedSyntheticApplications(tx);
  const apps = await tx.application.findMany({ orderBy: { code: "asc" } });
  expect(apps).toHaveLength(2);
  for (const app of apps)
    expect(app).toMatchObject({
      description: syntheticAppMarker,
      segmentId: insuranceId,
      businessOwnerId: ownerId,
      technologyOwnerId: ownerId,
      qeOwnerId: ownerId,
    });
  await tx.application.update({
    where: { id: apps[0].id },
    data: {
      name: "User edit",
      description: "User description",
      qeOwnerId: null,
      version: 2,
    },
  });
  const snapshot = await tx.application.findMany({ orderBy: { code: "asc" } });
  await seedSyntheticApplications(tx);
  expect(await tx.application.findMany({ orderBy: { code: "asc" } })).toEqual(
    snapshot,
  );
});
for (const key of ["id", "code", "name"] as const) {
  it(`never adopts a user-owned ${key} collision`, async ({ tx }) => {
    const reserved = syntheticAssetApps[0];
    const collision = await tx.application.create({
      data: {
        id: randomUUID(),
        code: randomUUID(),
        name: "User owned",
        segmentId: insuranceId,
        [key]: reserved[key],
      },
    });
    config.NODE_ENV = "development";
    await seedSyntheticApplications(tx);
    expect(
      await tx.application.findUnique({ where: { id: collision.id } }),
    ).toEqual(collision);
    expect(await tx.application.count()).toBe(2);
    expect(
      await tx.application.findMany({
        where: { description: syntheticAppMarker },
      }),
    ).toHaveLength(1);
  });
}
it("forbids production without writes", async ({ tx }) => {
  config.NODE_ENV = "production";
  await expect(seedSyntheticApplications(tx)).rejects.toThrow(
    "forbidden in production",
  );
  expect(await tx.application.count()).toBe(0);
});
it("requires an active admin with an actual segment-wide admin assignment", async ({
  tx,
}) => {
  const scopes = await tx.userScope.findMany({ where: { userId: ownerId } });
  config.NODE_ENV = "development";
  await tx.user.update({
    where: { id: ownerId },
    data: { status: "Disabled" },
  });
  await seedSyntheticApplications(tx);
  expect(await tx.application.count()).toBe(0);
  await tx.user.update({ where: { id: ownerId }, data: { status: "Active" } });
  await tx.userScope.deleteMany({ where: { userId: ownerId } });
  try {
    await seedSyntheticApplications(tx);
    expect(await tx.application.count()).toBe(0);
  } finally {
    await tx.userScope.createMany({ data: scopes });
  }
});
