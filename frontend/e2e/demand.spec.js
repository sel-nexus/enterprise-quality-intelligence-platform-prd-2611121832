/** Written, not executed here: real clicked intake-to-closure with distinct review and backend rereads. */
import { test, expect } from "./fixtures";
/** Authenticate by clicking the real login form. */
async function login(page, email) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password")
    .fill(process.env.EQIP_E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/i }).click();
  await page.waitForURL("**/overview");
}
/** Apply a user-selected lifecycle transition and await its persisted HTTP response. */
async function transition(page, status, reason) {
  await page.getByLabel("Next status").selectOption(status);
  await page.getByLabel("Action reason").fill(reason);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/transition") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Apply transition" }).click();
  expect((await response).status()).toBe(200);
  await expect(
    page.getByText(new RegExp("^" + status + " · Approval")),
  ).toBeVisible();
}
test("intake triage distinct approval funded assignment deliver close persists", async ({
  page,
}) => {
  await login(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Demand Management" }).click();
  await page.getByRole("link", { name: "New Intake", exact: true }).click();
  const name = "Browser demand " + Date.now();
  await page.getByLabel("Initiative Name", { exact: true }).fill(name);
  await page
    .getByLabel("Request Type", { exact: true })
    .selectOption("Test Automation Request");
  await page
    .getByLabel("Segment", { exact: true })
    .last()
    .selectOption({ label: "Insurance" });
  await page
    .getByLabel("Portfolio", { exact: true })
    .last()
    .selectOption({ label: "Insurance" });
  await page
    .getByLabel("Expected Value / Business Outcome")
    .fill("Improved regression coverage");
  await page
    .getByLabel("Target Go Live Date")
    .fill(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  await page.getByLabel("Estimated FTE").fill("2.25");
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/demands") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save demand" }).click();
  const entity = await (await created).json();
  expect(entity.estimatedFte).toBe("2.25");
  await transition(page, "In Review", "Triage complete");
  await transition(page, "Queued", "Priority accepted");
  await page.getByLabel("Action reason").fill("Distinct resource review");
  const requested = page.waitForResponse((r) =>
    r.url().endsWith("/request-approval"),
  );
  await page.getByRole("button", { name: "Request approval" }).click();
  expect((await requested).status()).toBe(200);
  await page.getByRole("button", { name: /Sign out/i }).click();
  await login(page, "reviewer@eqip.example");
  await page.goto(`/demand?view=all&id=${entity.id}`);
  await page.getByLabel("Action reason").fill("Portfolio funding approved");
  const approved = page.waitForResponse(
    (r) => r.url().includes("/approvals/") && r.url().endsWith("/decision"),
  );
  await page.getByRole("button", { name: "Approve demand" }).click();
  expect((await approved).status()).toBe(200);
  await expect(page.getByText(/^Approved · Approval/)).toBeVisible();
  await page.getByRole("button", { name: /Sign out/i }).click();
  await login(page, "admin@eqip.example");
  await page.goto(`/demand?view=all&id=${entity.id}`);
  await page
    .getByLabel("Assigned Owner")
    .selectOption({ label: "Alex Morgan" });
  await page
    .getByLabel("Assigned Team/Squad")
    .selectOption({ label: "Synthetic QE Squad" });
  await page.getByLabel("Committed FTE").fill("1.75");
  await page.getByLabel("Funding confirmed").check();
  await transition(page, "In Progress", "Owner and squad assigned");
  await transition(page, "Delivered", "Delivery evidence verified");
  await transition(page, "Closed", "Outcome accepted");
  const reread = await page.request.get(`/api/v1/demands/${entity.id}`);
  expect(reread.ok()).toBeTruthy();
  const saved = await reread.json();
  expect(saved.status).toBe("Closed");
  expect(saved.committedFte).toBe("1.75");
  expect(saved.approvals[0].requesterId).not.toBe(
    saved.approvals[0].reviewerId,
  );
  expect(saved.history.map((h) => h.action)).toEqual([
    "Created",
    "Transitioned",
    "Transitioned",
    "ApprovalRequested",
    "Reviewed",
    "Transitioned",
    "Transitioned",
    "Transitioned",
  ]);
  await page.reload();
  await expect(page.getByText(/^Closed · Approval/)).toBeVisible();
});

test("demand pipeline legend and contextual views persist on reload", async ({
  page,
}) => {
  await login(page, "admin@eqip.example");
  await page.goto("/demand?view=home");
  await expect(
    page.getByRole("img", { name: /FTE across pipeline stages|No demand FTE/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Pipeline legend" }),
  ).toBeVisible();
  for (const [view, label] of [
    ["portfolio", "By Portfolio"],
    ["queue", "Intake Queue"],
    ["backlog", "Backlog"],
    ["approved", "Approved Demand"],
    ["roadmap", "Portfolio Roadmap"],
    ["forecast", "Initiative Forecast"],
    ["resource", "Resource Requests"],
    ["fieldglass", "Fieldglass Requests"],
    ["insights", "Demand Insights"],
    ["capacity", "Capacity Reports"],
  ]) {
    await page.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp("view=" + view));
    await page.reload();
    await expect(
      page.getByRole("heading", { name: label, level: 1 }),
    ).toBeVisible();
  }
  await expect(
    page.getByText(/rolling 12-month forecast: Unavailable/),
  ).toBeVisible();
});
test("reader views persisted demand without mutation controls", async ({
  page,
}) => {
  await login(page, "reader@eqip.example");
  await page.goto("/demand?view=all");
  const response = await page.request.get("/api/v1/demands");
  expect(response.ok()).toBeTruthy();
  const records = await response.json();
  expect(records.items.length).toBeGreaterThan(0);
  await page.goto(`/demand?view=all&id=${records.items[0].id}`);
  await expect(
    page.getByRole("heading", { name: "Lifecycle / review" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Apply transition" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save demand" })).toHaveCount(
    0,
  );
});
