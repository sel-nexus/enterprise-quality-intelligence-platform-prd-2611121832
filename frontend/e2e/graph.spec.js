/** Click persisted graph traceability and impact; lead executes this spec later. */
import { test, expect, expectHttpDiagnostic } from "./bounded-diagnostics";
test("traces a real application to tests and release impact", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  const inventoryResponse = await page.request.get("/api/v1/graph?kind=Application&depth=0&limit=100");
  expect(inventoryResponse.status(), await inventoryResponse.text()).toBe(200);
  const inventory = await inventoryResponse.json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  // Inventory order is not a traceability guarantee. Inspect at most 20 real
  // applications in stable ID order, using the same scope and bounds as the UI.
  const candidates = [...inventory.nodes].sort((a, b) => a.id.localeCompare(b.id)).slice(0, 20);
  const sessionResponse = await page.request.get("/api/v1/auth/me");
  expect(sessionResponse.status()).toBe(200);
  const session = await sessionResponse.json();
  const headers = { Origin: new URL(page.url()).origin, "X-CSRF-Token": session.csrfToken };
  const inspected = [];
  let application;
  for (const candidate of candidates) {
    const fixtureResponse = await page.request.post("/api/v1/graph/query", {
      headers,
      data: {
        mode: "impact",
        nodeId: candidate.id,
        applicationId: candidate.applicationId,
        kind: "Application",
        depth: 3,
        limit: 50,
      },
    });
    expect(fixtureResponse.status(), await fixtureResponse.text()).toBe(200);
    const fixture = await fixtureResponse.json();
    const ids = new Set(fixture.nodes.map((n) => n.id));
    const linkedTest = fixture.nodes.some((n) =>
      n.kind === "TestCase" && n.applicationId === candidate.applicationId &&
      fixture.edges.some((e) =>
        ["Causation", "Traceability", "Dependency"].includes(e.kind) &&
        (e.sourceId === n.id || e.targetId === n.id) &&
        ids.has(e.sourceId) && ids.has(e.targetId),
      ),
    );
    inspected.push(candidate.applicationId);
    if (linkedTest && fixture.nodes.some((n) => n.kind === "Release") &&
        fixture.edges.some((e) => e.kind === "Impact")) {
      application = candidate;
      break;
    }
  }
  expect(application,
    `No traceable application with TestCase, Release, Impact and root-cause evidence among ${inspected.length} inspected applications: ${inspected.join(", ")}`,
  ).toBeDefined();
  await page.getByRole("link", { name: "Enterprise Knowledge Graph" }).click();
  await page
    .getByLabel("Application ID filter")
    .fill(application.applicationId);
  await page.getByLabel("Node type").selectOption("Application");
  await page
    .getByRole("region", { name: "Interactive graph" })
    .locator(`button[data-node-id="${application.id}"]`)
    .click();
  await expect(page.getByRole("region", { name: "Node detail" })).toHaveAttribute(
    "data-node-id", application.id,
  );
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
  // Impact also returns unlinked agent-created tests. Root-cause traversal needs
  // a persisted Causation, Traceability or Dependency relation, not just Impact/Coverage.
  const rootCauseKinds = ["Causation", "Traceability", "Dependency"];
  const impactIds = new Set(impact.nodes.map((n) => n.id));
  const testNode = impact.nodes.find((n) =>
    n.kind === "TestCase" &&
    impact.edges.some((e) =>
      rootCauseKinds.includes(e.kind) &&
      (e.sourceId === n.id || e.targetId === n.id) &&
      impactIds.has(e.sourceId) && impactIds.has(e.targetId),
    ),
  );
  expect(testNode, "Impact must return a TestCase with a real root-cause relation").toBeDefined();
  const rootCauseRelation = impact.edges.find((e) =>
    rootCauseKinds.includes(e.kind) &&
    (e.sourceId === testNode.id || e.targetId === testNode.id) &&
    impactIds.has(e.sourceId) && impactIds.has(e.targetId),
  );
  await page
    .getByRole("region", { name: "Interactive graph" })
    .locator(`button[data-node-id="${testNode.id}"]`)
    .click();
  await expect(page.getByRole("region", { name: "Node detail" })).toHaveAttribute(
    "data-node-id", testNode.id,
  );
  await expect(page.getByRole("region", { name: "Node detail" })).toContainText(
    testNode.label,
  );
  await page.getByRole("button", { name: "Find coverage gaps" }).click();
  await expect(
    page.getByRole("heading", { name: "Coverage gaps" }),
  ).toBeVisible();
  const rootCauseResponse = page.waitForResponse(r =>
    r.url().endsWith("/graph/query") &&
    r.request().postDataJSON()?.mode === "root-cause" &&
    r.request().postDataJSON()?.nodeId === testNode.id,
  );
  await page.getByRole("button", { name: "Correlate root cause", exact: true }).click();
  const rootResponse = await rootCauseResponse;
  expect(rootResponse.status()).toBe(200);
  const rootCause = await rootResponse.json();
  expect(rootCause.mode).toBe("root-cause");
  expect(rootCause.nodes.some(n => n.id === testNode.id)).toBe(true);
  expect(rootCause.edges.length).toBeGreaterThan(0);
  expect(rootCause.edges).toContainEqual(expect.objectContaining({
    id: rootCauseRelation.id,
    sourceId: rootCauseRelation.sourceId,
    targetId: rootCauseRelation.targetId,
    kind: rootCauseRelation.kind,
  }));
  expect(rootCause.edges.every(e => ["Causation", "Traceability", "Dependency"].includes(e.kind))).toBe(true);
  expect(rootCause.nodes.every(n => n.applicationId === application.applicationId)).toBe(true);
  const ids = new Set(rootCause.nodes.map(n => n.id));
  expect(rootCause.edges.every(e => ids.has(e.sourceId) && ids.has(e.targetId))).toBe(true);
  await expect(page.getByText(rootCause.interpretation, { exact: true })).toBeVisible();
  expect(rootCause.interpretation).toContain("correlation is not proven causality");
  const relationList = page.getByRole("region", { name: "Accessible relationship list" });
  await expect(relationList.locator("li")).toHaveCount(rootCause.edges.length);
  const evidence = rootCause.edges[0];
  await expect(relationList).toContainText(evidence.reason);
  const related = rootCause.nodes.find(n => n.id === evidence.sourceId);
  await page.getByRole("region", { name: "Interactive graph" }).locator(`button[data-node-id="${related.id}"]`).click();
  await expect(page.getByRole("region", { name: "Node detail" })).toHaveAttribute("data-node-id", related.id);
  await expect(page.getByRole("region", { name: "Node detail" })).toContainText(related.sourceId);
  await expect(page).toHaveURL(/mode=root-cause/);
  await page.reload();
  await expect(page.getByText(rootCause.interpretation, { exact: true })).toBeVisible();
});
test("creates typed contexts, rejects duplicate keys, reloads and retires reviewed ownership", async ({
  page,
  expectedHttpErrors,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  const inventoryResponse = await page.request.get("/api/v1/graph?kind=Application&depth=0");
  expect(inventoryResponse.status(), await inventoryResponse.text()).toBe(200);
  const inventory = await inventoryResponse.json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  const root = inventory.nodes[0];
  await page.getByRole("link", { name: "Enterprise Knowledge Graph", exact: true }).click();
  await page.getByLabel("Application ID filter").fill(root.applicationId);
  for (const kind of ["Team", "Vendor", "Pipeline"]) {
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
    expectHttpDiagnostic(expectedHttpErrors, "/api/v1/graph/nodes", "POST", 409,
      "DUPLICATE", "This contextual key already exists in the application");
    const duplicate = page.waitForResponse(
      (r) =>
        r.url().endsWith("/graph/nodes") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Create context" }).click();
    const duplicateResponse = await duplicate;
    expect(duplicateResponse.status()).toBe(409);
    expect((await duplicateResponse.json()).error.code).toBe("DUPLICATE");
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
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL("**/overview");
  const inventoryResponse = await page.request.get("/api/v1/graph?kind=Application&depth=0");
  expect(inventoryResponse.status(), await inventoryResponse.text()).toBe(200);
  const inventory = await inventoryResponse.json();
  expect(inventory.nodes.length).toBeGreaterThan(0);
  const node = inventory.nodes[0];
  await page.getByRole("link", { name: "Enterprise Knowledge Graph", exact: true }).click();
  await page.getByLabel("Application ID filter").fill(node.applicationId);
  await page.getByLabel("Node type").selectOption("Application");
  await page.getByLabel("Traversal depth").fill("0");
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
