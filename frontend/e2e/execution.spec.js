/** Deliver real clicked execution/evidence journey; parent runs API, worker and browser. */
import { test as base, expect, collectBrowserErrors } from "./fixtures";
const test = base.extend({
  browserErrors: [async ({ page }, use) => {
    const errors = [];
    errors.expectedConflicts = [];
    const finish = collectBrowserErrors(page, errors);
    try { await use(errors); } finally { await finish(); }
    for (const diagnostic of errors.expectedConflicts) {
      const index = errors.indexOf(diagnostic);
      expect(index, "The precisely asserted conflict diagnostic must be collected").toBeGreaterThanOrEqual(0);
      errors.splice(index, 1);
    }
    delete errors.expectedConflicts;
    expect(errors, "No unexpected browser errors are allowed").toEqual([]);
  }, { auto: true }],
});
/** Allow one diagnostic only from this asserted endpoint/method conflict, never unrelated HTTP/runtime errors. */
function expectedConflict(page, browserErrors, path, method, status = 409) {
  const diagnostics = [];
  const started = Date.now();
  const capture = message => {
    if (message.type() === "error" &&
        message.text() === `Failed to load resource: the server responded with a status of ${status} (${status === 422 ? "Unprocessable Entity" : "Conflict"})` &&
        message.args().length === 0 && message.location().lineNumber === 0 && message.location().columnNumber === 0 &&
        message.location().url === new URL(path, page.url()).href && Date.now() - started <= 1000) {
      diagnostics.push(message.text());
    }
  };
  page.on("console", capture);
  return async (result, code) => {
    try {
      expect(new URL(result.url()).pathname).toBe(path);
      expect(result.request().method()).toBe(method);
      expect(result.status()).toBe(status);
      expect((await result.json()).error.code).toBe(code);
      expect(diagnostics.length).toBeLessThanOrEqual(1);
      browserErrors.expectedConflicts.push(...diagnostics);
    } finally { page.off("console", capture); }
  };
}

test("queues a simulated run, polls persisted results, attaches evidence and reopens detail", async ({
  page,
  browserErrors,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page.getByRole("link", { name: "HTH executions" }).click();
  await expect(page.getByLabel("Test suite").locator("option")).not.toHaveCount(
    1,
  );
  const suite = await page
    .getByLabel("Test suite")
    .locator("option")
    .nth(1)
    .getAttribute("value");
  await page.getByLabel("Test suite").selectOption(suite);
  const meResponse = await page.request.get("/api/v1/auth/me");
  expect(meResponse.status()).toBe(200);
  const me = await meResponse.json();
  const headers = { "X-CSRF-Token": me.csrfToken, Origin: new URL(page.url()).origin };
  const suitesResponse = await page.request.get("/api/v1/suites?pageSize=100");
  expect(suitesResponse.status()).toBe(200);
  const suites = (await suitesResponse.json()).items;
  const selectedSuite = suites.find(x => x.id === suite);
  expect(selectedSuite).toBeTruthy();
  const appResponse = await page.request.get(`/api/v1/applications/${selectedSuite.applicationId}`);
  expect(appResponse.status()).toBe(200);
  const app = await appResponse.json();
  const envResponse = await page.request.post("/api/v1/environments", { headers, data: {
    code: `EXEC-ENV-${Date.now()}`, name: "Execution synthetic environment", type: "QA",
    segmentId: app.segmentId, applicationIds: [app.id], ownerId: me.user.id,
    availabilityStatus: "Available", healthStatus: "Healthy", activeUsers: 0, capacity: 5,
    dataRefreshStatus: "Current", lastRefreshDate: new Date().toISOString(),
  } });
  expect(envResponse.status(), await envResponse.text()).toBe(201);
  const environment = await envResponse.json();
  const mappedSuites = suites.filter(x => x.applicationId === app.id);
  const dataResponse = await page.request.post("/api/v1/datasets", { headers, data: {
    code: `EXEC-DATA-${Date.now()}`, name: "Execution synthetic reference", applicationId: app.id,
    segmentId: app.segmentId, environmentId: environment.id, ownerId: me.user.id,
    dataType: "Reference", sourceSystem: "Synthetic E2E", sensitivity: "Internal", synthetic: true,
    expirationDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    suiteIds: mappedSuites.map(x => x.id),
    requirementKeys: [...new Set(mappedSuites.flatMap(x => x.testDataRequirements))],
  } });
  expect(dataResponse.status(), await dataResponse.text()).toBe(201);
  const dataset = await dataResponse.json();
  const provisioned = await page.request.post(`/api/v1/datasets/${dataset.id}/provision`, { headers, data: { version: dataset.version } });
  expect(provisioned.status(), await provisioned.text()).toBe(200);
  expect((await provisioned.json()).readiness).toEqual({ status: "Ready", issues: [] });
  await page.getByLabel("Environment UUID (optional)", { exact: true }).fill(environment.id);
  await page.getByLabel("Scenario").selectOption("failed");
  const build = `E2E-${Date.now()}`;
  await page.getByLabel("Build number").fill(build);
  const submission = page.waitForResponse(
    (r) => r.url().endsWith("/executions") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue execution", exact: true })
    .click();
  const submissionResponse = await submission;
  expect(submissionResponse.status(), await submissionResponse.text()).toBe(202);
  const queued = await submissionResponse.json();
  // The recheck returned a 409 error envelope, not a queue DTO. Assert HTTP first.
  expect(queued).toEqual({ jobId: expect.any(String), executionId: expect.any(String), status: "Queued", simulated: true });
  await expect(page).toHaveURL(new RegExp(queued.executionId));
  await expect
    .poll(
      async () => {
        await page
          .getByRole("button", { name: "Reload current execution" })
          .click();
        const heading = page.getByRole("heading", {
          name: new RegExp(`Build ${build}`),
        });
        return await heading.textContent();
      },
      { timeout: 30000 },
    )
    .toContain("Failed");
  const persistedResponse = await page.request.get(`/api/v1/executions/${queued.executionId}`);
  expect(persistedResponse.status()).toBe(200);
  const persisted = await persistedResponse.json();
  expect(persisted.status).toBe("Failed");
  expect(persisted.environmentId).toBe(environment.id);
  await expect(page.getByRole("table").last()).toContainText("FAILED");
  await page
    .getByRole("button", { name: "Favorite execution", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove favorite" }),
  ).toBeVisible();
  const resultOption = page
    .getByLabel("Evidence result")
    .locator("option")
    .nth(1);
  const result = await resultOption.getAttribute("value");
  await page.getByLabel("Evidence result").selectOption(result);
  await page
    .getByLabel("Reference", { exact: true })
    .fill(`https://simulation.example/artifacts/${build}.pdf`);
  await page.getByLabel("Evidence title").fill(`${build} evidence`);
  await page.getByLabel("SHA-256 checksum").fill("a".repeat(64));
  await page.getByLabel("Size bytes").fill("100");
  const attachment = page.waitForResponse(
    (r) => r.url().endsWith("/evidence") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Attach evidence", exact: true })
    .click();
  expect((await attachment).status()).toBe(201);
  await page.reload();
  await expect(
    page.getByRole("link", { name: `${build} evidence` }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove favorite" }),
  ).toBeVisible();
  // Real server validation error, not an intercepted/fabricated API fixture.
  const invalidSubmission = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/evidence" && r.request().method() === "POST");
  await page
    .getByLabel("Reference", { exact: true })
    .fill("https://unapproved.example/artifact.pdf");
  await page.getByLabel("Evidence title").fill("Rejected fixture");
  await page.getByLabel("SHA-256 checksum").fill("b".repeat(64));
  await page.getByLabel("Size bytes").fill("100");
  const allowInvalid = expectedConflict(page, browserErrors, "/api/v1/evidence", "POST", 422);
  await page
    .getByRole("button", { name: "Attach evidence", exact: true })
    .click();
  await allowInvalid(await invalidSubmission, "VALIDATION_ERROR");
  await expect(page.getByRole("alert")).toContainText(
    "Check the submitted fields",
  );
});
