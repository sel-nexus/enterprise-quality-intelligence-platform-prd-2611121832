/** Verify sprint filters, toggles, CRUD and recoverable failures through visible behavior. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import SprintPage from "./SprintPage";
import * as client from "./client";
vi.mock("./client");
vi.mock("../applications/client", () => ({
  listApplications: vi
    .fn()
    .mockResolvedValue({ items: [{ id: "app", name: "Claims" }] }),
}));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Alex", role: "Engineer" },
    permissions: ["View", "Create", "Edit"].map((permission) => ({
      resource: "repository",
      permission,
    })),
    scopes: [],
  };
  return {
    useSession: () => ({
      session,
      loading: false,
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  };
});
const row = {
  id: "story",
  version: 1,
  code: "ST-1",
  name: "Claims story",
  description: "Synthetic",
  applicationId: "app",
  ownerId: "owner",
  portfolio: "CTO",
  project: "Demo",
  squad: "Squad",
  sprint: "Sprint 6",
  pi: 6,
  status: "New",
  synthetic: true,
  acceptanceCriteria: "Contract",
  requirementId: null,
  jiraKey: null,
  storyPoints: 3,
  automationBacklog: false,
};
const quality = {
  totalStories: 1,
  categories: { automatedOnly: 0, noTests: 1, manual: 0, other: 0 },
  uniqueLinkedTests: 0,
  dispositions: Object.fromEntries(
    ["Automated", "Manual", "NotRequired", "NotFeasible"].map((k) => [
      k,
      { count: 0, percentage: null },
    ]),
  ),
  inSprintAutomationRate: null,
  jiraDelta: null,
  trends: [],
  defects: {
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    totals: { total: 0, open: 0, closed: 0, missingAcher: 0 },
  },
  context: "Linked to selected stories",
  synthetic: true,
  measuredAt: "2026-01-01",
};
beforeEach(() => {
  vi.clearAllMocks();
  client.quality.mockResolvedValue(quality);
  client.list.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  client.detail.mockResolvedValue(row);
  client.save.mockResolvedValue(row);
});
/** Render shareable sprint state under the established router. */
function open(path = "/sprint") {
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <SprintPage />
    </MemoryRouter>,
  );
}
it("shows measured categories, unavailable rates and URL-backed filter/toggle requests", async () => {
  const user = userEvent.setup();
  open();
  expect(await screen.findByText("Total Stories: 1")).toBeVisible();
  expect(
    screen.getByText("In-Sprint Automation Rate: Unavailable"),
  ).toBeVisible();
  await user.type(screen.getByLabelText("Filter Squad"), "Alpha");
  await waitFor(() =>
    expect(client.quality.mock.lastCall[0].squad).toBe("Alpha"),
  );
  await user.click(screen.getByLabelText("Jira Tickets"));
  await waitFor(() =>
    expect(client.quality.mock.lastCall[0].view).toBe("Jira"),
  );
  await user.click(screen.getByLabelText("Jira Trends"));
  expect(await screen.findByText("No PI inputs available.")).toBeVisible();
});
it("edits full real story links with expected version and preserves values on conflict", async () => {
  const user = userEvent.setup();
  open();
  await user.click(
    await screen.findByRole("button", { name: "Edit Claims story" }),
  );
  await user.type(screen.getByLabelText("Requirement ID"), "requirement");
  client.save.mockRejectedValueOnce(
    Object.assign(new Error("Changed"), { status: 409 }),
  );
  await user.click(screen.getByRole("button", { name: "Save story" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(screen.getByLabelText("Requirement ID")).toHaveValue("requirement");
  expect(client.save.mock.lastCall).toEqual([
    "stories",
    expect.objectContaining({ version: 1, requirementId: "requirement" }),
    "story",
  ]);
});
it("creates requirement and defect contracts and exposes empty/error retry", async () => {
  const user = userEvent.setup();
  client.quality.mockRejectedValueOnce(new Error("Offline"));
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  client.list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  await user.click(screen.getByRole("button", { name: "Reload latest" }));
  expect(
    await screen.findByText("No stories match these filters."),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "requirements", exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Create requirement" }));
  for (const [label, value] of [
    ["Application ID", "app"],
    ["Code", "REQ"],
    ["Name", "Requirement"],
    ["Portfolio (CTO)", "CTO"],
    ["Project", "Demo"],
    ["Squad", "Squad"],
    ["Sprint", "Sprint 1"],
    ["Acceptance criteria", "Contract"],
  ])
    await user.type(screen.getByLabelText(label, { exact: true }), value);
  await user.click(screen.getByRole("button", { name: "Save requirement" }));
  await screen.findByText("Sprint change saved.");
  expect(client.save.mock.lastCall[0]).toBe("requirements");
  await user.click(
    screen.getByRole("button", { name: "defects", exact: true }),
  );
  await user.click(screen.getByRole("button", { name: "Create defect" }));
  expect(screen.getByLabelText("Acher ID")).toHaveValue("");
  expect(screen.getByLabelText("Status")).toHaveValue("Open");
});

it("submits defect creation, closes it with version and retains entered fields on conflict", async () => {
  const user = userEvent.setup();
  const {
    acceptanceCriteria,
    jiraKey,
    storyPoints,
    automationBacklog,
    ...common
  } = row;
  const defect = {
    ...common,
    id: "defect",
    code: "DEF-1",
    name: "Claims defect",
    status: "Open",
    storyId: "story",
    testId: "test",
    acherId: null,
    severity: "High",
    resolution: "",
  };
  client.list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  open(
    "/sprint?tab=defects&applicationId=app&portfolio=CTO&project=Demo&squad=Squad&sprint=Sprint+6&pi=6",
  );
  await user.click(
    await screen.findByRole("button", { name: "Create defect" }),
  );
  await user.type(screen.getByLabelText("Code", { exact: true }), "DEF-1");
  await user.type(
    screen.getByLabelText("Name", { exact: true }),
    "Claims defect",
  );
  await user.type(screen.getByLabelText("Story ID"), "story");
  await user.type(screen.getByLabelText("Test ID"), "test");
  client.list.mockResolvedValue({
    items: [defect],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  await user.click(screen.getByRole("button", { name: "Save defect" }));
  await screen.findByText("Sprint change saved.");
  expect(client.save.mock.lastCall).toEqual([
    "defects",
    expect.objectContaining({
      code: "DEF-1",
      name: "Claims defect",
      applicationId: "app",
      status: "Open",
      storyId: "story",
      testId: "test",
      acherId: null,
      severity: "Medium",
      pi: 6,
    }),
    undefined,
  ]);
  await user.click(
    await screen.findByRole("button", { name: "Edit Claims defect" }),
  );
  await user.selectOptions(
    screen.getByLabelText("Status", { exact: true }),
    "Closed",
  );
  await user.type(screen.getByLabelText("Acher ID"), "ACH-1");
  await user.type(screen.getByLabelText("Resolution"), "Fixed");
  client.save.mockRejectedValueOnce(
    Object.assign(new Error("Changed"), { status: 409 }),
  );
  await user.click(screen.getByRole("button", { name: "Save defect" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(screen.getByLabelText("Status", { exact: true })).toHaveValue(
    "Closed",
  );
  expect(screen.getByLabelText("Acher ID")).toHaveValue("ACH-1");
  expect(client.save.mock.lastCall).toEqual([
    "defects",
    expect.objectContaining({
      version: 1,
      status: "Closed",
      acherId: "ACH-1",
      resolution: "Fixed",
    }),
    "defect",
  ]);
  await user.click(screen.getByRole("button", { name: "Reload latest" }));
  await user.click(
    await screen.findByRole("button", { name: "Edit Claims defect" }),
  );
  expect(screen.getByLabelText("Status", { exact: true })).toHaveValue("Open");
  await user.selectOptions(
    screen.getByLabelText("Status", { exact: true }),
    "Closed",
  );
  client.list.mockResolvedValue({
    items: [{ ...defect, status: "Closed", version: 2 }],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  await user.click(screen.getByRole("button", { name: "Save defect" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Save defect" }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText(/DEF-1.*Closed/)).toBeVisible();
});
it("exposes repository test-link controls and retains invalid defect input for correction", async () => {
  const user = userEvent.setup();
  open();
  const link = await screen.findByRole("link", {
    name: "Link tests for Claims story",
  });
  expect(link).toHaveAttribute("href", "/repository?applicationId=app");
  expect(
    screen.getByRole("link", { name: "Create or link tests in repository" }),
  ).toHaveAttribute("href", "/repository");
  await user.click(screen.getByRole("button", { name: "Edit Claims story" }));
  await user.type(screen.getByLabelText("Requirement ID"), "bad-reference");
  client.save.mockRejectedValueOnce(
    Object.assign(new Error("Invalid reference"), {
      status: 422,
      fields: { requirementId: ["Must exist"] },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Save story" }));
  expect(await screen.findByText("Must exist")).toBeVisible();
  expect(screen.getByLabelText("Requirement ID")).toHaveValue("bad-reference");
  expect(screen.getByLabelText("Requirement ID")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});
