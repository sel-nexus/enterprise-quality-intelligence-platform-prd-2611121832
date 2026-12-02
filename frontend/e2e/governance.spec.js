/** Deliver real distinct-human governance journeys; execution is lead-owned. */
import { test, expect } from "./fixtures";
/** Authenticate through the actual form and return persisted session identity. */
async function signIn(page, email) {
  await expect(page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  const me = await page.request.get("/api/v1/auth/me");
  expect(me.status()).toBe(200);
  return me.json();
}
/** Read checked live JSON; never infer records from seed codes or IDs. */
async function read(page, path) {
  const response = await page.request.get("/api/v1" + path);
  expect(response.status()).toBe(200);
  return response.json();
}
/** Create a unique release using an actual active application with scoped reviewer authority. */
async function releaseFixture(page, executable = false) {
  const admin = await signIn(page, "admin@eqip.example");
  const applications = await read(page, "/applications?pageSize=100");
  const suites = executable ? await read(page, "/suites?pageSize=100") : { items: [] };
  let app;
  let reviewer;
  for (const candidate of applications.items.filter(
    (x) => x.lifecycleStatus === "Active",
  )) {
    const choices = await read(
      page,
      `/governance/reviewers?segmentId=${candidate.segmentId}&applicationId=${candidate.id}&permission=Waive&pageSize=100`,
    );
    if (choices.items.length && (!executable || suites.items.some((suite) => suite.applicationId === candidate.id && suite.testIds.length > 0))) {
      app = candidate;
      reviewer = choices.items[0];
      break;
    }
  }
  expect(
    app,
    "An actual authorized active application is required",
  ).toBeTruthy();
  // Existing fixture account is verified against scoped lookup, not assumed to hold grants.
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const human = await signIn(
    page,
    process.env.E2E_REVIEWER_EMAIL ?? "reviewer@eqip.example",
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await signIn(page, "admin@eqip.example");
  const eligible = await read(
    page,
    `/governance/reviewers?segmentId=${app.segmentId}&applicationId=${app.id}&permission=Waive&pageSize=100`,
  );
  expect(eligible.items.some((x) => x.id === human.user.id)).toBe(true);
  reviewer = human.user;
  expect(reviewer.id).not.toBe(admin.user.id);
  const auth = await read(page, "/auth/me");
  const code = "GOV-E2E-" + Date.now();
  const response = await page.request.post("/api/v1/releases", {
    headers: {
      "X-CSRF-Token": auth.csrfToken,
      Origin: new URL(page.url()).origin,
    },
    data: {
      code,
      name: code,
      segmentId: app.segmentId,
      applicationId: app.id,
      ownerId: admin.user.id,
      qeOwnerId: admin.user.id,
      releaseDate: new Date(Date.now() + 86400000 * 30).toISOString(),
      requiredApprovals: 1,
    },
  });
  expect(response.status()).toBe(201);
  return { release: await response.json(), reviewer, admin };
}
/** Click complete request creation and verify its exact persisted target. */
async function requestReview(page, kind, release, reviewer, extra = {}) {
  await page.getByRole("link", { name: "Governance & Compliance", exact: true }).click();
  await page.getByRole("button", { name: kind, exact: true }).click();
  await page.getByLabel("Filter releaseId", { exact: true }).fill(release.id);
  await page.getByLabel("Filter applicationId", { exact: true }).fill(release.applicationId);
  await page.getByLabel("Filter segmentId", { exact: true }).fill(release.segmentId);
  await page.getByRole("button", { name: "New record" }).click();
  const code = "REQUEST-" + Date.now();
  const values = {
    code,
    name: code,
    justification: "Bounded accountable manual control",
    expiresAt: new Date(Date.now() + 86400000 * 7).toISOString(),
    ...extra,
  };
  for (const [key, value] of Object.entries(values))
    await page.getByLabel(key, { exact: true }).fill(String(value));
  await page
    .getByLabel("reviewerId", { exact: true })
    .selectOption(reviewer.id);
  const pending = page.waitForResponse(
    (r) => r.url().endsWith("/" + kind) && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save record" }).click();
  const response = await pending;
  expect(response.status()).toBe(201);
  const saved = await response.json();
  expect(saved.status).toBe("Pending");
  expect(saved.releaseId).toBe(release.id);
  expect(saved.reviewerId).toBe(reviewer.id);
  return saved;
}
/** Click the routed reviewer decision and verify durable full history. */
async function approve(page, kind, record, reviewer) {
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const me = await signIn(
    page,
    process.env.E2E_REVIEWER_EMAIL ?? "reviewer@eqip.example",
  );
  expect(me.user.id).toBe(reviewer.id);
  await page.getByRole("link", { name: "Governance & Compliance", exact: true }).click();
  await page.getByRole("button", { name: kind, exact: true }).click();
  await page.getByLabel("Filter q", { exact: true }).fill(record.code);
  await page.getByRole("link", { name: record.name, exact: true }).click();
  await page
    .getByLabel("Decision reason")
    .fill("Reviewed compensating controls and bounded expiry");
  const pending = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/${kind}/${record.id}/decision`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Approve request" }).click();
  const response = await pending;
  expect(response.status()).toBe(200);
  const decided = await response.json();
  const saved = await read(page, `/${kind}/${record.id}`);
  expect(saved.status).toBe("Approved");
  expect(saved.version).toBe(decided.version);
  expect(
    saved.history.some(
      (h) =>
        h.action === "Approved" &&
        h.actorId === reviewer.id &&
        h.reason === decided.decisionReason,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: record.name, exact: true }),
  ).toBeVisible();
  return saved;
}
/** Click release reevaluation as maintainer and compare response with persisted history. */
async function evaluate(page, release) {
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await signIn(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Release readiness", exact: true }).click();
  await page.getByLabel("Search releases", { exact: true }).fill(release.code);
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await page.getByRole("link", { name: release.name, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: release.name, exact: true }),
  ).toBeVisible();
  const pending = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Evaluate release" }).click();
  const response = await pending;
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect((await read(page, `/releases/${release.id}`)).evaluations[0]).toEqual(
    body.evaluations[0],
  );
  return body;
}
test("clicked distinct reviewer waiver, immutable history and persisted release reevaluation", async ({
  page,
}) => {
  await page.goto("/login");
  const { release, reviewer } = await releaseFixture(page);
  const gate = release.gates.find((g) => g.rule === "planning");
  expect(gate).toBeTruthy();
  await page.getByRole("link", { name: "Release readiness", exact: true }).click();
  await page.getByLabel("Search releases", { exact: true }).fill(release.code);
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await page.getByRole("link", { name: release.name, exact: true }).click();
  await page.getByRole("link", { name: "gates", exact: true }).click();
  const editor = page
    .locator("form")
    .filter({
      has: page.getByRole("heading", {
        level: 3,
        name: gate.name,
        exact: true,
      }),
    });
  await editor.getByLabel("waiverEligible", { exact: true }).check();
  const pending = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/gates/${gate.id}`) && r.request().method() === "PATCH",
  );
  await editor
    .getByRole("button", { name: "Save " + gate.name, exact: true })
    .click();
  expect((await pending).status()).toBe(200);
  const configured = await read(page, `/releases/${release.id}`);
  const current = configured.gates.find((g) => g.id === gate.id);
  expect(current.waiverEligible).toBe(true);
  expect(current.version).toBe(gate.version + 1);
  const waiver = await requestReview(page, "waivers", release, reviewer, {
    gateId: gate.id,
    gateVersion: current.version,
  });
  await approve(page, "waivers", waiver, reviewer);
  const body = await evaluate(page, release);
  const result = body.evaluations[0].results.find((r) => r.gateId === gate.id);
  expect(result.status).toBe("Waived");
  expect(JSON.stringify(result.evidence)).toContain(waiver.id);
});
test("separate clicked release approval with actual execution evidence and persisted review measurement", async ({
  page,
}) => {
  await page.goto("/login");
  const { release, reviewer } = await releaseFixture(page, true);
  const eligible = await read(
    page,
    `/governance/reviewers?segmentId=${release.segmentId}&applicationId=${release.applicationId}&permission=Approve&pageSize=100`,
  );
  expect(eligible.items.some((x) => x.id === reviewer.id)).toBe(true);
  const approval = await requestReview(page, "approvals", release, reviewer);
  // Choose a real same-application suite; queued run creates its own evidence, no guessed seed artifact.
  await page.getByRole("link", { name: "HTH executions", exact: true }).click();
  const suiteOptions = page.getByLabel("Test suite").locator("option");
  await expect(suiteOptions).not.toHaveCount(1);
  let suiteId;
  for (const option of await suiteOptions.all()) {
    const id = await option.getAttribute("value");
    if (!id) continue;
    const suite = await read(page, "/suites/" + id);
    if (suite.applicationId === release.applicationId && suite.testIds.length > 0) {
      suiteId = id;
      break;
    }
  }
  expect(
    suiteId,
    "Provide an actual same-application executable suite",
  ).toBeTruthy();
  await page.getByLabel("Test suite").selectOption(suiteId);
  await page.getByLabel("Scenario").selectOption("passed");
  await page.getByLabel("Release UUID (optional)").fill(release.id);
  await page.getByLabel("Build number").fill("GOV-PROOF-" + Date.now());
  const queuedResponse = page.waitForResponse(
    (r) => r.url().endsWith("/executions") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue execution", exact: true })
    .click();
  const response = await queuedResponse;
  expect(response.status()).toBe(202);
  const queued = await response.json();
  await expect
    .poll(
      async () =>
        (await read(page, "/executions/" + queued.executionId)).status,
      { timeout: 30000 },
    )
    .toBe("Passed");
  await page.getByRole("button", { name: "Reload current execution" }).click();
  const execution = await read(page, "/executions/" + queued.executionId);
  expect(execution.releaseId).toBe(release.id);
  const artifact = execution.evidence.find((e) => e.validated);
  expect(
    artifact,
    "Worker must produce actual validated evidence",
  ).toBeTruthy();
  await page.getByRole("link", { name: "Governance & Compliance", exact: true }).click();
  await page.getByRole("button", { name: "approvals", exact: true }).click();
  await page.getByLabel("Filter q", { exact: true }).fill(approval.code);
  await page.getByRole("link", { name: approval.name, exact: true }).click();
  await page.getByLabel("Evidence UUID").fill(artifact.id);
  await page
    .getByLabel("Evidence reason")
    .fill("Validated exact release execution proof");
  const attached = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/approvals/${approval.id}/evidence`) &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Attach evidence", exact: true })
    .click();
  expect((await attached).status()).toBe(200);
  const linked = await read(page, `/approvals/${approval.id}`);
  expect(linked.evidence.some((e) => e.evidenceId === artifact.id)).toBe(true);
  expect(linked.history.some((h) => h.action === "EvidenceAttached")).toBe(
    true,
  );
  await approve(page, "approvals", approval, reviewer);
  const body = await evaluate(page, release);
  const result = body.evaluations[0].results.find(
    (r) => r.rule === "approvals" || r.definition.rule === "approvals",
  );
  expect(result.value).toBe(100);
  expect(result.status).toBe("Pass");
  expect(
    body.evaluations[0].snapshot.drilldowns.approvals.history.some(
      (a) => a.id === approval.id && a.valid && a.reviewer.id === reviewer.id,
    ),
  ).toBe(true);
});
