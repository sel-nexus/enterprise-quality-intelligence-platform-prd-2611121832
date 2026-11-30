/** Exercise real clicked story/test linkage and defect triage; parent runs live servers. */
import { test, expect } from "./fixtures";
test("creates requirement and story, links a repository test, and closes a defect with Acher ID", async ({
  page,
}) => {
  const stamp = Date.now();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page
    .getByRole("link", { name: "In-sprint quality", exact: true })
    .click();
  const options = page.locator("#sprint-app option");
  await expect(options).not.toHaveCount(1);
  const appId = await options.nth(1).getAttribute("value");
  await page.locator("#sprint-app").selectOption(appId);
  for (const [label, value] of [
    ["Filter Portfolio (CTO)", "E2E CTO"],
    ["Filter Project", "Journey"],
    ["Filter Squad", `E2E Squad ${stamp}`],
    ["Filter Sprint", "E2E Sprint"],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "requirements", exact: true }).click();
  await page
    .getByRole("button", { name: "Create requirement", exact: true })
    .click();
  for (const [label, value] of [
    ["Code", `REQ-${stamp}`],
    ["Name", `Requirement ${stamp}`],
    ["Acceptance criteria", "Contract verified"],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  const reqResponse = page.waitForResponse(
    (r) => r.url().endsWith("/requirements") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save requirement" }).click();
  const req = await (await reqResponse).json();
  expect(req.id).toBeTruthy();
  await page.getByRole("button", { name: "stories", exact: true }).click();
  await page.getByRole("button", { name: "Create story", exact: true }).click();
  for (const [label, value] of [
    ["Code", `ST-${stamp}`],
    ["Name", `Story ${stamp}`],
    ["Acceptance criteria", "Contract verified"],
    ["Requirement ID", req.id],
    ["Jira key", `JIRA-${stamp}`],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  const storyResponse = page.waitForResponse(
    (r) => r.url().endsWith("/stories") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save story" }).click();
  const story = await (await storyResponse).json();
  expect(story.requirementId).toBe(req.id);
  await page
    .getByRole("link", { name: `Link tests for Story ${stamp}` })
    .click();
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  for (const [label, value] of [
    ["Code", `TEST-${stamp}`],
    ["Name", `Test ${stamp}`],
    ["Coverage area", "Contract"],
    ["Portfolio (CTO)", "E2E CTO"],
    ["Project", "Journey"],
    ["Linked requirement ID", req.id],
    ["Linked story ID", story.id],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.locator("#repo-application").selectOption(appId);
  await page.locator("#repo-status").selectOption("Active");
  await page.locator("#repo-automationStatus").selectOption("Automated");
  const testResponse = page.waitForResponse(
    (r) => r.url().endsWith("/tests") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save test" }).click();
  const linked = await (await testResponse).json();
  expect(linked.linkedStoryId).toBe(story.id);
  await page
    .getByRole("link", { name: "In-sprint quality", exact: true })
    .click();
  await page.locator("#sprint-app").selectOption(appId);
  await page
    .getByLabel("Filter Squad", { exact: true })
    .fill(`E2E Squad ${stamp}`);
  await expect(
    page.getByText("Stories with Only Automated Tests: 1", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "defects", exact: true }).click();
  await page
    .getByRole("button", { name: "Create defect", exact: true })
    .click();
  for (const [label, value] of [
    ["Code", `DEF-${stamp}`],
    ["Name", `Defect ${stamp}`],
    ["Portfolio (CTO)", "E2E CTO"],
    ["Project", "Journey"],
    ["Sprint", "E2E Sprint"],
    ["Story ID", story.id],
    ["Requirement ID", req.id],
    ["Test ID", linked.id],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  const defectResponse = page.waitForResponse(
    (r) => r.url().endsWith("/defects") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save defect" }).click();
  const defect = await (await defectResponse).json();
  expect(defect.acherId).toBeNull();
  expect(defect.storyId).toBe(story.id);
  await page.getByRole("button", { name: `Edit Defect ${stamp}` }).click();
  await page.getByLabel("Acher ID", { exact: true }).fill(`ACH-${stamp}`);
  await page.getByLabel("Status", { exact: true }).selectOption("Closed");
  const closeResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/defects/${defect.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save defect" }).click();
  expect(await (await closeResponse).json()).toMatchObject({
    status: "Closed",
    acherId: `ACH-${stamp}`,
    version: 2,
  });
  const qualityResponse = page.waitForResponse((r) =>
    r.url().includes("/sprints/quality"),
  );
  await page.getByLabel("Jira Trends", { exact: true }).click();
  const quality = await (await qualityResponse).json();
  expect(quality.categories.automatedOnly).toBe(1);
  expect(quality.defects.totals.missingAcher).toBe(0);
  await expect(page.getByRole("table").first()).toContainText(
    "Completed Stories",
  );
});
