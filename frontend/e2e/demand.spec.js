/** Written, not executed here: real clicked intake-to-closure with distinct review and backend rereads. */
import { test, expect } from "./fixtures";
/** Read login and preferences responses before using the authenticated workspace. */
async function login(page, email) {
  const login = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/login" && r.request().method() === "POST");
  const preferences = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/preferences" && r.request().method() === "GET");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const identity = await login;
  expect(identity.status()).toBe(200);
  const user = await identity.json();
  const settingsResponse = await preferences;
  expect(settingsResponse.status()).toBe(200);
  const settings = await settingsResponse.json();
  await expect(page).toHaveURL(new URL(settings.defaultLandingPage, page.url()).href);
  return user;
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
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Demand Management" }).click();
  await page.getByRole("link", { name: "New Intake", exact: true }).click();
  const name = `Browser demand ${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
  const createdResponse = await created;
  expect(createdResponse.status()).toBe(201);
  const entity = await createdResponse.json();
  expect(entity.estimatedFte).toBe("2.25");
  await transition(page, "In Review", "Triage complete");
  await transition(page, "Queued", "Priority accepted");
  await page.getByLabel("Action reason").fill("Distinct resource review");
  const requested = page.waitForResponse((r) =>
    r.url().endsWith("/request-approval"),
  );
  await page.getByRole("button", { name: "Request approval" }).click();
  expect((await requested).status()).toBe(200);
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.getByRole("button", { name: /Sign out/i }).click();
  await login(page, "reviewer@eqip.example");
  await page.getByRole("link", { name: "Demand Management", exact: true }).click();
  await page.getByRole("link", { name: "All Demand", exact: true }).click();
  const searching = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/demands" && new URL(r.url()).searchParams.get("q") === name);
  await page.getByLabel("Global demand search").fill(name);
  const matches = await searching;
  expect(matches.status()).toBe(200);
  expect((await matches.json()).items.map(d => d.id)).toEqual([entity.id]);
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Action reason").fill("Portfolio funding approved");
  const approved = page.waitForResponse(
    (r) => r.url().includes("/approvals/") && r.url().endsWith("/decision"),
  );
  await page.getByRole("button", { name: "Approve demand" }).click();
  expect((await approved).status()).toBe(200);
  await expect(page.getByText(/^Approved · Approval/)).toBeVisible();
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.getByRole("button", { name: /Sign out/i }).click();
  await login(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Demand Management", exact: true }).click();
  await page.getByRole("link", { name: "All Demand", exact: true }).click();
  const searchingAgain = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/demands" && new URL(r.url()).searchParams.get("q") === name);
  await page.getByLabel("Global demand search").fill(name);
  const matchesAgain = await searchingAgain;
  expect(matchesAgain.status()).toBe(200);
  expect((await matchesAgain.json()).items.map(d => d.id)).toEqual([entity.id]);
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("Next status").selectOption("In Progress");
  const ownerControl = page.getByRole("combobox", { name: "Assigned Owner", exact: true });
  const teamControl = page.getByRole("combobox", { name: "Assigned Team/Squad", exact: true });
  const ownerId = await ownerControl.locator('option[value]:not([value=""])').first().getAttribute("value");
  const teamId = await teamControl.locator('option[value]:not([value=""])').first().getAttribute("value");
  expect(ownerId).toBeTruthy();
  expect(teamId).toBeTruthy();
  await ownerControl.selectOption(ownerId);
  await teamControl.selectOption(teamId);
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
  expect(saved.ownerId).toBe(ownerId);
  expect(saved.teamId).toBe(teamId);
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
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Demand Management", exact: true }).click();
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
  const summaryParams = new URL(page.url()).searchParams;
  summaryParams.set("view", "all");
  const summaryResponse = await page.request.get(`/api/v1/demand/summary?${summaryParams}`);
  expect(summaryResponse.status()).toBe(200);
  const summary = await summaryResponse.json();
  expect(["Available", "Unavailable"]).toContain(summary.capacity.status);
  await expect(page.getByText(`Capacity Utilization, Available / Over Capacity FTE, Demand Shortage and rolling 12-month forecast: ${summary.capacity.status}.`, { exact: true })).toBeVisible();
});
test("reader views persisted demand without mutation controls", async ({
  page,
}) => {
  await page.goto("/login");
  await login(page, "admin@eqip.example");
  await page.getByRole("link", { name: "Demand Management", exact: true }).click();
  await page.getByRole("link", { name: "New Intake", exact: true }).click();
  const name = `Reader owned demand ${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const intake = page.locator("form").filter({ has: page.getByRole("heading", { name: "Submit new intake", exact: true }) });
  await intake.getByLabel("Initiative Name", { exact: true }).fill(name);
  await intake.getByRole("combobox", { name: "Request Type", exact: true }).selectOption("Test Automation Request");
  await intake.getByRole("combobox", { name: "Segment", exact: true }).selectOption({ label: "Insurance" });
  await intake.getByRole("combobox", { name: "Portfolio", exact: true }).selectOption({ label: "Insurance" });
  await intake.getByLabel("Expected Value / Business Outcome").fill("Read-only scope verification");
  await intake.getByLabel("Target Go Live Date").fill(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  await intake.getByLabel("Estimated FTE").fill("0.25");
  const creating = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/demands" && r.request().method() === "POST");
  await intake.getByRole("button", { name: "Save demand", exact: true }).click();
  const createdResponse = await creating;
  expect(createdResponse.status()).toBe(201);
  const owned = await createdResponse.json();
  expect(owned.initiativeName).toBe(name);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, "reader@eqip.example");
  await page.getByRole("link", { name: "Demand Management", exact: true }).click();
  await page.getByRole("link", { name: "All Demand", exact: true }).click();
  const searching = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/demands" && new URL(r.url()).searchParams.get("q") === name);
  await page.getByLabel("Global demand search").fill(name);
  const response = await searching;
  expect(response.status()).toBe(200);
  expect((await response.json()).items.map(d => d.id)).toEqual([owned.id]);
  await page.getByRole("button", { name, exact: true }).click();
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
