/** Exercise real clicked repository persistence without API mocks. */
import { test, expect } from "./fixtures";
/** Authenticate using the visible simulated SSO form. */
async function login(page, email) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password")
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
}
test("creates, links, edits, clones, imports and retires real test assets", async ({
  page,
}) => {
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
  const code = `E2E-REPO-${Date.now()}`;
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Name", { exact: true }).fill(code);
  await page.locator("#repo-application").selectOption(apps[0].id);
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
  await page.goto(`/repository?id=${test.id}`);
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
  await page.goto(`/repository?id=${test.id}`);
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
  await page.goto(`/applications?detail=${apps[0].id}`);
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
  await expect(page.getByText(/Pass rate, failure rate/)).toContainText(
    "unavailable",
  );
  await page.goto(`/repository?id=${test.id}`);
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
