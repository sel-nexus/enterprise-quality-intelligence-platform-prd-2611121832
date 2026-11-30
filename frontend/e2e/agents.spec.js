/** Click actual analysis, critic and distinct-human review workflows; lead executes later. */
import { test, expect } from "./fixtures";
/** Sign in through the real UI with an explicitly provisioned identity. */
async function login(page, email) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
}
test("queues scoped analysis, inspects actual critics and obtains a distinct human rejection", async ({
  page,
}) => {
  const reviewerEmail =
    process.env.AGENTS_E2E_REVIEWER_EMAIL ?? "agents-reviewer@eqip.example";
  expect(
    reviewerEmail,
    "Lead must provision a distinct authorized reviewer before execution",
  ).toBeTruthy();
  await login(page, "admin@eqip.example");
  await page.goto("/agents");
  const card = page
    .getByRole("article")
    .filter({
      has: page.getByRole("heading", {
        name: "Quality Intelligence Agent",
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
  const queued = await (await response).json();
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
  await page.getByRole("button", { name: /sign out/i }).click();
  await login(page, reviewerEmail);
  await page.goto(`/agents?tab=recommendations&agentId=${run.agentId}`);
  const rec = page
    .getByRole("article")
    .filter({ hasText: run.recommendation.summary })
    .first();
  await rec.getByRole("button", { name: "Review recommendation" }).click();
  await page.getByLabel("Decision", { exact: true }).selectOption("Rejected");
  await page
    .getByLabel("Review reason")
    .fill("Distinct human confirms this remains simulated advice");
  await page.getByRole("button", { name: "Submit human decision" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Persisted successfully" }),
  ).toBeVisible();
  const reviewed = await (
    await page.request.get(`/api/v1/agent-runs/${run.id}`)
  ).json();
  expect(reviewed.recommendation.status).toBe("Rejected");
  expect(reviewed.recommendation.reviewerId).not.toBe(run.actorId);
  expect(reviewed.recommendation.appliedEntityId).toBeNull();
});
test("renders a real missing-record error fixture and offers retry", async ({
  page,
  browserErrors,
}) => {
  await login(page, "admin@eqip.example");
  const missingResponse = page.waitForResponse((response) =>
    response
      .url()
      .endsWith("/api/v1/agents/ffffffff-ffff-4fff-8fff-ffffffffffff"),
  );
  await page.goto("/agents?detail=ffffffff-ffff-4fff-8fff-ffffffffffff");
  expect((await missingResponse).status()).toBe(404);
  await expect(page.getByRole("alert")).toContainText("Agent not found");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  // Permit at most the exact Chromium resource error for this asserted 404 only.
  const expected =
    "Failed to load resource: the server responded with a status of 404 (Not Found)";
  const index = browserErrors.indexOf(expected);
  if (index !== -1) browserErrors.splice(index, 1);
});
