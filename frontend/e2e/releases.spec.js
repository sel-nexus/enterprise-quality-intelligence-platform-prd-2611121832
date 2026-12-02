/** Deliver real clicked evaluation and backend error journeys; do not mock HTTP. */
import { randomUUID } from "node:crypto";
import { test, expect, expectHttpDiagnostic } from "./bounded-diagnostics";
/** Compare complete captured payloads while ignoring only relation row order. */
function capturedEvaluation(evaluation) {
  return {
    ...evaluation,
    results: [...evaluation.results].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
test("evaluate release and inspect blocked missing evidence plus real stale error", async ({
  page,
  expectedHttpErrors,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  const meResponse = await page.request.get("/api/v1/auth/me");
  expect(meResponse.status()).toBe(200);
  const me = await meResponse.json();
  const applicationsResponse = await page.request.get(
    "/api/v1/applications?q=EQIP-DEMO-POLICY&pageSize=100",
  );
  expect(applicationsResponse.status()).toBe(200);
  const applications = await applicationsResponse.json();
  const app = applications.items.find((x) => x.code === "EQIP-DEMO-POLICY");
  expect(app).toBeTruthy();
  const code = `REL-E2E-${randomUUID()}`;
  await page
    .getByRole("link", { name: "Release readiness", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create release", exact: true })
    .click();
  await page.getByLabel("Release code", { exact: true }).fill(code);
  await page.getByLabel("Release name", { exact: true }).fill(code);
  await page.getByLabel("Application UUID", { exact: true }).fill(app.id);
  await page.getByLabel("Segment UUID", { exact: true }).fill(app.segmentId);
  await page.getByLabel("Release owner UUID", { exact: true }).fill(me.user.id);
  await page.getByLabel("QE owner UUID", { exact: true }).fill(me.user.id);
  await page
    .getByLabel("Release date (ISO UTC)", { exact: true })
    .fill("2030-01-01T00:00:00Z");
  const creating = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/v1/releases" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save release", exact: true }).click();
  const created = await creating;
  expect(created.status()).toBe(201);
  const release = await created.json();
  expect(release.code).toBe(code);
  expect(release.evaluations).toEqual([]);
  expect(release.gates).toHaveLength(16);
  await expect(
    page.getByRole("heading", { name: code, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("No current evaluation. Evaluate to capture evidence.", {
      exact: true,
    }),
  ).toBeVisible();

  // Own the missing Report requirement; never depend on other journeys' evidence.
  const headers = {
    "X-CSRF-Token": me.csrfToken,
    Origin: new URL(page.url()).origin,
  };
  const testResponse = await page.request.post("/api/v1/tests", {
    headers,
    data: {
      code: `${code}-TEST`,
      name: `${code} missing Report`,
      applicationId: app.id,
      ownerId: me.user.id,
      type: "ManualTestCase",
      testingType: "Functional",
      priority: "High",
      status: "Active",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Release evidence",
      portfolio: "Synthetic E2E",
      project: code,
      tags: ["synthetic-e2e"],
      evidenceRequirements: ["Report"],
      linkedRequirementId: null,
      linkedStoryId: null,
      linkedReleaseId: release.id,
    },
  });
  expect(testResponse.status()).toBe(201);
  const ownedTest = await testResponse.json();
  expect(ownedTest.evidenceRequirements).toEqual(["Report"]);
  expect(ownedTest.linkedReleaseId).toBe(release.id);
  // Linking inputs can advance the version. Reload before the first real UI evaluation.
  const reloading = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/v1/releases/${release.id}` &&
      r.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  const reloadResponse = await reloading;
  expect(reloadResponse.status()).toBe(200);
  const readyToEvaluate = await reloadResponse.json();
  await expect(
    page.getByRole("button", { name: "Evaluate release", exact: true }),
  ).toBeEnabled();
  const initialResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Evaluate release", exact: true })
    .click();
  const initial = await initialResponse;
  expect(initial.status()).toBe(200);
  expect(initial.request().postDataJSON()).toEqual({
    version: readyToEvaluate.version,
  });
  const firstEvaluation = await initial.json();
  expect(firstEvaluation.evaluations).toHaveLength(1);
  await expect(page.getByText(/Current cached evaluation;/)).toBeVisible();
  await page.getByRole("link", { name: "gates", exact: true }).click();
  const before = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  expect(before.evaluations).toHaveLength(1);
  expect(capturedEvaluation(before.evaluations[0])).toEqual(
    capturedEvaluation(firstEvaluation.evaluations[0]),
  );
  expect(before.evaluations[0].sourceVersion + 1).toBe(before.version);
  const gate = before.gates.find((x) => x.rule === "evidence");
  expect(gate).toBeTruthy();
  expect(gate.mandatory).toBe(true);
  expect(gate.applicable).toBe(true);
  const weight = gate.weight === 2 ? 3 : 2;
  await page
    .getByLabel(`${gate.name} weight`, { exact: true })
    .fill(String(weight));
  const configuredResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/gates/${gate.id}`) && r.request().method() === "PATCH",
  );
  await page
    .getByRole("button", { name: `Save ${gate.name}`, exact: true })
    .click();
  expect((await configuredResponse).status()).toBe(200);
  await expect(page.getByText(/Current summary invalidated/)).toBeVisible();
  const configured = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  expect(configured.version).toBe(before.version + 1);
  expect(configured.overallReadinessScore).toBeNull();
  expect(configured.qualityGateStatus).toBe("Unavailable");
  expect(configured.evaluations.map(capturedEvaluation)).toEqual(
    before.evaluations.map(capturedEvaluation),
  );
  expect(configured.evaluations).toHaveLength(1);
  const retainedGate = configured.gates.find((x) => x.id === gate.id);
  expect(retainedGate.version).toBe(gate.version + 1);
  expect(retainedGate.configHistory).toHaveLength(
    gate.configHistory.length + 1,
  );
  expect(retainedGate.weight).toBe(weight);
  expect(retainedGate.configHistory[0].snapshot.weight).toBe(weight);
  await page.getByRole("link", { name: "readiness", exact: true }).click();
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Evaluate release" }).click();
  const evaluated = await response;
  expect(evaluated.status()).toBe(200);
  expect(evaluated.request().postDataJSON()).toEqual({
    version: configured.version,
  });
  const body = await evaluated.json();
  expect(body.evaluations[0].sourceVersion).toBe(configured.version);
  expect(
    body.evaluations[0].results.find((x) => x.gateId === gate.id).definition
      .weight,
  ).toBe(weight);
  const persisted = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  expect(capturedEvaluation(persisted.evaluations[0])).toEqual(
    capturedEvaluation(body.evaluations[0]),
  );
  expect(persisted.evaluations).toHaveLength(2);
  expect(capturedEvaluation(persisted.evaluations[1])).toEqual(
    capturedEvaluation(before.evaluations[0]),
  );
  const missingReport = body.evaluations[0].results.find(
    (x) => x.gateId === gate.id,
  );
  expect(missingReport.status).toBe("Fail");
  expect(missingReport.evidence).toMatchObject({
    value: 0,
    numerator: 0,
    denominator: 1,
    records: [ownedTest.id],
    source: "Validated latest per-result required artifact matches",
  });
  expect(body.recommendation).toBe("Blocked");
  expect(
    body.evaluations[0].results.some(
      (x) => x.availability === "Unavailable" && x.status === "Fail",
    ),
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Recommendation: Blocked" }),
  ).toBeVisible();
  await expect(
    page
      .getByText(/Validated latest per-result required artifact matches/)
      .first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "history", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Inspect captured evidence" }),
  ).toHaveCount(2);
  await page
    .locator(
      `a[href="/releases?id=${release.id}&tab=drilldowns&history=${before.evaluations[0].id}"]`,
    )
    .click();
  await expect(page).toHaveURL(
    new RegExp(`history=${before.evaluations[0].id}`),
  );
  await expect(
    page.getByRole("heading", { name: "Historical recommendation: Blocked" }),
  ).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^Captured gate definitions and results$/ })
    .click();
  await page.getByRole("link", { name: "readiness", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Evaluate release", exact: true }),
  ).toBeEnabled();
  const concurrent = await page.request.post(
    `/api/v1/releases/${release.id}/evaluate`,
    {
      headers: {
        "X-CSRF-Token": me.csrfToken,
        Origin: new URL(page.url()).origin,
      },
      data: { version: body.version },
    },
  );
  expect(concurrent.status()).toBe(200);
  expectHttpDiagnostic(
    expectedHttpErrors,
    `/api/v1/releases/${release.id}/evaluate`,
    "POST",
    409,
    "VERSION_CONFLICT",
    "Release changed. Reload first.",
  );
  const stale = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Evaluate release" }).click();
  const staleResponse = await stale;
  expect(staleResponse.status()).toBe(409);
  expect((await staleResponse.json()).error.code).toBe("VERSION_CONFLICT");
  await expect(page.getByRole("alert")).toContainText("Reload before retrying");
});
