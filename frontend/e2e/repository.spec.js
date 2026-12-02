/** Exercise real clicked repository persistence without API mocks. */
import { randomUUID } from "node:crypto";
import { test, expect } from "./fixtures";
/** Authenticate using the visible simulated SSO form. */
async function login(page, email) {
  // A click does not await persisted logout or the subsequent identity render.
  await expect(page).toHaveURL(/\/login$/, { timeout: 30000 });
  await expect(
    page.getByRole("heading", { name: "Sign in to EQIP", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password")
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
}
test("creates, links, edits, clones, imports and retires real test assets", async ({
  page,
}, testInfo) => {
  // Budget the full multi-login, cross-feature journey, not global waits.
  testInfo.setTimeout(120000);
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  const applications = await page.request.get(
    "/api/v1/applications?pageSize=100",
  );
  expect(applications.ok()).toBeTruthy();
  const apps = (await applications.json()).items.filter(
    (app) => app.segment.name === "Insurance",
  );
  expect(
    apps.length,
    "Parent must provision a real Insurance application fixture",
  ).toBeGreaterThan(0);
  // Keep UUID uniqueness without numeric runs that name PII masking can redact.
  const code = `E2E-REPO-${randomUUID().replace(/\d/g, (digit) => "ghijklmnop"[Number(digit)])}`;
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Name", { exact: true }).fill(code);
  await page.locator("#repo-application").selectOption(apps[0].id);
  await page.locator("#repo-status").selectOption("Active");
  await page
    .getByLabel("Coverage area", { exact: true })
    .fill("Synthetic claims");
  await page
    .getByLabel("Portfolio (CTO)", { exact: true })
    .fill("Synthetic CTO");
  await page.getByLabel("Project", { exact: true }).fill("Demo");
  const createdResponse = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/tests") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save test", exact: true }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const test = await created.json();
  expect(test.code).toBe(code);
  // Retained inventory can push this record beyond the name-sorted first page.
  await page.getByLabel("Search", { exact: true }).fill(code);
  await page.getByRole("link", { name: code, exact: true }).click();
  await page.getByRole("button", { name: "Edit test", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill(`${code}-edited`);
  const editedResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/tests/${test.id}`) && r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save test", exact: true }).click();
  expect((await (await editedResponse).json()).version).toBe(2);
  await page.getByRole("button", { name: "clone", exact: true }).click();
  await page.getByLabel("Reason", { exact: true }).fill("Synthetic reuse");
  await page.getByLabel("Clone code").fill(`${code}-clone`);
  await page.getByLabel("Clone name").fill(`${code}-clone`);
  const clonedResponse = page.waitForResponse((r) =>
    r.url().endsWith(`/tests/${test.id}/clone`),
  );
  await page.getByRole("button", { name: "Confirm clone" }).click();
  expect((await clonedResponse).status()).toBe(200);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, "reviewer@eqip.example");
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  await page.getByLabel("Search", { exact: true }).fill(code);
  await page.getByRole("link", { name: `${code}-edited`, exact: true }).click();
  await page.getByRole("button", { name: "approve", exact: true }).click();
  await page
    .getByLabel("Reason", { exact: true })
    .fill("Independent synthetic review");
  const approvedResponse = page.waitForResponse((r) =>
    r.url().endsWith(`/tests/${test.id}/approve`),
  );
  await page.getByRole("button", { name: "Confirm approve" }).click();
  const approved = await approvedResponse;
  expect(approved.status()).toBe(200);
  expect((await approved.json()).approvalStatus).toBe("Approved");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, "admin@eqip.example");
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  await page.getByLabel("Search", { exact: true }).fill(code);
  await page.getByRole("link", { name: `${code}-edited`, exact: true }).click();
  await page
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  await expect(page.getByText(/Version 1 · Created/)).toBeVisible();
  await page.getByRole("link", { name: "Suites", exact: true }).click();
  await page.getByRole("button", { name: "Create suite", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill(`${code}-suite`);
  await page.getByLabel("Name", { exact: true }).fill(`${code}-suite`);
  await page.locator("#repo-application").selectOption(apps[0].id);
  await page.getByLabel("Included test IDs").fill(test.id);
  const suiteResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/suites") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save suite" }).click();
  const suite = await suiteResponse;
  expect(suite.status()).toBe(201);
  expect((await suite.json()).testIds).toEqual([test.id]);
  const suiteId = (
    await page.request
      .get(`/api/v1/suites?applicationId=${apps[0].id}&q=${code}-suite`)
      .then((r) => r.json())
  ).items[0].id;
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  await page
    .getByLabel("Search applications, owners or exact technology")
    .fill(apps[0].code);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: apps[0].name, exact: true }).click();
  await expect(
    page.getByRole("link", { name: `${code}-suite · ${code}-suite` }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit application", exact: true })
    .click();
  await page
    .getByLabel("Test suite reference IDs", { exact: true })
    .fill(suiteId);
  const applicationResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/applications/${apps[0].id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  expect((await applicationResponse).status()).toBe(200);
  await page
    .getByRole("link", { name: `${code}-suite · ${code}-suite` })
    .click();
  const suiteDetailResponse = await page.request.get(
    `/api/v1/suites/${suiteId}`,
  );
  expect(suiteDetailResponse.ok()).toBeTruthy();
  const suiteDetail = await suiteDetailResponse.json();
  expect(suiteDetail.passRate).toBeNull();
  expect(suiteDetail.failureRate).toBeNull();
  expect(suiteDetail.averageDuration).toBeNull();
  expect(suiteDetail.executionHistory).toEqual([]);
  const metrics = page.getByRole("region", { name: "Suite execution metrics" });
  await expect(metrics).toContainText(suiteDetail.executionAvailability);
  await expect(metrics).toContainText("Pass rateUnavailable");
  await expect(metrics).toContainText("Failure rateUnavailable");
  await expect(metrics).toContainText(
    "Average durationUnavailable: no recorded durations",
  );
  await expect(metrics).toContainText("No execution history for this suite.");
  await expect(page.getByText(/until execution workspace/)).toHaveCount(0);

  await page.getByRole("link", { name: "HTH executions", exact: true }).click();
  await page
    .getByRole("combobox", { name: /^Test suite/ })
    .selectOption(suiteId);
  await page
    .getByRole("combobox", { name: /^Scenario/ })
    .selectOption("passed");
  await page.getByLabel("Build number", { exact: true }).fill(`${code}-build`);
  const queuedResponse = page.waitForResponse(
    (r) => r.url().endsWith("/executions") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue execution", exact: true })
    .click();
  const queued = await queuedResponse;
  expect(queued.status()).toBe(202);
  const run = await queued.json();
  expect(run.simulated).toBe(true);
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`/api/v1/suites/${suiteId}`);
        expect(response.ok()).toBeTruthy();
        return (await response.json()).lastExecutionResult;
      },
      { timeout: 30000 },
    )
    .toBe("Passed");
  const executedResponse = await page.request.get(`/api/v1/suites/${suiteId}`);
  expect(executedResponse.ok()).toBeTruthy();
  const executed = await executedResponse.json();
  expect(executed.passRate).toBe(100);
  expect(executed.failureRate).toBe(0);
  expect(executed.averageDuration).toBeGreaterThan(0);
  expect(executed.executionHistory).toHaveLength(1);
  expect(executed.executionHistory[0].id).toBe(run.executionId);
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  await page.getByRole("link", { name: "Suites", exact: true }).click();
  await page.getByLabel("Search", { exact: true }).fill(`${code}-suite`);
  await page.getByRole("link", { name: `${code}-suite`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`tab=suites.*id=${suiteId}`));
  await expect(metrics).toContainText("Pass rate100%");
  await expect(metrics).toContainText("Failure rate0%");
  await expect(metrics).toContainText(
    `Average duration${executed.averageDuration} ms`,
  );
  const history = page.getByRole("table", { name: "Suite execution history" });
  await expect(history).toContainText(executed.executionHistory[0].buildNumber);
  await expect(history).toContainText(executed.executionHistory[0].status);
  await expect(history).toContainText(executed.executionHistory[0].startTime);
  await expect(history).toContainText(
    `${executed.executionHistory[0].duration} ms`,
  );
  await expect(
    history.getByRole("link", {
      name: executed.executionHistory[0].code,
      exact: true,
    }),
  ).toHaveAttribute("href", `/executions?id=${run.executionId}`);
  await expect(
    page.getByText(/No execution history for this suite/),
  ).toHaveCount(0);
  await expect(page.getByText(/until execution workspace/)).toHaveCount(0);
  await page
    .getByRole("link", { name: "Test repository", exact: true })
    .click();
  await page.getByLabel("Search", { exact: true }).fill(code);
  await page.getByRole("link", { name: `${code}-edited`, exact: true }).click();
  await page.getByRole("button", { name: "retire", exact: true }).click();
  await page.getByLabel("Reason", { exact: true }).fill("Synthetic retirement");
  const retiredResponse = page.waitForResponse((r) =>
    r.url().endsWith(`/tests/${test.id}/retire`),
  );
  await page.getByRole("button", { name: "Confirm retire" }).click();
  expect((await (await retiredResponse).json()).status).toBe("Retired");
  await page.getByRole("button", { name: "Import tests" }).click();
  await page.getByLabel("Test JSON").fill(
    JSON.stringify([
      {
        code: `${code}-import`,
        name: `${code}-import`,
        type: "ManualTestCase",
        testingType: "Functional",
        applicationId: apps[0].id,
        ownerId: test.ownerId,
        priority: "Low",
        status: "Draft",
        automationStatus: "Manual",
        framework: "",
        coverageArea: "Synthetic",
        portfolio: "Synthetic CTO",
        project: "Demo",
        tags: [],
        evidenceRequirements: [],
        linkedRequirementId: null,
        linkedStoryId: null,
        linkedReleaseId: null,
      },
    ]),
  );
  const importedResponse = page.waitForResponse((r) =>
    r.url().endsWith("/tests/import"),
  );
  await page.getByRole("button", { name: "Validate and import" }).click();
  expect((await importedResponse).status()).toBe(201);
});
