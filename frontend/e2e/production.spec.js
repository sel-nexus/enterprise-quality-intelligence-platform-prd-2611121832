/** Click real incident, lesson and feedback journeys; execute only in the lead-owned E2E phase. */
import { test, expect, expectHttpDiagnostic, collectBrowserErrors } from "./bounded-diagnostics";
/** Obtain an authenticated browser and select only owned synthetic deployment fixtures. */
async function login(page) {
  await expect(page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
}
test("records an incident and lesson, creates feedback test and rechecks backend provenance", async ({
  page,
}) => {
  await page.goto("/login");
  await login(page);
  const response = await page.request.get(
    "/api/v1/deployments?applicationId=20000000-0000-4000-8000-000000000001",
  );
  expect(response.ok()).toBeTruthy();
  const deployment = (await response.json()).items.find(
    (x) => x.code === "EQIP-DEMO-CLAIMS-DEPLOYMENT",
  );
  expect(deployment).toBeTruthy();
  const suffix = Date.now();
  await page.getByRole("link", { name: "Production quality", exact: true }).click();
  await page.getByRole("button", { name: "events", exact: true }).click();
  await page.getByLabel("Filter Deployment UUID", { exact: true }).fill(deployment.id);
  await page
    .getByRole("button", { name: "Create events", exact: true })
    .click();
  await page.getByLabel("Code", { exact: true }).fill(`E2E-INCIDENT-${suffix}`);
  await page
    .getByLabel("summary", { exact: true })
    .fill("Synthetic incident for feedback");
  await page
    .getByLabel("Occurrence time (ISO with timezone)")
    .fill("2026-01-01T00:01:00Z");
  await page
    .getByLabel("Detection time (ISO with timezone)")
    .fill("2026-01-01T00:02:00Z");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Record saved" }),
  ).toBeVisible();
  const eventResponse = await page.request.get(
    `/api/v1/production-events?deploymentId=${deployment.id}&q=E2E-INCIDENT-${suffix}`,
  );
  const event = (await eventResponse.json()).items[0];
  expect(event.kind).toBe("Incident");
  await page.getByRole("button", { name: "lessons", exact: true }).click();
  await page.getByLabel("Filter Deployment UUID", { exact: true }).fill(deployment.id);
  await page.getByRole("button", { name: "Create lessons" }).click();
  await page.getByLabel("Code", { exact: true }).fill(`E2E-LESSON-${suffix}`);
  await page.getByLabel("Event UUID", { exact: true }).fill(event.id);
  await page.getByLabel("summary", { exact: true }).fill("Regression gap");
  await page
    .getByLabel("Root cause", { exact: true })
    .fill("Missing negative scenario");
  await page
    .getByLabel("Corrective action", { exact: true })
    .fill("Add regression scenario");
  await page
    .getByLabel("Learned time (ISO with timezone)")
    .fill("2026-01-01T00:03:00Z");
  await page.getByRole("button", { name: "Save record" }).click();
  await page.getByRole("button", { name: "Create feedback test" }).click();
  await page
    .getByLabel("Test code", { exact: true })
    .fill(`E2E-TEST-${suffix}`);
  await page
    .getByLabel("Test name", { exact: true })
    .fill("Production negative regression");
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Feedback test", exact: true }),
  ).toBeVisible();
  const lessons = await page.request.get(
    `/api/v1/lessons?deploymentId=${deployment.id}&q=E2E-LESSON-${suffix}`,
  );
  const lesson = (await lessons.json()).items[0];
  expect(lesson.eventId).toBe(event.id);
  const testResponse = await page.request.get(
    `/api/v1/tests/${lesson.feedbackTestId}`,
  );
  expect(testResponse.ok()).toBeTruthy();
  const actual = await testResponse.json();
  expect(actual.linkedReleaseId).toBe(deployment.releaseId);
  expect(actual.tags).toContain(`lesson:${lesson.id}`);
  await page.getByRole("link", { name: "Feedback test", exact: true }).click();
  await expect(
    page.getByText("Production negative regression", { exact: true }).first(),
  ).toBeVisible();
});
test("shows a real missing-record error fixture and recovers without request interception", async ({
  page,
  browserErrors,
  expectedHttpErrors,
}) => {
  // Establish a real server cookie before mounting the negative-case page.
  // Public restore probes may be aborted by StrictMode before their bodies can
  // justify a diagnostic exception; this case tests authenticated production.
  const authenticated = await page.context().request.post("/api/v1/auth/login", {
    headers: { Origin: new URL(process.env.E2E_BASE_URL ?? "http://127.0.0.1:5173").origin },
    data: {
      email: "admin@eqip.example",
      password: process.env.DEV_PASSWORD ?? "EqipDemo!2026",
    },
  });
  expect(authenticated.status()).toBe(200);
  const restored = await page.context().request.get("/api/v1/auth/me");
  expect(restored.status()).toBe(200);
  // The negative deep link is this authenticated tab's initial entry.
  const deepPage = await page.context().newPage();
  const finishDeepErrors = collectBrowserErrors(deepPage, browserErrors, expectedHttpErrors);
  try {
    page = deepPage;
    expectHttpDiagnostic(expectedHttpErrors, "/api/v1/production-events/ffffffff-ffff-4fff-8fff-ffffffffffff", "GET", 404,
      "NOT_FOUND", "Production record not found.");
    await page.goto(
      "/production?tab=events&detail=ffffffff-ffff-4fff-8fff-ffffffffffff",
    );
    await expect(page.getByRole("alert")).toContainText(
      "Production record not found",
    );
    await page.getByLabel("Filter q", { exact: true }).fill("nonexistent-production-errorfixture");
    await expect(
      page.getByText("No observations match this scope."),
    ).toBeVisible();
  } finally {
    await finishDeepErrors();
    await deepPage.close();
  }
});
