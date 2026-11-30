/** Verify visible repository interactions and negative mutation states. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import RepositoryPage from "./RepositoryPage";
import ApplicationsPage from "../applications/ApplicationsPage";
import * as applications from "../applications/client";
import * as client from "./client";
import { listApplications } from "../applications/client";
vi.mock("./client");
vi.mock("../applications/client", () => ({
  listSegments: vi.fn(),
  getApplication: vi.fn(),
  patchApplication: vi.fn(),
  createApplication: vi.fn(),
  listApplications: vi
    .fn()
    .mockResolvedValue({ items: [{ id: "app", name: "Claims" }] }),
}));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Alex", role: "Engineer" },
    permissions: ["View", "Create", "Edit", "Approve"].map((permission) => ({
      resource: "repository",
      permission,
    })),
    scopes: [
      {
        segmentId: "segment",
        applicationId: null,
        permissions: [{ resource: "applications", permission: "Edit" }],
      },
    ],
  };
  return {
    useSession: () => ({
      session,
      loading: false,
      refresh: vi.fn(),
      logout: vi.fn(),
    }),
  };
});
const row = {
  type: "ManualTestCase",
  testingType: "Functional",
  ownerId: "owner",
  priority: "Medium",
  framework: "",
  coverageArea: "Claims",
  portfolio: "CTO",
  project: "Demo",
  tags: [],
  evidenceRequirements: [],
  id: "test",
  code: "TEST-1",
  name: "Claims test",
  version: 1,
  status: "Active",
  approvalStatus: "Pending",
  applicationId: "app",
  application: { name: "Claims" },
  automationStatus: "Manual",
};
beforeEach(() => {
  vi.clearAllMocks();
  listApplications.mockResolvedValue({
    items: [{ id: "app", name: "Claims" }],
  });
  client.list.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  client.detail.mockResolvedValue(row);
  client.save.mockResolvedValue(row);
  client.action.mockResolvedValue(row);
  client.versions.mockResolvedValue({
    items: [
      {
        id: "v1",
        version: 1,
        action: "Created",
        reason: "Initial",
        snapshot: row,
      },
    ],
  });
});
/** Render shareable repository routes under the established router contract. */
function open(path = "/repository") {
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <RepositoryPage />
    </MemoryRouter>,
  );
}
it("renders inventory, column density and URL-backed search", async () => {
  const user = userEvent.setup();
  open();
  expect(await screen.findByText("Claims test")).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Density"), "compact");
  expect(document.querySelector(".repository-table")).toHaveClass("compact");
  await user.type(screen.getByLabelText("Search"), "Claims");
  await waitFor(() => expect(client.list.mock.lastCall[1].q).toBe("Claims"));
  expect(
    screen.getByRole("button", { name: "Export (reporting deferred)" }),
  ).toBeDisabled();
});
it("reads history, submits approval reason and exposes conflicts without hiding the input", async () => {
  const user = userEvent.setup();
  open("/repository?id=test");
  await screen.findByRole("heading", { name: "Claims test" });
  await user.click(screen.getByRole("button", { name: "Version history" }));
  expect(
    await screen.findByText("Version 1 · Created · Initial"),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "approve", exact: true }),
  );
  await user.type(screen.getByLabelText("Reason"), "Reviewed");
  client.action.mockRejectedValueOnce(
    Object.assign(new Error("Test changed"), { status: 409 }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm approve" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(screen.getByLabelText("Reason")).toHaveValue("Reviewed");
});
it("validates JSON parsing and imports atomically through the client", async () => {
  const user = userEvent.setup();
  open();
  await screen.findByText("Claims test");
  await user.click(screen.getByRole("button", { name: "Import tests" }));
  await user.type(screen.getByLabelText("Test JSON"), "invalid");
  await user.click(screen.getByRole("button", { name: "Validate and import" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  await user.clear(screen.getByLabelText("Test JSON"));
  await user.paste('[{"code":"TEST-2"}]');
  client.importTests.mockResolvedValueOnce({ items: [] });
  await user.click(screen.getByRole("button", { name: "Validate and import" }));
  await waitFor(() =>
    expect(screen.getByText("Repository change saved.")).toBeVisible(),
  );
  expect(client.importTests.mock.calls[0][0]).toEqual([{ code: "TEST-2" }]);
});
it("renders empty/error retry and suite execution unavailable states", async () => {
  client.list.mockRejectedValueOnce(new Error("Offline"));
  open("/repository?tab=suites&id=suite");
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  client.list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  client.detail.mockResolvedValue({
    ...row,
    id: "suite",
    includedTests: [row],
    testIds: ["test"],
  });
  await userEvent.click(screen.getByRole("button", { name: "Reload latest" }));
  expect(
    await screen.findByText("No suites match these filters."),
  ).toBeVisible();
  expect(screen.getByText(/Pass rate, failure rate/)).toHaveTextContent(
    "unavailable",
  );
});

it("renders every server breakdown, text alternatives and comparison-only toggles", async () => {
  const types = [
    "Functional",
    "EndToEnd",
    "Negative",
    "Performance",
    "Regression",
    "Security",
    "Smoke",
    "Other",
    "NotTagged",
    "Accessibility",
    "API",
    "Component",
    "Sanity",
  ];
  const counts = Object.fromEntries(
    types.map((k) => [k, k === "Functional" ? 4 : 0]),
  );
  const app = {
    applicationId: "app",
    name: "Claims",
    total: 4,
    share: 100,
    manualPercentage: 100,
    testingTypes: counts,
  };
  client.list.mockResolvedValue({
    items: [row],
    total: 8,
    page: 1,
    pageSize: 1,
    metrics: {
      active: 4,
      testBedAutomation: 0,
      eligibleAutomation: 0,
      dispositions: {
        Manual: { count: 4, percentage: 100 },
        Automated: { count: 0, percentage: 0 },
        NotRequired: { count: 0, percentage: 0 },
        NotFeasible: { count: 0, percentage: 0 },
      },
      byApplication: [app],
      topManualApplications: [app],
      testingTypes: counts,
      context: "Filtered Active tests",
    },
  });
  const user = userEvent.setup();
  open();
  const region = await screen.findByRole("region", {
    name: "Repository breakdowns",
  });
  expect(region).toHaveTextContent("Not Required");
  expect(region).toHaveTextContent("Not Feasible");
  expect(region).toHaveTextContent("Claims: 4");
  expect(within(region).getByRole("table")).toHaveTextContent("NotTagged");
  const calls = client.list.mock.calls.length;
  await user.click(screen.getByLabelText("Smoke / Regression"));
  expect(region).toHaveTextContent("Smoke: 0");
  expect(client.list.mock.calls).toHaveLength(calls);
  await user.selectOptions(screen.getByLabelText("Disposition"), "Manual");
  await waitFor(() =>
    expect(client.list.mock.lastCall[1].automationStatus).toBe("Manual"),
  );
  await user.selectOptions(screen.getByLabelText("Testing type"), "Smoke");
  await waitFor(() =>
    expect(client.list.mock.lastCall[1].testingType).toBe("Smoke"),
  );
});
it("submits a complete create form and preserves comma-separated tags and evidence", async () => {
  const user = userEvent.setup();
  open();
  await screen.findByText("Claims test");
  await user.click(
    screen.getByRole("button", { name: "Create test", exact: true }),
  );
  for (const [label, value] of [
    ["Code", "NEW"],
    ["Name", "New test"],
    ["Coverage area", "Contract"],
    ["Portfolio (CTO)", "CTO"],
    ["Project", "Demo"],
    ["Tags", "one, two"],
    ["Evidence requirements", "Response, Screenshot"],
  ])
    await user.type(screen.getByLabelText(label, { exact: true }), value);
  await user.selectOptions(document.querySelector("#repo-application"), "app");
  await user.click(screen.getByRole("button", { name: "Save test" }));
  await screen.findByText("Repository change saved.");
  expect(client.save.mock.lastCall).toEqual([
    "tests",
    expect.objectContaining({
      code: "NEW",
      ownerId: "owner",
      applicationId: "app",
      tags: ["one", "two"],
      evidenceRequirements: ["Response", "Screenshot"],
      linkedStoryId: null,
    }),
    undefined,
  ]);
});
it("submits real edit contract with expected version and displays validation errors without losing values", async () => {
  const user = userEvent.setup();
  open("/repository?id=test");
  await screen.findByRole("heading", { name: "Claims test" });
  await user.click(screen.getByRole("button", { name: "Edit test" }));
  await user.clear(screen.getByLabelText("Name", { exact: true }));
  await user.type(screen.getByLabelText("Name", { exact: true }), "Edited");
  client.save.mockRejectedValueOnce(
    Object.assign(new Error("Invalid owner"), {
      status: 422,
      fields: { ownerId: ["Owner unavailable"] },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Save test" }));
  expect(await screen.findByText("Owner unavailable")).toBeVisible();
  expect(screen.getByLabelText("Name", { exact: true })).toHaveValue("Edited");
  expect(client.save.mock.lastCall[1].version).toBe(1);
  await user.click(screen.getByRole("button", { name: "Save test" }));
  await screen.findByText("Repository change saved.");
});
it.each(["clone", "retire"])(
  "submits %s reason and version then closes confirmation",
  async (operation) => {
    const user = userEvent.setup();
    open("/repository?id=test");
    await screen.findByRole("heading", { name: "Claims test" });
    await user.click(
      screen.getByRole("button", { name: operation, exact: true }),
    );
    await user.type(screen.getByLabelText("Reason"), "Synthetic decision");
    if (operation === "clone") {
      await user.type(screen.getByLabelText("Clone code"), "COPY");
      await user.type(screen.getByLabelText("Clone name"), "Copied test");
    }
    await user.click(
      screen.getByRole("button", { name: `Confirm ${operation}` }),
    );
    await screen.findByText("Repository change saved.");
    expect(client.action.mock.lastCall).toEqual([
      "test",
      operation,
      {
        version: 1,
        reason: "Synthetic decision",
        ...(operation === "clone" ? { code: "COPY", name: "Copied test" } : {}),
      },
    ]);
    expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
  },
);
it("creates and edits complete suites with linked test IDs and requirements", async () => {
  const user = userEvent.setup();
  client.detail.mockResolvedValue({
    ...row,
    id: "suite",
    includedTests: [row],
    testIds: ["test"],
    type: "SmokeSuite",
    executionFrequency: "Daily",
    environmentRequirements: ["QA"],
    testDataRequirements: ["Fixtures"],
    linkedReleaseIds: [],
  });
  open("/repository?tab=suites&id=suite");
  await screen.findByRole("heading", { name: "Claims test" });
  expect(
    screen.getByRole("link", { name: "TEST-1 · Claims test" }),
  ).toHaveAttribute("href", "/repository?id=test");
  await user.click(screen.getByRole("button", { name: "Edit suite" }));
  await user.clear(screen.getByLabelText("Included test IDs"));
  await user.type(screen.getByLabelText("Included test IDs"), "test, second");
  await user.click(screen.getByRole("button", { name: "Save suite" }));
  await screen.findByText("Repository change saved.");
  expect(client.save.mock.lastCall).toEqual([
    "suites",
    expect.objectContaining({
      version: 1,
      testIds: ["test", "second"],
      environmentRequirements: ["QA"],
      testDataRequirements: ["Fixtures"],
    }),
    "suite",
  ]);
  await user.click(
    screen.getByRole("button", { name: "Create suite", exact: true }),
  );
  await user.type(screen.getByLabelText("Code", { exact: true }), "SUITE-2");
  await user.type(screen.getByLabelText("Name", { exact: true }), "Smoke");
  await user.selectOptions(document.querySelector("#repo-application"), "app");
  await user.type(screen.getByLabelText("Included test IDs"), "test");
  await user.click(screen.getByRole("button", { name: "Save suite" }));
  await waitFor(() => expect(client.save.mock.lastCall[2]).toBeUndefined());
  expect(client.save.mock.lastCall[1].testIds).toEqual(["test"]);
});

it("renders connected suite links and saves normalized real suite refs in the full application form", async () => {
  const app = {
    id: "app",
    name: "Claims",
    code: "APP",
    segmentId: "segment",
    version: 1,
    updatedAt: new Date().toISOString(),
    technologyStack: [],
    dependencies: [],
    environmentRefs: [],
    testSuiteRefs: ["suite"],
    testSuites: [{ id: "suite", code: "SMOKE", name: "Smoke suite" }],
    lifecycleStage: "UAT",
    lifecycleStatus: "Active",
    criticality: "Medium",
    tier: "Tier 2",
    securityScanStatus: "NotAssessed",
    performanceTestStatus: "NotAssessed",
    accessibilityTestStatus: "NotAssessed",
  };
  applications.listApplications.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    kpis: {},
    insights: {},
  });
  applications.listSegments.mockResolvedValue({
    items: [{ id: "segment", name: "Insurance" }],
  });
  applications.getApplication.mockResolvedValue(app);
  applications.patchApplication.mockResolvedValue(app);
  render(
    <MemoryRouter
      initialEntries={["/applications?detail=app"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ApplicationsPage />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("link", { name: "SMOKE · Smoke suite" }),
  ).toHaveAttribute("href", "/repository?tab=suites&id=suite");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit application" }));
  await user.clear(screen.getByLabelText("Test suite reference IDs"));
  await user.type(
    screen.getByLabelText("Test suite reference IDs"),
    "suite, second",
  );
  await user.click(screen.getByRole("button", { name: "Save application" }));
  await screen.findByText("Saved Claims.");
  expect(applications.patchApplication.mock.lastCall).toEqual([
    "app",
    expect.objectContaining({ version: 1, testSuiteRefs: ["suite", "second"] }),
  ]);
});
