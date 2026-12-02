/** Exercise real sync, self-created shortage inputs and isolated scenario evaluation. Written, not run here. */
import { test, expect } from "./fixtures";
test("sync refresh replaces provider capacity and scenario conserves actuals", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password")
    .fill(process.env.EQIP_E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/i }).click();
  await page.waitForURL("**/overview");
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  const headers = {
    "X-CSRF-Token": me.csrfToken,
    Origin: new URL(page.url()).origin,
  };
  const isCatalog = (r) => new URL(r.url()).pathname === "/api/v1/integrations" && r.request().method() === "GET";
  const initialCatalog = page.waitForResponse(isCatalog);
  await page.getByRole("link", { name: "Integrations and notifications", exact: true }).click();
  const initial = await initialCatalog;
  expect(initial.status()).toBe(200);
  await initial.finished();
  const catalog = page.getByRole("table", { name: "Simulated integration catalog", exact: true });
  await expect(catalog).toBeVisible();
  // Settle the initial read before changing URL-backed filters. Workday is beyond page one.
  const isWorkdayCatalog = (r) => isCatalog(r) && new URL(r.url()).searchParams.get("q") === "Workday";
  const searched = page.waitForResponse(isWorkdayCatalog);
  await page.getByLabel("Search integrations", { exact: true }).fill("Workday");
  expect((await searched).status()).toBe(200);
  await expect(page).toHaveURL(/[?&]q=Workday(?:&|$)/);
  // Refresh through the real UI so a late initial read cannot leave the unfiltered table.
  const reloaded = page.waitForResponse(isWorkdayCatalog);
  await page.getByRole("button", { name: "Reload integrations", exact: true }).click();
  const filtered = await reloaded;
  expect(filtered.status()).toBe(200);
  const workdayRows = (await filtered.json()).items.filter(x => x.name === "Workday");
  expect(workdayRows, "The real catalog must contain exactly one Workday connection").toHaveLength(1);
  await catalog.getByRole("button", { name: "Workday", exact: true }).click();
  const workday = page.getByRole("region", { name: "Workday configuration and history", exact: true });
  await expect(workday).toBeVisible();
  const configuration = workday.getByRole("group", { name: "Simulated connection configuration", exact: true });
  const integrationId = new URL(page.url()).searchParams.get("id");
  const integrationResponse = await page.request.get(`/api/v1/integrations/${integrationId}`);
  expect(integrationResponse.status()).toBe(200);
  const integration = await integrationResponse.json();
  const choicesResponse = await page.request.get("/api/v1/demands?pageSize=100");
  expect(choicesResponse.status()).toBe(200);
  const { choices } = await choicesResponse.json();
  expect(integration.id).toBe(workdayRows[0].id);
  const teams = choices.portfolios.filter(p => p.segmentId === integration.segmentId).flatMap(p => p.teams).filter(t => t.active);
  const employees = teams.filter(t => t.name === "Employee");
  expect(employees.length ? employees : teams, "Workday Employee partition must map to exactly one active squad; no team-management API exists").toHaveLength(1);
  const sourceTeam = (employees.length ? employees : teams)[0];
  const sourceMatches = (x) => x.source === "Workday" && x.segmentId === integration.segmentId && x.applicationId === integration.applicationId && x.squadId === sourceTeam.id;
  await configuration.getByRole("combobox", { name: "Connection status", exact: true }).selectOption("Ready");
  await configuration.getByRole("combobox", { name: "Simulation scenario", exact: true }).selectOption("success");
  const configuring = page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/integrations/${integrationId}` && r.request().method() === "PATCH");
  await configuration.getByRole("button", { name: "Save configuration", exact: true }).click();
  expect((await configuring).status()).toBe(200);
  for (let i = 0; i < 2; i++) {
    await expect(workday.getByRole("button", { name: "Sync simulated connection", exact: true })).toBeEnabled();
    const priorResponse = await page.request.get("/api/v1/capacity/snapshots?pageSize=100");
    expect(priorResponse.status()).toBe(200);
    const prior = await priorResponse.json();
    const priorVersion = Math.max(0, ...prior.items.filter(sourceMatches).map(x => x.providerVersion));
    const sync = page.waitForResponse(
      (r) => r.url().endsWith("/sync") && r.request().method() === "POST",
    );
    await workday
      .getByRole("button", { name: "Sync simulated connection", exact: true })
      .click();
    const queued = await sync;
    expect(queued.status()).toBe(202);
    await expect
      .poll(async () => {
        const response = await page.request.get(
          "/api/v1/capacity/snapshots?pageSize=100",
        );
        expect(response.ok()).toBe(true);
        const inventory = await response.json();
        return inventory.items
          .filter(sourceMatches)
          .some((x) => x.providerVersion > priorVersion);
      })
      .toBe(true);
  }
  const inventory = await (
    await page.request.get("/api/v1/capacity/snapshots?pageSize=100")
  ).json();
  const from = inventory.items.find(sourceMatches);
  expect(from).toBeTruthy();
  const matching = inventory.items.filter(
    (x) =>
      x.source === "Workday" &&
      x.providerCohort === from.providerCohort &&
      x.skill === from.skill &&
      x.periodStart === from.periodStart &&
      x.periodEnd === from.periodEnd,
  );
  expect(matching).toHaveLength(1);
  let to = inventory.items.find(
    (x) =>
      x.source === "Manual" &&
      x.portfolioId === from.portfolioId &&
      x.squadId === from.squadId &&
      x.skill === from.skill &&
      x.applicationId === from.applicationId &&
      x.periodStart === from.periodStart &&
      x.periodEnd === from.periodEnd,
  );
  if (!to) {
    const created = await page.request.post("/api/v1/capacity/snapshots", {
      headers,
      data: {
        segmentId: from.segmentId,
        applicationId: from.applicationId,
        portfolioId: from.portfolioId,
        squadId: from.squadId,
        skill: from.skill,
        availableFte: "0.00",
        committedFte: "0.00",
        periodStart: from.periodStart,
        periodEnd: from.periodEnd,
        provenance: "Self-contained browser scenario destination",
      },
    });
    expect(created.status()).toBe(201);
    to = await created.json();
  }
  const target = new Date(
    (+new Date(from.periodStart) + +new Date(from.periodEnd)) / 2,
  ).toISOString();
  const demand = await page.request.post("/api/v1/demands", {
    headers,
    data: {
      initiativeName: "Browser shortage " + Date.now(),
      requestType: "Test Automation Request",
      segmentId: from.segmentId,
      applicationId: from.applicationId,
      portfolioId: from.portfolioId,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: from.periodStart,
      targetGoLiveDate: target,
      estimatedFte: "20.00",
      expectedValue: "Verify capacity shortage",
      skillRequirements: [from.skill],
    },
  });
  expect(demand.status()).toBe(201);
  const initiative = await demand.json();
  const scope = `segmentId=${from.segmentId}&from=${from.periodStart}&to=${from.periodEnd}`;
  const before = await (
    await page.request.get("/api/v1/capacity/summary?" + scope)
  ).json();
  expect(
    before.atRisk.some(
      (x) =>
        x.id === initiative.id && x.reasonCodes.includes("CAPACITY_SHORTAGE"),
    ),
  ).toBe(true);
  await page.getByRole("link", { name: "Capacity and forecasts", exact: true }).click();
  const capacity = page.getByRole("main");
  await capacity.getByRole("combobox", { name: "Filter segmentId", exact: true }).selectOption(from.segmentId);
  await page.getByLabel("Filter from", { exact: true }).fill(from.periodStart.slice(0, 10));
  await page.getByLabel("Filter to", { exact: true }).fill(from.periodEnd.slice(0, 10));
  const scenarioForm = capacity.locator("form").filter({ has: page.getByRole("textbox", { name: "Scenario name", exact: true }) });
  await scenarioForm.getByRole("textbox", { name: "Scenario name", exact: true }).fill("Browser capacity " + Date.now());
  await scenarioForm.getByRole("combobox", { name: "From snapshot", exact: true }).selectOption(from.id);
  await scenarioForm.getByRole("combobox", { name: "To snapshot", exact: true }).selectOption(to.id);
  await scenarioForm.getByRole("textbox", { name: "Transfer FTE", exact: true }).fill("0.25");
  await scenarioForm.getByRole("textbox", { name: "Decision rationale", exact: true }).fill("What-if balancing only");
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/capacity/scenarios") &&
      r.request().method() === "POST",
  );
  await scenarioForm.getByRole("button", { name: "Save scenario", exact: true }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const scenario = await response.json();
  const evaluated = page.waitForResponse((r) => r.url().endsWith("/evaluate"));
  await page.getByRole("button", { name: "Evaluate scenario" }).click();
  const result = await (await evaluated).json();
  expect(result.evaluation.actualsUnchanged).toBe(true);
  expect(result.evaluation.before.availableFte).toBe(
    result.evaluation.after.availableFte,
  );
  expect(result.evaluation.before.committedFte).toBe(
    result.evaluation.after.committedFte,
  );
  expect(
    result.evaluation.after.skills.some((x) => Number(x.shortageFte) > 0),
  ).toBe(true);
  await expect(
    page.getByText("Simulation evaluated. Actuals unchanged."),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: scenario.name }),
  ).toBeVisible();
  const actuals = await (
    await page.request.get(
      `/api/v1/capacity/snapshots?segmentId=${from.segmentId}&pageSize=100`,
    )
  ).json();
  expect(actuals.items.find((x) => x.id === from.id).availableFte).toBe(
    from.availableFte,
  );
  expect(actuals.items.find((x) => x.id === to.id).availableFte).toBe(
    to.availableFte,
  );
});
