/** Click persisted graph traceability and impact; lead executes this spec later. */
import { test, expect } from "./fixtures";
test("traces a real application to tests and release impact", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  await page.getByRole("link", { name: "Enterprise Knowledge Graph" }).click();
  const inventory = await (
    await page.request.get("/api/v1/graph?kind=Application&depth=0")
  ).json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  const application = inventory.nodes[0];
  await page
    .getByLabel("Application ID filter")
    .fill(application.applicationId);
  await page.getByLabel("Node type").selectOption("Application");
  await page
    .getByRole("button", { name: `Application ${application.label}` })
    .click();
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/graph/query") &&
      r.request().postDataJSON()?.mode === "impact",
  );
  await page.getByRole("button", { name: "Analyze impact" }).click();
  const impact = await (await response).json();
  expect(impact.nodes.some((n) => n.kind === "TestCase")).toBe(true);
  expect(impact.nodes.some((n) => n.kind === "Release")).toBe(true);
  expect(impact.edges.some((e) => e.kind === "Impact")).toBe(true);
  const testNode = impact.nodes.find((n) => n.kind === "TestCase");
  await page
    .getByRole("button", { name: `TestCase ${testNode.label}` })
    .click();
  await expect(page.getByRole("region", { name: "Node detail" })).toContainText(
    testNode.label,
  );
  await page.getByRole("button", { name: "Find coverage gaps" }).click();
  await expect(
    page.getByRole("heading", { name: "Coverage gaps" }),
  ).toBeVisible();
});
test("creates typed contexts, rejects duplicate keys, reloads and retires reviewed ownership", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  const inventory = await (
    await page.request.get("/api/v1/graph?kind=Application&depth=0")
  ).json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  const root = inventory.nodes[0];
  for (const kind of ["Team", "Vendor", "Pipeline"]) {
    await page.goto(`/graph?applicationId=${root.applicationId}`);
    const key = `${kind}-${Date.now()}-${Math.random()}`;
    const name = `Reviewed ${key}`;
    await page.getByLabel("Context type").selectOption(kind);
    await page.getByLabel("Context key").fill(key);
    await page.getByLabel("Context name").fill(name);
    await page
      .getByLabel("Context rationale")
      .fill("Synthetic reviewed contextual metadata");
    const creating = page.waitForResponse(
      (r) =>
        r.url().endsWith("/graph/nodes") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Create context" }).click();
    const response = await creating;
    expect(response.status()).toBe(201);
    const node = await response.json();
    expect(node.contextOnly).toBe(true);
    await expect(
      page.getByRole("region", { name: "Node detail" }),
    ).toContainText(name);
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Node detail" }),
    ).toContainText(name);
    await page.getByLabel("Context type").selectOption(kind);
    await page.getByLabel("Context key").fill(key);
    await page.getByLabel("Context name").fill(name);
    await page
      .getByLabel("Context rationale")
      .fill("Synthetic duplicate context check");
    const duplicate = page.waitForResponse(
      (r) =>
        r.url().endsWith("/graph/nodes") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Create context" }).click();
    expect((await duplicate).status()).toBe(409);
    await expect(page.getByRole("alert")).toContainText("already exists");
    await expect(page.getByLabel("Context key")).toHaveValue(key);
    const persisted = await (
      await page.request.get(
        `/api/v1/graph?applicationId=${root.applicationId}`,
      )
    ).json();
    expect(persisted.nodes.filter((n) => n.id === node.id)).toHaveLength(1);
    if (kind === "Pipeline") continue;
    // Choose a unique reviewed direction so the domain ownership edge does not conflict.
    await page.getByLabel("Target node").selectOption(root.id);
    await page
      .getByLabel("Relationship", { exact: true })
      .selectOption("Impact");
    const rationale = `Reviewed contextual impact ${key}`;
    await page.getByLabel("Review rationale").fill(rationale);
    const pending = page.waitForResponse(
      (r) =>
        r.url().endsWith("/graph/edges") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save relationship" }).click();
    const edgeResponse = await pending;
    expect(edgeResponse.status()).toBe(201);
    const edge = await edgeResponse.json();
    const row = page
      .getByRole("region", { name: "Accessible relationship list" })
      .locator("li")
      .filter({ hasText: rationale });
    await expect(row).toBeVisible();
    page.once("dialog", (dialog) => dialog.dismiss());
    await row.getByRole("button", { name: "Retire relationship" }).click();
    await expect(row).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    const retired = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/graph/edges/${edge.id}`) &&
        r.request().method() === "DELETE",
    );
    await row.getByRole("button", { name: "Retire relationship" }).click();
    expect((await retired).status()).toBe(204);
    await expect(row).toHaveCount(0);
    const after = await (
      await page.request.get(
        `/api/v1/graph?applicationId=${root.applicationId}`,
      )
    ).json();
    expect(after.edges.some((item) => item.id === edge.id)).toBe(false);
  }
});
test("filters and searches real scoped graph evidence with shareable URL state", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DEV_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  const inventory = await (
    await page.request.get("/api/v1/graph?kind=Application&depth=0")
  ).json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  const node = inventory.nodes[0];
  await page.goto(
    `/graph?applicationId=${node.applicationId}&kind=Application&depth=0`,
  );
  await page.getByLabel("Ask EQIP / search").fill(node.label);
  const pending = page.waitForResponse(
    (r) =>
      r.url().endsWith("/graph/query") &&
      r.request().postDataJSON()?.query === node.label,
  );
  await page.getByRole("button", { name: "Search graph" }).click();
  const result = await (await pending).json();
  expect(result.nodes.some((item) => item.id === node.id)).toBe(true);
  await expect(
    page.getByRole("button", { name: `Application ${node.label}` }),
  ).toBeVisible();
  await expect(page).toHaveURL(/query=/);
  await page.reload();
  await expect(page.getByLabel("Ask EQIP / search")).toHaveValue(node.label);
  await expect(
    page.getByRole("button", { name: `Application ${node.label}` }),
  ).toBeVisible();
});
