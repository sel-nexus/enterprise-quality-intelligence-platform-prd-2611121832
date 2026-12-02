/** Click actual analysis, critic and distinct-human review workflows; lead executes later. */
import { test as base, expect, collectBrowserErrors } from "./fixtures";

// Provision only test-owned identities; existing users and role grants stay untouched.
const test = base.extend({
  ownedReviewer: async ({ page, browser, browserErrors }, use) => {
    const ownedIds = [];
    try {
      await use(async (applicationId) => {
        const sessionResponse = await page.request.get("/api/v1/auth/me");
        expect(sessionResponse.status()).toBe(200);
        const session = await sessionResponse.json();
        const applicationResponse = await page.request.get(
          `/api/v1/applications/${applicationId}`,
        );
        expect(applicationResponse.status()).toBe(200);
        const app = await applicationResponse.json();
        const rolesResponse = await page.request.get("/api/v1/roles");
        expect(rolesResponse.status()).toBe(200);
        const roles = (await rolesResponse.json()).items;
        const assigned = [
          "Quality Engineering Manager",
          "Quality Engineer",
        ].map((name) => {
          const role = roles.find((role) => role.name === name);
          expect(role, `Required test reviewer role: ${name}`).toBeTruthy();
          return role;
        });
        const permissions = assigned.flatMap((role) => role.permissions);
        for (const [resource, permission] of reviewerGrants) {
          expect(
            permissions.some(
              (grant) =>
                grant.resource === resource && grant.permission === permission,
            ),
            `Reviewer requires ${resource} ${permission}`,
          ).toBe(true);
        }
        const email = `agents-reviewer-${Date.now()}-${Math.random().toString(16).slice(2)}@eqip.example`;
        const response = await page.request.post("/api/v1/users", {
          headers: {
            "X-CSRF-Token": session.csrfToken,
            Origin: new URL(page.url()).origin,
          },
          data: {
            name: "Test-owned agent reviewer",
            email,
            password: process.env.DEV_PASSWORD ?? "EqipDemo!2026",
            roleId: assigned[0].id,
            status: "Active",
            authenticationSource: "Local",
            manager: null,
            vendorIndicator: false,
            accessReviewDate: new Date(Date.now() + 86400000).toISOString(),
            scopes: assigned.map((role) => ({
              segmentId: app.segmentId,
              applicationId: app.id,
              roleId: role.id,
            })),
          },
        });
        expect(response.status(), await response.text()).toBe(201);
        const reviewer = await response.json();
        ownedIds.push(reviewer.id);
        expect(reviewer.id).not.toBe(session.user.id);
        return {
          id: reviewer.id,
          email,
          applicationId: app.id,
          segmentId: app.segmentId,
        };
      });
    } finally {
      if (ownedIds.length) {
        // A fresh visible admin login allows cleanup even after a failed reviewer journey.
        const context = await browser.newContext({
          baseURL: new URL(page.url()).origin,
        });
        try {
          const adminPage = await context.newPage();
          const finishErrors = collectBrowserErrors(adminPage, browserErrors);
          try {
            await adminPage.goto("/login");
            await login(adminPage, "admin@eqip.example");
            const meResponse = await adminPage.request.get("/api/v1/auth/me");
            expect(meResponse.status()).toBe(200);
            const me = await meResponse.json();
            for (const id of ownedIds) {
              const currentResponse = await adminPage.request.get(
                `/api/v1/users/${id}`,
              );
              expect(currentResponse.status()).toBe(200);
              const current = await currentResponse.json();
              const response = await adminPage.request.patch(
                `/api/v1/users/${id}`,
                {
                  headers: {
                    "X-CSRF-Token": me.csrfToken,
                    Origin: new URL(adminPage.url()).origin,
                  },
                  data: {
                    version: current.version,
                    status: "Disabled",
                    scopes: [],
                  },
                },
              );
              expect(response.status(), await response.text()).toBe(200);
              expect(await response.json()).toMatchObject({
                id,
                status: "Disabled",
                scopes: [],
              });
            }
          } finally {
            await finishErrors();
          }
        } finally {
          await context.close();
        }
      }
    }
  },
});
const reviewerGrants = [
  ["agents", "View"],
  ["agents", "Approve"],
  ["repository", "Create"],
  ...["repository", "execution", "releases", "production", "testdata"].map(
    (resource) => [resource, "View"],
  ),
];

/** Verify the visible reviewer login has the independent grants for this exact application. */
async function loginReviewer(page, reviewer) {
  await login(page, reviewer.email);
  const response = await page.request.get("/api/v1/auth/me");
  expect(response.status()).toBe(200);
  const session = await response.json();
  expect(session.user.id).toBe(reviewer.id);
  expect(session.permissions).toEqual([]);
  expect(session.scopes).toHaveLength(2);
  for (const scope of session.scopes) {
    expect(scope).toMatchObject({
      applicationId: reviewer.applicationId,
      segmentId: reviewer.segmentId,
    });
  }
  for (const [resource, permission] of reviewerGrants) {
    expect(
      session.scopes.some((scope) =>
        scope.permissions.some(
          (grant) =>
            grant.resource === resource && grant.permission === permission,
        ),
      ),
      `Scoped reviewer requires ${resource} ${permission}`,
    ).toBe(true);
  }
  return session;
}
/** Use alphabetic UUID labels so fixture names never resemble protected numeric identifiers. */
function fixtureCode(prefix) {
  const suffix = crypto
    .randomUUID()
    .replace(/-/g, "")
    .replace(/[0-9a-f]/g, (digit) =>
      String.fromCharCode(97 + parseInt(digit, 16)),
    );
  return `${prefix}-${suffix}`;
}

/** Require the real catalog before opening a form whose initial type depends on it. */
async function waitForCatalog(page, type) {
  await expect(
    page
      .locator("#agents-filter-type")
      .getByRole("option", { name: type, exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("status").filter({ hasText: "Loading persisted workforce" }),
  ).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
}

/** Select the exact persisted recommendation, independent of permission-projected graph prose. */
async function openReviewQueue(page, run, agentName) {
  await page
    .getByRole("link", { name: "Human review queue", exact: true })
    .click();
  await page
    .getByLabel("Application filter", { exact: true })
    .fill(run.applicationId);
  const loaded = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/v1/recommendations" &&
      url.searchParams.get("applicationId") === run.applicationId &&
      url.searchParams.get("q") === agentName &&
      response.request().method() === "GET"
    );
  });
  await page.getByLabel("Search agents", { exact: true }).fill(agentName);
  const response = await loaded;
  expect(response.status(), await response.text()).toBe(200);
  const rows = (await response.json()).items;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: run.recommendation.id,
    runId: run.id,
    run: { id: run.id, applicationId: run.applicationId, agentId: run.agentId },
  });
  // Current graph grants may strip only the integrated graph suffix, not source findings.
  const summary = run.recommendation.summary.split(
    "\nSIMULATED graph evidence:",
  )[0];
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: summary, exact: false }),
  });
  await expect(card).toHaveCount(1);
  await expect(card).toBeVisible();
  return card;
}

/** Sign in through the real UI with an explicitly provisioned identity. */
async function login(page, email) {
  await expect(
    page.getByRole("form", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
}
test("queues scoped analysis, inspects actual critics and obtains a distinct human rejection", async ({
  page,
  ownedReviewer,
}) => {
  test.setTimeout(180000);
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  const fixture = await recordedFixture(page);
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  await page
    .getByLabel("Application filter", { exact: true })
    .fill(fixture.app.id);
  const card = page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", {
        name: fixture.agent.name,
        exact: true,
      }),
    })
    .first();
  await card.getByRole("button", { name: "New Agent Initiative" }).click();
  await page.getByLabel("Capability", { exact: true }).selectOption("Ask EQIP");
  await page
    .getByLabel("Analysis question")
    .fill("Review recorded scoped quality facts");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/agent-runs") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Queue simulated analysis" }).click();
  const submitted = await response;
  expect(submitted.status()).toBe(202);
  const queued = await submitted.json();
  expect(queued.simulated).toBe(true);
  await expect
    .poll(async () => {
      const r = await page.request.get(`/api/v1/agent-runs/${queued.runId}`);
      return (await r.json()).status;
    })
    .toBe("Completed");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Record detail" }),
  ).toContainText("HumanReview");
  const run = await (
    await page.request.get(`/api/v1/agent-runs/${queued.runId}`)
  ).json();
  expect(run.applicationId).toBe(fixture.app.id);
  expect(run.agentId).toBe(fixture.agent.id);
  expect(run.output.label).toBe("SIMULATED");
  expect(run.output.findings.length).toBeGreaterThan(0);
  expect(run.criticRun.id).toBeTruthy();
  expect(run.criticRun.runId).toBe(run.id);
  expect(run.criticRun.engine).toBe("DeterministicPolicyCritic");
  expect(run.criticRun.result.label).toBe("SIMULATED");
  await expect(
    page.getByRole("region", { name: "Record detail" }),
  ).toContainText(run.output.findings[0].reasonCode);
  expect(run.critics.some((x) => x.kind === "HumanReview")).toBe(true);
  expect(run.recommendation.status).toBe("Review");
  const reviewer = await ownedReviewer(run.applicationId);
  await page.getByRole("button", { name: /sign out/i }).click();
  await loginReviewer(page, reviewer);
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  const rec = await openReviewQueue(page, run, fixture.agent.name);
  await rec.getByRole("button", { name: "Review recommendation" }).click();
  await page.getByLabel("Decision", { exact: true }).selectOption("Rejected");
  await page
    .getByLabel("Review reason")
    .fill("Distinct human confirms this remains simulated advice");
  const rejectionResponse = page.waitForResponse(
    (response) =>
      response
        .url()
        .endsWith(`/recommendations/${run.recommendation.id}/review`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Submit human decision" }).click();
  const rejectedResponse = await rejectionResponse;
  expect(rejectedResponse.status()).toBe(200);
  expect(await rejectedResponse.json()).toMatchObject({
    id: run.recommendation.id,
    runId: run.id,
    status: "Rejected",
    reviewerId: reviewer.id,
  });
  await expect(
    page.getByRole("region", { name: "Agent task", exact: true }),
  ).toHaveCount(0);
  const rejectedCard = await openReviewQueue(page, run, fixture.agent.name);
  await expect(rejectedCard).toContainText("Review Rejected");
  await expect(rejectedCard).toContainText(
    "Distinct human confirms this remains simulated advice",
  );
  const reviewed = await (
    await page.request.get(`/api/v1/agent-runs/${run.id}`)
  ).json();
  expect(reviewed.recommendation.status).toBe("Rejected");
  expect(reviewed.recommendation.reviewerId).not.toBe(run.actorId);
  expect(reviewed.recommendation.appliedEntityId).toBeNull();
});
test("manages configuration and prompt versions then a distinct human accepts a generated repository draft", async ({
  page,
  ownedReviewer,
}) => {
  test.setTimeout(180000);
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  // Create isolated source data through the real backend; never inject a proposal or mock inference.
  const sessionResponse = await page.request.get("/api/v1/auth/me");
  expect(sessionResponse.status()).toBe(200);
  const session = await sessionResponse.json();
  const headers = {
    "X-CSRF-Token": session.csrfToken,
    Origin: new URL(page.url()).origin,
  };
  const code = fixtureCode("AGENT-DRAFT");
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page.getByLabel("Application name", { exact: true }).fill(code);
  await page.locator("#app-segmentId").selectOption({ label: "Insurance" });
  const applicationResponse = page.waitForResponse(
    (r) => r.url().endsWith("/applications") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Save application", exact: true })
    .click();
  const createdApplication = await applicationResponse;
  expect(createdApplication.status()).toBe(201);
  const app = await createdApplication.json();
  expect(session.user.status).toBe("Active");
  expect(
    session.scopes.some(
      (scope) =>
        scope.segmentName === "Insurance" &&
        scope.segmentId === app.segmentId &&
        (scope.applicationId === null || scope.applicationId === app.id),
    ),
    "Requirement owner must be assigned to the created Insurance application",
  ).toBe(true);
  const requirementResponse = await page.request.post("/api/v1/requirements", {
    headers,
    data: {
      code,
      name: code,
      description: "Synthetic isolated coverage source",
      applicationId: app.id,
      ownerId: session.user.id,
      portfolio: "Synthetic",
      project: "Synthetic",
      squad: "Synthetic",
      sprint: "Synthetic",
      pi: 1,
      synthetic: true,
      status: "New",
      acceptanceCriteria:
        "Recorded synthetic acceptance criteria require a human validated test",
    },
  });
  expect(requirementResponse.status(), await requirementResponse.text()).toBe(
    201,
  );
  const requirement = await requirementResponse.json();
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  await waitForCatalog(page, "Test Case Generation Agent");
  await page
    .getByRole("button", { name: "Manage Agents", exact: true })
    .click();
  await page.getByLabel("Agent code", { exact: true }).fill(code);
  await page.getByLabel("Agent name", { exact: true }).fill(code);
  await page
    .getByLabel("Agent type", { exact: true })
    .selectOption("Test Case Generation Agent");
  await page
    .getByLabel("Purpose", { exact: true })
    .fill("Synthetic draft proposal verification");
  await page.getByLabel("Application ID", { exact: true }).fill(app.id);
  await page.getByLabel("Confidence threshold", { exact: true }).fill("0.75");
  const agentResponse = page.waitForResponse(
    (r) => r.url().endsWith("/agents") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  const createdAgent = await agentResponse;
  expect(createdAgent.status()).toBe(201);
  const agent = await createdAgent.json();
  expect(agent).toMatchObject({
    name: code,
    applicationId: app.id,
    type: "Test Case Generation Agent",
  });
  await page.getByLabel("Search agents", { exact: true }).fill(agent.name);
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: agent.name, exact: true }),
  });
  await card.getByRole("button", { name: "Manage agent", exact: true }).click();
  const purpose = "Synthetic managed configuration persists before inference";
  await page.getByLabel("Purpose", { exact: true }).fill(purpose);
  const patchResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/agents/${agent.id}`) &&
      r.request().method() === "PATCH",
  );
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  expect((await patchResponse).status()).toBe(200);
  await expect(card).toContainText(purpose);
  const configuredResponse = await page.request.get(
    `/api/v1/agents/${agent.id}`,
  );
  expect(configuredResponse.status()).toBe(200);
  expect((await configuredResponse.json()).purpose).toBe(purpose);
  await card
    .getByRole("button", { name: "Manage prompts", exact: true })
    .click();
  const content = `Review recorded synthetic coverage for ${code}`;
  await page.getByLabel("Prompt template", { exact: true }).fill(content);
  await page
    .getByLabel("Version reason", { exact: true })
    .fill("Synthetic immutable prompt version verification");
  const promptResponse = page.waitForResponse(
    (r) => r.url().endsWith("/prompts") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  const savedPromptResponse = await promptResponse;
  expect(savedPromptResponse.status()).toBe(201);
  const prompt = await savedPromptResponse.json();
  await page
    .getByRole("link", { name: "Prompt versions", exact: true })
    .click();
  // Prompt inventory filters by its agent name, not template content.
  await page.getByLabel("Search agents", { exact: true }).fill(agent.name);
  await expect(
    page.getByRole("article").filter({ hasText: content }),
  ).toBeVisible();
  const promptsResponse = await page.request.get(
    `/api/v1/prompts?agentId=${agent.id}`,
  );
  expect(promptsResponse.status()).toBe(200);
  expect((await promptsResponse.json()).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: prompt.id, content }),
    ]),
  );
  await page.getByRole("link", { name: "Catalog", exact: true }).click();
  await page.getByLabel("Search agents", { exact: true }).fill(code);
  await card
    .getByRole("button", { name: "New Agent Initiative", exact: true })
    .click();
  await page
    .getByLabel("Capability", { exact: true })
    .selectOption("Test Coverage Gap Detection");
  await page
    .getByLabel("Analysis question", { exact: true })
    .fill("Review recorded synthetic requirement coverage");
  const queuedResponse = page.waitForResponse(
    (r) => r.url().endsWith("/agent-runs") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue simulated analysis", exact: true })
    .click();
  const submitted = await queuedResponse;
  expect(submitted.status()).toBe(202);
  const queued = await submitted.json();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/v1/agent-runs/${queued.runId}`)
          ).json()
        ).status,
      { timeout: 60000 },
    )
    .toBe("Completed");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const run = await (
    await page.request.get(`/api/v1/agent-runs/${queued.runId}`)
  ).json();
  expect(run.recommendation.proposal.action).toBe("CreateDraftTest");
  expect(run.recommendation.proposal.requirementId).toBe(requirement.id);
  expect(run.recommendation.status).toBe("Review");
  expect(run.recommendation.appliedEntityId).toBeNull();
  expect(run.criticRun.id).toBeTruthy();
  expect(run.critics.some((x) => x.blocking)).toBe(false);
  await expect(
    page.getByRole("region", { name: "Record detail", exact: true }),
  ).toContainText("CreateDraftTest");
  const beforeResponse = await page.request.get(
    `/api/v1/tests?applicationId=${app.id}`,
  );
  expect(beforeResponse.status()).toBe(200);
  expect((await beforeResponse.json()).items).toHaveLength(0);
  const reviewer = await ownedReviewer(app.id);
  await page.getByRole("button", { name: /sign out/i }).click();
  await loginReviewer(page, reviewer);
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  const recommendation = await openReviewQueue(page, run, agent.name);
  await recommendation
    .getByRole("button", { name: "Review recommendation", exact: true })
    .click();
  await page.getByLabel("Decision", { exact: true }).selectOption("Accepted");
  await page
    .getByLabel("Review reason", { exact: true })
    .fill("Distinct human accepts synthetic proposal as draft only");
  const humanAcceptedResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/recommendations/${run.recommendation.id}/review`) &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Submit human decision", exact: true })
    .click();
  const acceptedResponse = await humanAcceptedResponse;
  expect(acceptedResponse.status()).toBe(200);
  const humanAccepted = await acceptedResponse.json();
  expect(humanAccepted.status).toBe("Accepted");
  expect(humanAccepted.reviewerId).not.toBe(run.actorId);
  expect(humanAccepted.appliedEntityId).toBeTruthy();
  const savedDraftResponse = await page.request.get(
    `/api/v1/tests/${humanAccepted.appliedEntityId}`,
  );
  expect(savedDraftResponse.status()).toBe(200);
  const savedDraft = await savedDraftResponse.json();
  expect(savedDraft).toMatchObject({
    id: humanAccepted.appliedEntityId,
    applicationId: app.id,
    status: "Draft",
    linkedRequirementId: requirement.id,
    ownerId: humanAccepted.reviewerId,
  });
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  await page.getByLabel("Search", { exact: true }).fill(savedDraft.code);
  await page.getByRole("link", { name: savedDraft.name, exact: true }).click();
  await page
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  await expect(
    page.getByText(/Version 1 · AgentProposalAccepted/),
  ).toBeVisible();
  const auditResponse = await page.request.get(
    `/api/v1/tests/${savedDraft.id}/versions`,
  );
  expect(auditResponse.status()).toBe(200);
  expect((await auditResponse.json()).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        version: 1,
        action: "AgentProposalAccepted",
        actorId: humanAccepted.reviewerId,
      }),
    ]),
  );
});
test("renders a real missing-record error fixture and offers retry", async ({
  page,
  browserErrors,
}) => {
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  // Keep the bounded collector local to this negative secondary-page case.
  const { collectBrowserErrors: collectBoundedErrors, expectHttpDiagnostic } =
    await import("./bounded-diagnostics.js");
  const expected = [];
  const path = "/api/v1/agents/ffffffff-ffff-4fff-8fff-ffffffffffff";
  expectHttpDiagnostic(expected, path, "GET", 404, "NOT_FOUND", "Agent not found");
  const deepPage = await page.context().newPage();
  const finishErrors = collectBoundedErrors(deepPage, browserErrors, expected);
  try {
    const missingResponse = deepPage.waitForResponse((response) =>
      response.url() === new URL(path, page.url()).href &&
      response.request().method() === "GET",
    );
    await deepPage.goto("/agents?detail=ffffffff-ffff-4fff-8fff-ffffffffffff");
    const response = await missingResponse;
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "NOT_FOUND", message: "Agent not found" },
    });
    await expect(deepPage.getByRole("alert")).toContainText("Agent not found");
    await expect(deepPage.getByRole("button", { name: "Retry" })).toBeVisible();
  } finally {
    try {
      await finishErrors();
    } finally {
      await deepPage.close();
    }
  }
});

/** Create source records through real HTTP commands; no injected inference or prebuilt proposal. */
async function recordedFixture(page, threshold = 0.75) {
  const sessionResponse = await page.request.get("/api/v1/auth/me");
  expect(sessionResponse.status()).toBe(200);
  const session = await sessionResponse.json();
  const headers = {
    "X-CSRF-Token": session.csrfToken,
    Origin: new URL(page.url()).origin,
  };
  const code = fixtureCode("CRITIC-AGENTS");
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page.getByLabel("Application name", { exact: true }).fill(code);
  await page.locator("#app-segmentId").selectOption({ label: "Insurance" });
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/applications") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Save application", exact: true })
    .click();
  const created = await response;
  expect(created.status()).toBe(201);
  const app = await created.json();
  expect(session.user.status).toBe("Active");
  expect(
    session.scopes.some(
      (scope) =>
        scope.segmentName === "Insurance" &&
        scope.segmentId === app.segmentId &&
        (scope.applicationId === null || scope.applicationId === app.id),
    ),
    "Source owner must be assigned to the created Insurance application",
  ).toBe(true);
  async function post(path, data, status = 201) {
    const response = await page.request.post(`/api/v1/${path}`, {
      headers,
      data,
    });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  }
  const requirement = await post("requirements", {
    code,
    name: "Claims eligibility gap",
    description: "Recorded synthetic coverage source",
    applicationId: app.id,
    ownerId: session.user.id,
    portfolio: "Synthetic",
    project: "Synthetic",
    squad: "Synthetic",
    sprint: "Synthetic",
    pi: 1,
    synthetic: true,
    status: "New",
    acceptanceCriteria: "Human validated eligibility coverage",
  });
  const testBody = {
    name: "Claims eligibility duplicate",
    type: "ManualTestCase",
    testingType: "Functional",
    applicationId: app.id,
    ownerId: session.user.id,
    priority: "High",
    status: "Active",
    automationStatus: "Manual",
    framework: "",
    coverageArea: "Eligibility",
    portfolio: "Synthetic",
    project: "Synthetic",
    tags: [],
    evidenceRequirements: [],
    linkedRequirementId: null,
    linkedStoryId: null,
    linkedReleaseId: null,
  };
  const first = await post("tests", { ...testBody, code: `${code}-1` });
  const second = await post("tests", { ...testBody, code: `${code}-2` });
  const manual = await post("tests", {
    ...testBody,
    code: `${code}-3`,
    name: "Stable manual claims candidate",
  });
  const suite = await post("suites", {
    code,
    name: "Recorded flaky suite",
    type: "SmokeSuite",
    applicationId: app.id,
    ownerId: session.user.id,
    testIds: [first.id],
    executionFrequency: "OnDemand",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  });
  const execution = await post(
    "executions",
    {
      suiteId: suite.id,
      applicationId: app.id,
      scenario: "flaky",
      buildNumber: "recorded-build",
    },
    202,
  );
  const executionId = execution.executionId ?? execution.id;
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `/api/v1/executions/${executionId}`,
        );
        expect(response.status()).toBe(200);
        return (await response.json()).job?.status;
      },
      { timeout: 60000 },
    )
    .toBe("Completed");
  const executionDetail = await (
    await page.request.get(`/api/v1/executions/${executionId}`)
  ).json();
  expect(executionDetail).toMatchObject({
    id: executionId,
    status: "Failed",
    scenario: "flaky",
    job: { status: "Completed", lastError: null },
  });
  expect(executionDetail.results).toHaveLength(1);
  expect(executionDetail.results[0]).toMatchObject({
    testId: first.id,
    status: "FAILED",
    flaky: true,
  });
  const release = await post("releases", {
    code,
    name: "Recorded claims release",
    applicationId: app.id,
    segmentId: app.segmentId,
    ownerId: session.user.id,
    qeOwnerId: session.user.id,
    releaseDate: "2030-01-01T00:00:00Z",
  });
  expect(["Fail", "Warning", "Unavailable"]).toContain(
    release.qualityGateStatus,
  );
  const deployment = await post("deployments", {
    code,
    applicationId: app.id,
    releaseId: release.id,
    deployedAt: "2026-01-01T00:00:00Z",
    status: "Failed",
    changeFailure: true,
    validationStatus: "Failed",
  });
  const event = await post("production-events", {
    code,
    deploymentId: deployment.id,
    kind: "Incident",
    summary: "Recorded claims incident",
    severity: "High",
    occurredAt: "2026-01-02T00:00:00Z",
    detectedAt: "2026-01-02T00:00:00Z",
    testId: first.id,
  });
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  await waitForCatalog(page, "Quality Intelligence Agent");
  await page
    .getByRole("button", { name: "Manage Agents", exact: true })
    .click();
  await page.getByLabel("Agent code", { exact: true }).fill(code);
  await page.getByLabel("Agent name", { exact: true }).fill(code);
  await page
    .getByLabel("Agent type", { exact: true })
    .selectOption("Quality Intelligence Agent");
  await page
    .getByLabel("Purpose", { exact: true })
    .fill("Recorded capability evidence");
  await page.getByLabel("Application ID", { exact: true }).fill(app.id);
  await page
    .getByLabel("Confidence threshold", { exact: true })
    .fill(String(threshold));
  await page.getByLabel("Agent status", { exact: true }).selectOption("Active");
  const agentResponse = page.waitForResponse(
    (r) => r.url().endsWith("/agents") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  const createdAgent = await agentResponse;
  expect(createdAgent.status(), await createdAgent.text()).toBe(201);
  const agent = await createdAgent.json();
  expect(agent).toMatchObject({
    name: code,
    type: "Quality Intelligence Agent",
    applicationId: app.id,
    confidenceThreshold: threshold,
    status: "Active",
  });
  return {
    app,
    agent,
    requirement,
    first,
    second,
    manual,
    release,
    deployment,
    event,
    headers,
    executionDetail,
  };
}
const capabilityCases = [
  ["Natural Language Search", "LEXICAL_MATCH", "requirement"],
  ["Ask EQIP", "SCOPED_ANSWER", "requirement"],
  ["Release Risk Prediction", "RELEASE_GATE_UNREADY", "release"],
  [
    "Defect Escape Prediction",
    "UNCOVERED_REQUIREMENT_ESCAPE_RISK",
    "requirement",
  ],
  ["Regression Risk Prediction", "REGRESSION_FAILURE_SIGNAL", "first"],
  ["Test Coverage Gap Detection", "REQUIREMENT_WITHOUT_TEST", "requirement"],
  ["Duplicate Test Detection", "NORMALIZED_DUPLICATE", "second"],
  ["Flaky Test Detection", "CORRELATED_INSTABILITY", "first"],
  ["Root Cause Analysis", "PRODUCTION_TRACE_CORRELATION", "event"],
  ["Executive Summary Generation", "EXECUTIVE_BRIEF", "release"],
  ["Recommended Next Actions", "DESIGN_COVERAGE", "requirement"],
  ["Test Optimization Recommendations", "REVIEW_REDUNDANT_TESTS", "second"],
  ["Automation Candidate Recommendations", "ACTIVE_MANUAL_CANDIDATE", "manual"],
  ["Production Risk Forecasting", "DEPLOYMENT_RISK_SIGNAL", "deployment"],
];
/** Queue through actual controls and inspect the persisted run selected by its resulting URL. */
async function queueRecorded(page, fixture, capability) {
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  await page
    .getByLabel("Application filter", { exact: true })
    .fill(fixture.app.id);
  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: fixture.agent.name, exact: true }),
  });
  await expect(card).toBeVisible();
  await card
    .getByRole("button", { name: "New Agent Initiative", exact: true })
    .click();
  await page.getByLabel("Capability", { exact: true }).selectOption(capability);
  // "gap" occurs only in the intended requirement name, not the duplicate tests.
  await page
    .getByLabel("Analysis question", { exact: true })
    .fill(
      capability === "Natural Language Search" ? "gap" : "Claims eligibility",
    );
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/agent-runs") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue simulated analysis", exact: true })
    .click();
  const submitted = await response;
  expect(submitted.status()).toBe(202);
  const queued = await submitted.json();
  await expect(page).toHaveURL(new RegExp(`tab=runs&detail=${queued.runId}`));
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `/api/v1/agent-runs/${queued.runId}`,
        );
        expect(response.status()).toBe(200);
        return (await response.json()).status;
      },
      { timeout: 60000 },
    )
    .toBe("Completed");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const responseDetail = await page.request.get(
    `/api/v1/agent-runs/${queued.runId}`,
  );
  expect(responseDetail.status()).toBe(200);
  return responseDetail.json();
}
for (const [capability, reasonCode, source] of capabilityCases) {
  test(`recorded ${capability} renders source evidence and immutable critics`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180000);
    await page.goto("/login");
    await login(page, "admin@eqip.example");
    const fixture = await recordedFixture(page);
    const run = await queueRecorded(page, fixture, capability);
    expect(run).toMatchObject({
      applicationId: fixture.app.id,
      agentId: fixture.agent.id,
      status: "Completed",
      confidence: 0.8,
      policyCompliant: true,
    });
    expect(run.output).toMatchObject({
      label: "SIMULATED",
      algorithmVersion: 1,
      capability,
    });
    // Several records may share a reason code; require this case's exact source.
    const finding = run.output.findings.find(
      (finding) =>
        finding.reasonCode === reasonCode &&
        finding.recordIds.includes(fixture[source].id),
    );
    expect(finding).toBeTruthy();
    expect(finding.recordIds).toContain(fixture[source].id);
    expect(run.criticRun).toMatchObject({
      runId: run.id,
      engine: "DeterministicPolicyCritic",
      engineVersion: 1,
    });
    expect(run.critics.some((critic) => critic.kind === "HumanReview")).toBe(
      true,
    );
    expect(run.recommendation).toMatchObject({
      status: "Review",
      appliedEntityId: null,
    });
    const detail = page.getByRole("region", {
      name: "Record detail",
      exact: true,
    });
    await expect(detail).toContainText(reasonCode);
    await expect(detail).toContainText(fixture[source].id);
    await expect(detail).toContainText(finding.description);
    await expect(detail).toContainText(run.criticRun.id);
    await expect(
      page
        .getByRole("table", { name: "Persisted activity", exact: true })
        .getByRole("row")
        .filter({ hasText: fixture.agent.id }),
    ).toContainText(capability);
    const tests = await page.request.get(
      `/api/v1/tests?applicationId=${fixture.app.id}`,
    );
    expect(tests.status()).toBe(200);
    expect((await tests.json()).items.map((test) => test.id).sort()).toEqual(
      [fixture.first.id, fixture.second.id, fixture.manual.id].sort(),
    );
    await testInfo.attach("recorded-source-and-run", {
      body: JSON.stringify(
        {
          sourceIds: Object.fromEntries(
            [
              "requirement",
              "first",
              "second",
              "manual",
              "release",
              "deployment",
              "event",
            ].map((key) => [key, fixture[key].id]),
          ),
          execution: fixture.executionDetail,
          run,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  });
}
test("low confidence blocks acceptance without writes then distinct reviewer escalates", async ({
  page,
  ownedReviewer,
}, testInfo) => {
  test.setTimeout(180000);
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  const fixture = await recordedFixture(page, 0.95);
  const run = await queueRecorded(page, fixture, "Ask EQIP");
  expect(run.confidence).toBeLessThan(fixture.agent.confidenceThreshold);
  expect(run.critics.some((critic) => critic.blocking)).toBe(true);
  await expect(
    page.getByRole("region", { name: "Record detail" }),
  ).toContainText("below configured threshold");
  const reviewer = await ownedReviewer(fixture.app.id);
  await page.getByRole("button", { name: /sign out/i }).click();
  const session = await loginReviewer(page, reviewer);
  expect(session.user.id).not.toBe(run.actorId);
  const headers = {
    "X-CSRF-Token": session.csrfToken,
    Origin: new URL(page.url()).origin,
  };
  const before = await (
    await page.request.get(`/api/v1/agent-runs/${run.id}`)
  ).json();
  const beforeTests = await (
    await page.request.get(`/api/v1/tests?applicationId=${fixture.app.id}`)
  ).json();
  const blocked = await page.request.post(
    `/api/v1/recommendations/${run.recommendation.id}/review`,
    {
      headers,
      data: {
        version: run.recommendation.version,
        decision: "Accepted",
        reason: "Attempt prohibited low confidence acceptance",
      },
    },
  );
  expect(blocked.status()).toBe(409);
  expect((await blocked.json()).error.code).toBe("CRITIC_BLOCKED");
  expect(
    (await (await page.request.get(`/api/v1/agent-runs/${run.id}`)).json())
      .recommendation,
  ).toEqual(before.recommendation);
  expect(
    await (
      await page.request.get(`/api/v1/tests?applicationId=${fixture.app.id}`)
    ).json(),
  ).toEqual(beforeTests);
  await page
    .getByRole("link", { name: "AI Agent Workforce", exact: true })
    .click();
  const card = await openReviewQueue(page, run, fixture.agent.name);
  await card
    .getByRole("button", { name: "Review recommendation", exact: true })
    .click();
  await expect(
    page
      .getByLabel("Decision", { exact: true })
      .getByRole("option", { name: "Accepted", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Decision", { exact: true }).selectOption("Escalated");
  const reason = "Distinct reviewer escalates recorded low-confidence risk";
  await page.getByLabel("Review reason", { exact: true }).fill(reason);
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/recommendations/${run.recommendation.id}/review`) &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Submit human decision", exact: true })
    .click();
  const escalatedResponse = await response;
  expect(escalatedResponse.status()).toBe(200);
  expect(await escalatedResponse.json()).toMatchObject({
    id: run.recommendation.id,
    runId: run.id,
    status: "Escalated",
    reviewerId: session.user.id,
  });
  await expect(
    page.getByRole("region", { name: "Agent task", exact: true }),
  ).toHaveCount(0);
  const escalatedCard = await openReviewQueue(page, run, fixture.agent.name);
  await expect(escalatedCard).toContainText("Escalated true");
  await expect(escalatedCard).toContainText(reason);
  const after = await (
    await page.request.get(`/api/v1/agent-runs/${run.id}`)
  ).json();
  expect(after.recommendation).toMatchObject({
    status: "Escalated",
    escalated: true,
    reviewerId: session.user.id,
    reviewReason: reason,
    version: run.recommendation.version + 1,
    appliedEntityId: null,
  });
  expect(after.output).toEqual(run.output);
  expect(after.criticRun).toEqual(run.criticRun);
  expect(
    await (
      await page.request.get(`/api/v1/tests?applicationId=${fixture.app.id}`)
    ).json(),
  ).toEqual(beforeTests);
  await testInfo.attach("blocked-then-escalated", {
    body: JSON.stringify({ before, after }, null, 2),
    contentType: "application/json",
  });
});
