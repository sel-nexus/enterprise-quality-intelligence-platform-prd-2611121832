/** Verify clicked release actions, URL views and recoverable failures. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ReleasesPage from "./ReleasesPage";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original()),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "11111111-1111-4111-8111-111111111111", name: "Owner" },
    permissions: ["View", "Create", "Edit", "Configure", "Execute"].map(
      (permission) => ({ resource: "releases", permission }),
    ),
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
const gate = {
  id: "gate",
  name: "Required Evidence Attached",
  rule: "evidence",
  component: "Quality",
  weight: 1,
  passThreshold: 100,
  warningThreshold: 80,
  mandatory: true,
  applicable: true,
  waiverEligible: false,
  provenance: "Inferred",
  version: 1,
};
const row = {
  id: "release",
  name: "Evidence release",
  code: "REL",
  applicationId: "11111111-1111-4111-8111-111111111111",
  segmentId: "11111111-1111-4111-8111-111111111111",
  ownerId: "11111111-1111-4111-8111-111111111111",
  qeOwnerId: "11111111-1111-4111-8111-111111111111",
  application: { name: "App" },
  owner: { name: "Owner" },
  qeOwner: { name: "QE" },
  releaseDate: "2030-01-01T00:00:00Z",
  releaseType: "Standard",
  requiredApprovals: 1,
  version: 2,
  recommendation: "Blocked",
  gates: [gate],
  suites: [],
  evaluations: [
    {
      id: "evaluation",
      sourceVersion: 1,
      recommendation: "Blocked",
      createdAt: "2026-01-01",
      results: [{ gateId: "gate", status: "Fail" }],
      snapshot: {
        components: {
          evidence: {
            value: null,
            source: "Missing required evidence",
            numerator: null,
            denominator: null,
          },
        },
        risks: [{ gate: "Required Evidence Attached", reason: "Unavailable" }],
        formula: "weighted-mean-v1",
        drilldowns: {
          approvals: { availability: "Unavailable", required: 1, history: [] },
          tests: [],
        },
      },
    },
  ],
};
beforeEach(() => {
  vi.clearAllMocks();
  client.read.mockImplementation(async (path) =>
    path === "/releases"
      ? { items: [row], total: 1, page: 1, pageSize: 20 }
      : row,
  );
  client.write.mockResolvedValue(row);
});
/** Mount URL-addressable workspace. */
function mount(path = "/releases") {
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ReleasesPage />
    </MemoryRouter>,
  );
}
it("evaluates with expected version and renders backend components", async () => {
  mount("/releases?id=release");
  await screen.findByRole("heading", { name: row.name });
  await userEvent.click(
    screen.getByRole("button", { name: "Evaluate release" }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/releases/release/evaluate",
      { version: 2 },
      "POST",
    ),
  );
  expect(
    await screen.findByText(/Missing required evidence/),
  ).toBeInTheDocument();
});
it("retains edits on server conflict", async () => {
  mount("/releases?id=release");
  await screen.findByText(/Recommendation: Blocked/);
  await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
  await userEvent.clear(screen.getByLabelText("Release name"));
  await userEvent.type(screen.getByLabelText("Release name"), "Retained edit");
  for (const label of ["Application UUID", "Segment UUID"]) {
    await userEvent.clear(screen.getByLabelText(label));
    await userEvent.type(
      screen.getByLabelText(label),
      "11111111-1111-4111-8111-111111111111",
    );
  }
  client.write.mockRejectedValue(
    Object.assign(new Error("Version changed"), { status: 409 }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save release" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Reload before retrying",
  );
  expect(screen.getByLabelText("Release name")).toHaveValue("Retained edit");
});
it("configures thresholds independently with gate version", async () => {
  mount("/releases?id=release&tab=gates");
  await screen.findByRole("heading", { name: "Quality gates" });
  await userEvent.clear(screen.getByLabelText(`${gate.name} weight`));
  await userEvent.type(screen.getByLabelText(`${gate.name} weight`), "2");
  await userEvent.click(
    screen.getByRole("button", { name: `Save ${gate.name}` }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/gates/gate",
      expect.objectContaining({ version: 1, weight: 2 }),
      "PATCH",
    ),
  );
});
it("shows immutable history and captured drilldowns", async () => {
  mount("/releases?id=release&tab=history");
  await screen.findByRole("heading", { name: "Immutable evaluation history" });
  await userEvent.click(
    screen.getByRole("link", { name: "Inspect captured evidence" }),
  );
  await screen.findByRole("heading", { name: "Captured evidence drilldowns" });
  await userEvent.click(screen.getByText("approvals", { selector: "summary" }));
  expect(
    screen.getByText(/No records captured for approvals \/ history/),
  ).toBeInTheDocument();
});
it("recovers inventory errors to empty state", async () => {
  client.read.mockRejectedValueOnce(new Error("Backend unavailable"));
  mount();
  await screen.findByRole("alert");
  client.read.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  await userEvent.click(screen.getByRole("button", { name: "Reload" }));
  await screen.findByText("No releases match these filters.");
});
it("rejects invalid creation and supports URL-backed filters", async () => {
  mount();
  await screen.findByText("Evidence release");
  await userEvent.click(screen.getByRole("button", { name: "Create release" }));
  await userEvent.click(screen.getByRole("button", { name: "Save release" }));
  expect(screen.getByLabelText("Release name")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(client.write).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.type(screen.getByLabelText("Search releases"), "Evidence");
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.read).toHaveBeenCalledWith(
      "/releases",
      expect.objectContaining({ q: "Evidence" }),
      expect.anything(),
    ),
  );
});

it("creates a complete release through the form and opens persisted detail", async () => {
  mount();
  await screen.findByText(row.name);
  await userEvent.click(screen.getByRole("button", { name: "Create release" }));
  for (const [label, text] of [
    ["Release code", "NEW"],
    ["Release name", "New release"],
    ["Application UUID", row.applicationId],
    ["Segment UUID", row.segmentId],
    ["Release date (ISO UTC)", row.releaseDate],
    ["Suite UUIDs (comma-separated)", row.applicationId],
  ])
    await userEvent.type(screen.getByLabelText(label), text);
  await userEvent.click(screen.getByRole("button", { name: "Save release" }));
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/releases",
      expect.objectContaining({
        code: "NEW",
        name: "New release",
        suiteIds: [row.applicationId],
        requiredApprovals: 1,
      }),
      "POST",
    ),
  );
  await screen.findByRole("button", { name: "Evaluate release" });
});
it("awaits current release refresh after gate edit before reevaluation", async () => {
  let current = row;
  client.read.mockImplementation(async () => current);
  client.write.mockImplementation(async (path) => {
    if (path.startsWith("/gates/"))
      current = {
        ...row,
        version: 3,
        gates: [{ ...gate, version: 2, weight: 2 }],
        overallReadinessScore: null,
      };
    else
      current = {
        ...current,
        version: 4,
        evaluations: [{ ...row.evaluations[0], sourceVersion: 3 }],
      };
    return current;
  });
  mount("/releases?id=release&tab=gates");
  await screen.findByRole("heading", { name: "Quality gates" });
  await userEvent.clear(screen.getByLabelText(`${gate.name} weight`));
  await userEvent.type(screen.getByLabelText(`${gate.name} weight`), "2");
  await userEvent.click(
    screen.getByRole("button", { name: `Save ${gate.name}` }),
  );
  await screen.findByText(/Current summary invalidated/);
  expect(screen.getByText(/Current result unavailable/)).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Evaluate release" }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenLastCalledWith(
      "/releases/release/evaluate",
      { version: 3 },
      "POST",
    ),
  );
  await screen.findByText(/Current cached evaluation/);
});
it("uses edited suite-link release version for next evaluation", async () => {
  client.write.mockResolvedValue({ ...row, version: 3 });
  mount("/releases?id=release");
  await screen.findByRole("button", { name: "Edit release" });
  await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
  await userEvent.type(
    screen.getByLabelText("Suite UUIDs (comma-separated)"),
    row.applicationId,
  );
  client.read.mockResolvedValue({
    ...row,
    version: 3,
    suites: [{ suiteId: row.applicationId }],
  });
  await userEvent.click(screen.getByRole("button", { name: "Save release" }));
  await screen.findByText(/Current summary invalidated/);
  await userEvent.click(
    screen.getByRole("button", { name: "Evaluate release" }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenLastCalledWith(
      "/releases/release/evaluate",
      { version: 3 },
      "POST",
    ),
  );
});
it("creates a missing gate, validates thresholds and retains duplicate conflict input", async () => {
  mount();
  await screen.findByText(row.name);
  await userEvent.click(screen.getByRole("button", { name: "Create gate" }));
  await userEvent.click(screen.getByRole("button", { name: "Save gate" }));
  expect(screen.getByLabelText("Gate release UUID")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await userEvent.type(
    screen.getByLabelText("Gate release UUID"),
    row.applicationId,
  );
  const warning = screen.getByLabelText(
    "Test Planning Complete warningThreshold",
  );
  await userEvent.clear(warning);
  await userEvent.type(warning, "101");
  await userEvent.click(screen.getByRole("button", { name: "Save gate" }));
  expect(client.write).not.toHaveBeenCalled();
  await userEvent.clear(warning);
  await userEvent.type(warning, "80");
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Duplicate gate"), { status: 409 }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save gate" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Gate release UUID")).toHaveValue(
    row.applicationId,
  );
  client.write.mockResolvedValue(gate);
  await userEvent.click(screen.getByRole("button", { name: "Save gate" }));
  await waitFor(() =>
    expect(client.write).toHaveBeenLastCalledWith(
      "/gates",
      expect.objectContaining({
        releaseId: row.applicationId,
        name: "Test Planning Complete",
        rule: "planning",
        warningThreshold: 80,
      }),
      "POST",
    ),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "New quality gate" }),
    ).not.toBeInTheDocument(),
  );
});
it("keeps inventory sort and configured gate filters in URL-backed queries", async () => {
  client.read.mockResolvedValue({
    items: [gate],
    total: 2,
    page: 1,
    pageSize: 1,
  });
  mount(
    "/releases?tab=gate-inventory&mandatory=false&sort=weight&direction=desc",
  );
  await screen.findByRole("heading", { name: "Configured gate inventory" });
  expect(screen.getByLabelText("mandatory filter")).toHaveValue("false");
  await userEvent.selectOptions(
    screen.getByLabelText("component filter"),
    "Quality",
  );
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.read).toHaveBeenLastCalledWith(
      "/gates",
      expect.objectContaining({
        mandatory: "false",
        component: "Quality",
        sort: "weight",
        direction: "desc",
        page: "1",
      }),
      expect.anything(),
    ),
  );
});
it("renders nested historical story requirement result evidence suite resource and gate history fields", async () => {
  const captured = structuredClone(row);
  captured.version = 8;
  captured.evaluations[0].snapshot.summary = { overallReadinessScore: 70 };
  captured.evaluations[0].snapshot.drilldowns = {
    tests: [
      {
        id: "t",
        name: "Captured test",
        story: { acceptanceCriteria: "Story acceptance" },
        feature: { description: "Requirement detail" },
      },
    ],
    suites: [
      { name: "Captured suite", testDataRequirements: ["Exact requirement"] },
    ],
    results: [
      {
        status: "PASSED",
        evidence: [
          {
            title: "Captured report",
            checksum: "Checksum detail",
            validated: true,
          },
        ],
      },
    ],
    environmentFindings: [{ id: "env", issues: ["Dependency unhealthy"] }],
    data: [{ name: "Captured dataset", issues: ["Owner unavailable"] }],
    approvals: { availability: "Unavailable", history: [] },
  };
  captured.evaluations[0].results[0].definition = {
    weight: 1,
    provenance: "Historical policy",
  };
  client.read.mockResolvedValue(captured);
  mount("/releases?id=release&tab=drilldowns&history=evaluation");
  await screen.findByRole("heading", {
    name: "Historical recommendation: Blocked",
  });
  for (const name of [
    "tests",
    "tests / Captured test",
    "tests / Captured test / story",
    "tests / Captured test / feature",
    "suites",
    "suites / Captured suite",
    "suites / Captured suite / testDataRequirements",
    "results",
    "results / 1",
    "results / 1 / evidence",
    "results / 1 / evidence / Captured report",
    "environmentFindings",
    "environmentFindings / env",
    "environmentFindings / env / issues",
    "Captured gate definitions and results",
    "Captured gate definitions and results / 1",
    "Captured gate definitions and results / 1 / definition",
  ])
    await userEvent.click(screen.getByText(name, { selector: "summary" }));
  for (const text of [
    "Story acceptance",
    "Requirement detail",
    "Exact requirement",
    "Checksum detail",
    "Dependency unhealthy",
    "Historical policy",
  ])
    expect(screen.getByText(text), text).toBeVisible();
  expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
});
it("validates gate edits before writes and retains failed configuration", async () => {
  mount("/releases?id=release&tab=gates");
  await screen.findByRole("heading", { name: "Quality gates" });
  const input = screen.getByLabelText(`${gate.name} warningThreshold`);
  await userEvent.clear(input);
  await userEvent.type(input, "101");
  await userEvent.click(
    screen.getByRole("button", { name: `Save ${gate.name}` }),
  );
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(client.write).not.toHaveBeenCalled();
  await userEvent.clear(input);
  await userEvent.type(input, "75");
  client.write.mockRejectedValue(
    Object.assign(new Error("Version changed"), { status: 409 }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: `Save ${gate.name}` }),
  );
  await screen.findByRole("alert");
  expect(input).toHaveValue(75);
});

it("blocks reevaluation during current-version refresh and recovers a failed reread", async () => {
  mount("/releases?id=release&tab=gates");
  await screen.findByRole("heading", { name: "Quality gates" });
  let rejectRefresh;
  client.read.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectRefresh = reject;
      }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: `Save ${gate.name}` }),
  );
  await screen.findByText("Loading release evidence…");
  expect(
    screen.queryByRole("button", { name: "Evaluate release" }),
  ).not.toBeInTheDocument();
  rejectRefresh(new Error("Refresh unavailable"));
  await screen.findByRole("alert");
  expect(
    screen.queryByRole("button", { name: "Evaluate release" }),
  ).not.toBeInTheDocument();
  client.read.mockResolvedValue({ ...row, version: 3 });
  await userEvent.click(screen.getByRole("button", { name: "Reload" }));
  await screen.findByText(/Current summary invalidated/);
  await userEvent.click(
    screen.getByRole("button", { name: "Evaluate release" }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenLastCalledWith(
      "/releases/release/evaluate",
      { version: 3 },
      "POST",
    ),
  );
});
it("retains historical evaluations when an evaluation conflicts", async () => {
  mount("/releases?id=release");
  await screen.findByRole("button", { name: "Evaluate release" });
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Release changed"), { status: 409 }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Evaluate release" }),
  );
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("link", { name: "history" }));
  await screen.findByRole("heading", { name: "Immutable evaluation history" });
  expect(
    screen.getByRole("link", { name: "Inspect captured evidence" }),
  ).toHaveAttribute(
    "href",
    "/releases?id=release&tab=drilldowns&history=evaluation",
  );
});

it("links governance approval requests with the exact selected release scope", async () => {
  mount("/releases?id=release");
  await screen.findByRole("heading", { name: row.name });
  expect(
    screen.getByRole("link", { name: "Governance approvals and waivers" }),
  ).toHaveAttribute(
    "href",
    `/governance?kind=approvals&releaseId=release&applicationId=${row.applicationId}&segmentId=${row.segmentId}`,
  );
});
