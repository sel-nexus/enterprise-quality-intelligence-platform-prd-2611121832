/** Deliver real clicked evaluation and backend error journeys; do not mock HTTP. */
import { test, expect } from "./fixtures";
test("evaluate release and inspect blocked missing evidence plus real stale error", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  const list = await (
    await page.request.get("/api/v1/releases?pageSize=100")
  ).json();
  const release = list.items.find((x) => x.code.endsWith("-RELEASE"));
  expect(release).toBeTruthy();
  await page.goto(`/releases?id=${release.id}&tab=gates`);
  const before = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  const gate = before.gates.find((x) => x.rule === "evidence");
  const weight = gate.weight === 2 ? 3 : 2;
  await page
    .getByLabel(`${gate.name} weight`, { exact: true })
    .fill(String(weight));
  const configuredResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/gates/${gate.id}`) && r.request().method() === "PATCH",
  );
  await page
    .getByRole("button", { name: `Save ${gate.name}`, exact: true })
    .click();
  expect((await configuredResponse).status()).toBe(200);
  await expect(page.getByText(/Current summary invalidated/)).toBeVisible();
  const configured = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  expect(configured.version).toBe(before.version + 1);
  expect(configured.overallReadinessScore).toBeNull();
  expect(configured.qualityGateStatus).toBe("Unavailable");
  expect(configured.evaluations).toEqual(before.evaluations);
  const retainedGate = configured.gates.find((x) => x.id === gate.id);
  expect(retainedGate.weight).toBe(weight);
  expect(retainedGate.configHistory[0].snapshot.weight).toBe(weight);
  await page.getByRole("link", { name: "readiness", exact: true }).click();
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Evaluate release" }).click();
  const evaluated = await response;
  expect(evaluated.status()).toBe(200);
  expect(evaluated.request().postDataJSON()).toEqual({
    version: configured.version,
  });
  const body = await evaluated.json();
  expect(body.evaluations[0].sourceVersion).toBe(configured.version);
  expect(
    body.evaluations[0].results.find((x) => x.gateId === gate.id).definition
      .weight,
  ).toBe(weight);
  const persisted = await (
    await page.request.get(`/api/v1/releases/${release.id}`)
  ).json();
  expect(persisted.evaluations[0]).toEqual(body.evaluations[0]);
  expect(body.recommendation).toBe("Blocked");
  expect(
    body.evaluations[0].results.some(
      (x) => x.availability === "Unavailable" && x.status === "Fail",
    ),
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Recommendation: Blocked" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Validated latest per-result required artifact matches/),
  ).toBeVisible();
  await page.getByRole("link", { name: "history", exact: true }).click();
  await page
    .getByRole("link", { name: "Inspect captured evidence" })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Historical recommendation: Blocked" }),
  ).toBeVisible();
  await page
    .locator("summary")
    .filter({ hasText: /^Captured gate definitions and results$/ })
    .click();
  await page.getByRole("link", { name: "readiness", exact: true }).click();
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  const concurrent = await page.request.post(
    `/api/v1/releases/${release.id}/evaluate`,
    {
      headers: {
        "X-CSRF-Token": me.csrfToken,
        Origin: new URL(page.url()).origin,
      },
      data: { version: body.version },
    },
  );
  expect(concurrent.status()).toBe(200);
  const stale = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/releases/${release.id}/evaluate`) &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Evaluate release" }).click();
  expect((await stale).status()).toBe(409);
  await expect(page.getByRole("alert")).toContainText("Reload before retrying");
});
