/** Deliver real clicked schedule/worker/history journey; intentionally not executed by this worker. */
import { test, expect } from "./bounded-diagnostics";

/** Create an isolated runnable suite in the authenticated owner's actual Insurance assignment. */
async function runnableFixture(page) {
  const identityResponse = await page.request.get("/api/v1/auth/me");
  expect(identityResponse.status()).toBe(200);
  const identity = await identityResponse.json();
  const applicationsResponse = await page.request.get("/api/v1/applications?pageSize=100");
  expect(applicationsResponse.status()).toBe(200);
  const applications = (await applicationsResponse.json()).items;
  const application = applications.find((app) => app.lifecycleStatus === "Active" &&
    app.segment.name === "Insurance" && identity.scopes.some((scope) =>
      scope.segmentId === app.segmentId && (!scope.applicationId || scope.applicationId === app.id)));
  expect(application, "Fixture owner must have an actual Insurance application assignment").toBeTruthy();
  const stamp = Date.now();
  const headers = { "X-CSRF-Token": identity.csrfToken, Origin: new URL(page.url()).origin };
  const testResponse = await page.request.post("/api/v1/tests", { headers, data: {
    code: `SCHED-TEST-${stamp}`, name: `Scheduling active test ${stamp}`,
    type: "AutomatedTestCase", testingType: "API", applicationId: application.id,
    ownerId: identity.user.id, priority: "High", status: "Active", automationStatus: "Automated",
    framework: "Vitest", coverageArea: "Scheduling contract", portfolio: "Synthetic", project: "Synthetic",
    tags: [], evidenceRequirements: [], linkedRequirementId: null, linkedStoryId: null, linkedReleaseId: null,
  } });
  expect(testResponse.status(), await testResponse.text()).toBe(201);
  const ownedTest = await testResponse.json();
  expect(ownedTest.status).toBe("Active");
  const suiteResponse = await page.request.post("/api/v1/suites", { headers, data: {
    code: `SCHED-SUITE-${stamp}`, name: `000 Scheduling suite ${stamp}`, type: "SmokeSuite",
    applicationId: application.id, ownerId: identity.user.id, testIds: [ownedTest.id],
    executionFrequency: "OnDemand", environmentRequirements: [], testDataRequirements: [], linkedReleaseIds: [],
  } });
  expect(suiteResponse.status(), await suiteResponse.text()).toBe(201);
  const suite = await suiteResponse.json();
  expect(suite.testIds).toEqual([ownedTest.id]);
  expect(suite.testDataRequirements).toEqual([]);
  expect(suite.ownerId).toBe(identity.user.id);
  expect(suite.applicationId).toBe(application.id);
  await page.getByRole("button", { name: "Reload schedules" }).click();
  const select = page.getByRole("combobox", { name: /^Test suite/ });
  await expect(select.getByRole("option", { name: suite.name, exact: true })).toHaveAttribute("value", suite.id);
  await select.selectOption(suite.id);
  await page.getByLabel("ownerId", { exact: true }).fill(identity.user.id);
  return { suite, application, ownedTest, ownerId: identity.user.id };
}
/** Authenticate using real cookie sessions. */
async function signIn(page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page.getByRole("link", { name: "Scheduling and automation" }).click();
}
test("creates, edits, pauses, resumes, worker executes and persisted history opens", async ({
  page,
}) => {
  test.setTimeout(180000);
  await signIn(page);
  const fixture = await runnableFixture(page);
  const name = `Schedule E2E ${Date.now()}`;
  await page.getByLabel("name", { exact: true }).fill(name);
  await page.getByLabel("environment", { exact: true }).fill("Synthetic QA");
  // Start the clock after fixture setup; leave time for edit/pause/resume before the worker runs.
  const startTime = new Date(Date.now() + 60000).toISOString();
  await page.getByLabel("startTime", { exact: true }).fill(startTime);
  await page.getByLabel("endTime", { exact: true }).fill(new Date(Date.now() + 3600000).toISOString());
  await page.getByRole("combobox", { name: /^frequency/ }).selectOption("Hourly");
  await page.getByRole("combobox", { name: /^scenario/ }).selectOption("passed");
  const createdResponse = page.waitForResponse(
    (r) => r.url().endsWith("/schedules") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create schedule", exact: true })
    .click();
  const response = await createdResponse;
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created.notificationRules).toEqual(["Completed", "Failed", "InApp"]);
  expect(created.timezone).toBe("UTC");
  expect(created.suiteId).toBe(fixture.suite.id);
  expect(created.applicationId).toBe(fixture.application.id);
  expect(created.ownerId).toBe(fixture.ownerId);
  expect(created.startTime).toBe(startTime);
  await page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  await page.getByLabel("environment", { exact: true }).fill("Synthetic UAT");
  const edit = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/schedules/${created.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await edit).status()).toBe(200);
  await expect(page.getByRole("heading", { name, exact: true }).locator("..")).toContainText("Synthetic UAT");
  for (const op of ["pause", "resume"]) {
    const action = page.waitForResponse((r) =>
      r.url().endsWith(`/schedules/${created.id}/${op}`),
    );
    await page
      .getByRole("button", { name: `${op} ${name}`, exact: true })
      .click();
    const res = await action;
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data.status).toBe(op === "pause" ? "Paused" : "Active");
    if (op === "pause") expect(data.nextRun).toBeNull();
    await expect(page.getByRole("button", {
      name: `${op === "pause" ? "resume" : "pause"} ${name}`, exact: true,
    })).toBeEnabled();
  }
  await expect
    .poll(
      async () => {
        const loaded = page.waitForResponse(
          (r) =>
            r.url().includes("/schedules") && r.request().method() === "GET",
        );
        await page.getByRole("button", { name: "Reload schedules" }).click();
        const data = await (await loaded).json();
        const execution = data.items.find((s) => s.id === created.id)?.executions[0];
        return { status: execution?.status, jobStatus: execution?.job?.status };
      },
      { timeout: 90000 },
    )
    .toEqual({ status: "Passed", jobStatus: "Completed" });
  const article = page
    .getByRole("heading", { name, exact: true })
    .locator("..");
  await expect(article).toContainText("PASSED");
  await expect(article).toContainText(`${fixture.ownedTest.code}: PASSED`);
  const link = article.getByRole("link", { name: /Passed/ }).first();
  await link.click();
  await expect(page).toHaveURL(/executions\?id=/);
  await expect(
    page.getByRole("heading", { name: /Build .*Passed/ }),
  ).toBeVisible();
  await expect(page.getByRole("table").last()).toContainText("PASSED");
  await page.getByRole("link", { name: "Scheduling and automation" }).click();
  const disable = page.waitForResponse((r) =>
    r.url().endsWith(`/schedules/${created.id}/disable`),
  );
  await page
    .getByRole("button", { name: `disable ${name}`, exact: true })
    .click();
  expect((await disable).status()).toBe(200);
});
test("real invalid-time fixture surfaces server validation and can be corrected", async ({
  page,
  expectedHttpErrors,
}) => {
  test.setTimeout(60000);
  await signIn(page);
  const fixture = await runnableFixture(page);
  await page
    .getByLabel("name", { exact: true })
    .fill(`Invalid schedule ${Date.now()}`);
  await page.getByLabel("environment", { exact: true }).fill("Synthetic QA");
  await page
    .getByLabel("startTime", { exact: true })
    .fill("2020-01-01T00:00:00Z");
  // Only this exact real negative response can consume one nearby native diagnostic.
  // The shared registration helper has no 422 reason phrase; keep that concurrent file untouched.
  expectedHttpErrors.push({
    path: "/api/v1/schedules", method: "POST", status: 422, code: "TIME_RANGE",
    message: "Start must not be in the past.", remaining: 1,
    diagnostic: "Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)",
  });
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/schedules") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create schedule", exact: true })
    .click();
  const invalid = await response;
  expect(new URL(invalid.url()).pathname).toBe("/api/v1/schedules");
  expect(invalid.request().method()).toBe("POST");
  expect(invalid.status()).toBe(422);
  expect((await invalid.json()).error).toMatchObject({
    code: "TIME_RANGE", message: "Start must not be in the past.",
  });
  await expect(page.getByRole("alert")).toHaveText("Start must not be in the past.");
  await expect(page.getByLabel("name", { exact: true })).not.toHaveValue("");
  const correctedTime = new Date(Date.now() + 3600000).toISOString();
  await page.getByLabel("startTime", { exact: true }).fill(correctedTime);
  await page.getByLabel("endTime", { exact: true }).fill(new Date(Date.now() + 7200000).toISOString());
  const correction = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/schedules" && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create schedule", exact: true }).click();
  const correctedResponse = await correction;
  expect(correctedResponse.status()).toBe(201);
  const corrected = await correctedResponse.json();
  expect(corrected.suiteId).toBe(fixture.suite.id);
  expect(corrected.startTime).toBe(correctedTime);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const disable = page.waitForResponse((r) =>
    r.url().endsWith(`/schedules/${corrected.id}/disable`) && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: `disable ${corrected.name}`, exact: true }).click();
  expect((await disable).status()).toBe(200);
});
