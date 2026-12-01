/** Verify canonical runtime policies at alternate test creation consumers against PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { feedbackTest } from "../src/features/production/repository";
import { applyDraft } from "../src/features/agents/repository";
import { assertTestPolicy } from "../src/features/admin/repository";
import { policyKey } from "../src/features/admin/schema";

/** Set only the task's canonical policy and preserve its previous state. */
async function disable(kind: string, value: string) {
  const key = policyKey(value);
  const old = await db.adminSetting.findUnique({
    where: { kind_key: { kind, key } },
  });
  await db.adminSetting.upsert({
    where: { kind_key: { kind, key } },
    create: { kind, key, value, label: value, enabled: false },
    update: { enabled: false },
  });
  return async () => {
    if (old)
      await db.adminSetting.update({
        where: { id: old.id },
        data: { enabled: old.enabled },
      });
    else await db.adminSetting.delete({ where: { kind_key: { kind, key } } });
  };
}

it.each(["test-types", "reference-data"])(
  "blocks production feedback for disabled %s, then permits re-enabled creation with history",
  async (kind) => {
    const owner = await db.user.findUniqueOrThrow({
      where: { email: "admin@eqip.example" },
    });
    const app = await db.application.create({
      data: {
        code: randomUUID(),
        name: "Runtime production fixture",
        segmentId: insuranceId,
      },
    });
    const data = {
      code: randomUUID(),
      name: "Runtime feedback",
      applicationId: app.id,
      type: "ManualTestCase",
      testingType: "Regression",
      ownerId: owner.id,
      createdById: owner.id,
      priority: "High",
      status: "Draft",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Synthetic",
      portfolio: "Synthetic",
      project: "Synthetic",
      evidenceRequirements: [],
      tags: [],
    };
    const restore = await disable(
      kind,
      kind === "test-types" ? data.type : data.testingType,
    );
    try {
      await expect(
        db.$transaction((tx) =>
          feedbackTest(tx, data, owner.id, "Synthetic feedback"),
        ),
      ).rejects.toMatchObject({ status: 422, code: "DISABLED_REFERENCE" });
      expect(
        await db.testCase.count({ where: { applicationId: app.id } }),
      ).toBe(0);
      expect(
        await db.testVersion.count({
          where: { test: { applicationId: app.id } },
        }),
      ).toBe(0);
    } finally {
      await restore();
    }
    const test = await db.$transaction((tx) =>
      feedbackTest(tx, data, owner.id, "Synthetic feedback"),
    );
    expect(test.type).toBe("ManualTestCase");
    expect(
      await db.testVersion.count({
        where: { testId: test.id, action: "ProductionFeedback" },
      }),
    ).toBe(1);
  },
);

it.each(["test-types", "reference-data"])(
  "blocks accepted agent draft for disabled %s without orphaned test/history",
  async (kind) => {
    const owner = await db.user.findUniqueOrThrow({
      where: { email: "admin@eqip.example" },
    });
    const app = await db.application.create({
      data: {
        code: randomUUID(),
        name: "Runtime agent fixture",
        segmentId: insuranceId,
      },
    });
    const requirement = await db.requirement.create({
      data: {
        code: randomUUID(),
        name: "Runtime requirement",
        applicationId: app.id,
        ownerId: owner.id,
        portfolio: "Synthetic",
        project: "Synthetic",
        squad: "Synthetic",
        sprint: "Synthetic",
        pi: 1,
        status: "New",
        description: "",
        acceptanceCriteria: "Recorded evidence",
      },
    });
    const agent = await db.agent.create({
      data: {
        code: randomUUID(),
        name: "Runtime agent",
        type: "Test Case Generation Agent",
        purpose: "Synthetic draft",
        applicationId: app.id,
        prompts: {
          create: {
            version: 1,
            content: "Synthetic",
            reason: "Fixture",
            actorId: owner.id,
          },
        },
      },
      include: { prompts: true },
    });
    const run = await db.agentRun.create({
      data: {
        agentId: agent.id,
        applicationId: app.id,
        actorId: owner.id,
        promptVersionId: agent.prompts[0].id,
        agentVersion: agent.version,
        applicationVersion: app.version,
        policyVersion: 1,
        confidenceThreshold: 0.75,
        capability: "Test Coverage Gap Detection",
        input: "Synthetic",
        status: "Running",
      },
    });
    await db.agentCriticRun.create({
      data: {
        runId: run.id,
        policyVersion: 1,
        result: { label: "SIMULATED", blocking: false },
      },
    });
    await db.agentRun.update({
      where: { id: run.id },
      data: { status: "Completed" },
    });
    await db.recommendation.create({
      data: {
        runId: run.id,
        summary: "Synthetic accepted proposal",
        proposal: {
          requirementId: requirement.id,
          requirementVersion: requirement.version,
          name: "Runtime draft",
        },
      },
    });
    const restore = await disable(
      kind,
      kind === "test-types" ? "ManualTestCase" : "Functional",
    );
    try {
      await expect(
        db.$transaction((tx) => applyDraft(tx, run, owner.id)),
      ).rejects.toMatchObject({ status: 422, code: "DISABLED_REFERENCE" });
      expect(
        await db.testCase.count({ where: { applicationId: app.id } }),
      ).toBe(0);
      expect(
        await db.testVersion.count({
          where: { test: { applicationId: app.id } },
        }),
      ).toBe(0);
    } finally {
      await restore();
    }
    const id = await db.$transaction((tx) => applyDraft(tx, run, owner.id));
    expect(
      await db.testVersion.count({
        where: { testId: id, action: "AgentProposalAccepted" },
      }),
    ).toBe(1);
    expect(
      (await db.testCase.findUniqueOrThrow({ where: { id } })).testingType,
    ).toBe("Functional");
  },
);

it.each([
  { type: "manual-test-case", testingType: "Functional" },
  { type: "ManualTestCase", testingType: "functional" },
])(
  "rejects noncanonical runtime values %j instead of treating absent policy as enabled",
  async (data) => {
    await expect(
      db.$transaction((tx) => assertTestPolicy(tx, data)),
    ).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });
  },
);
