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
  await page.goto("/integrations");
  await page.getByRole("button", { name: "Workday", exact: true }).click();
  for (let i = 0; i < 2; i++) {
    const sync = page.waitForResponse(
      (r) => r.url().endsWith("/sync") && r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Sync simulated connection" })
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
          .filter((x) => x.source === "Workday")
          .some((x) => x.providerVersion >= i + 1);
      })
      .toBe(true);
  }
  const inventory = await (
    await page.request.get("/api/v1/capacity/snapshots?pageSize=100")
  ).json();
  const from = inventory.items.find((x) => x.source === "Workday");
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
  await page.goto("/capacity?" + scope);
  await page.getByLabel("Scenario name").fill("Browser capacity " + Date.now());
  await page.getByLabel("From snapshot").selectOption(from.id);
  await page.getByLabel("To snapshot").selectOption(to.id);
  await page.getByLabel("Transfer FTE").fill("0.25");
  await page.getByLabel("Decision rationale").fill("What-if balancing only");
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/capacity/scenarios") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save scenario" }).click();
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
