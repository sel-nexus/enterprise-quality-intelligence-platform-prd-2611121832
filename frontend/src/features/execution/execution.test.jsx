/** Verify queue/detail interactions and failure recovery through visible React behavior. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import ExecutionPage from "./ExecutionPage";
import * as client from "./client";
vi.mock("./client");
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Alex", role: "Engineer" },
    permissions: [],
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
const summary = {
  total: 0,
  counts: { Passed: 0, Failed: 0, Blocked: 0, Queued: 0, "In Progress": 0 },
  repository: { total: 0, manual: 0, automated: 0, types: {} },
  daily: [],
  queue: [],
  calendar: [],
  topRisks: [],
  log: [],
  deployments: { status: "Unavailable", reason: "No source" },
  environmentHealth: { status: "Unavailable", reason: "No source" },
  context: "Persisted simulation",
};
const detail = {
  id: "run",
  code: "EX-1",
  version: 3,
  buildNumber: "42",
  status: "Failed",
  actor: { name: "Alex" },
  job: { status: "Completed", attempts: 1 },
  favorite: false,
  results: [
    {
      id: "result",
      testId: "test",
      testKey: "TEST-1",
      testSummary: "Contract",
      status: "FAILED",
      analysis: "Not Started",
      version: 2,
      errorDescription: "Assertion mismatch",
      requiredArtifacts: ["Report"],
    },
  ],
  evidence: [],
  evidenceCompletion: { percentage: 0, required: 1, attached: 0 },
  buildHistory: [
    { id: "run", buildNumber: "42", passed: 0, failed: 1, other: 0 },
  ],
  resultHistory: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/suites"
        ? {
            items: [
              { id: "suite", name: "Claims smoke", applicationId: "app" },
            ],
          }
        : path === "/hth/summary"
          ? summary
          : path === "/executions"
            ? { items: [], total: 0, page: 1, pageSize: 20 }
            : detail,
    ),
  );
  client.write.mockResolvedValue({});
});
/** Expose navigable state as a test-visible URL, not component internals. */
function Location() {
  return <div aria-label="Current URL">{useLocation().search}</div>;
}
/** Mount a real router-backed execution view. */
function mount(path = "/executions") {
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ExecutionPage />
      <Location />
    </MemoryRouter>,
  );
}
it("shows empty/source-unavailable states and queues actual form payload", async () => {
  mount();
  await screen.findByText("No executions match these filters.");
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText("Test suite"), "suite");
  await user.selectOptions(screen.getByLabelText("Scenario"), "failed");
  await user.clear(screen.getByLabelText("Build number"));
  await user.type(screen.getByLabelText("Build number"), "42");
  await user.click(screen.getByRole("button", { name: "Queue execution" }));
  expect(client.write).toHaveBeenCalledWith(
    "/executions",
    expect.objectContaining({
      suiteId: "suite",
      applicationId: "app",
      scenario: "failed",
      buildNumber: "42",
    }),
    undefined,
  );
});
it("renders persisted builds/results, changes density/columns/search and favorites", async () => {
  mount("/executions?id=run");
  await screen.findByText("Build 42 · Failed");
  const user = userEvent.setup();
  expect(screen.getByText("Assertion mismatch")).toBeVisible();
  await user.click(screen.getByText("Columns", { selector: "summary" }));
  await user.click(screen.getByRole("checkbox", { name: "Error Description" }));
  expect(screen.queryByText("Assertion mismatch")).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Density: comfortable" }),
  );
  expect(
    screen.getByRole("button", { name: "Density: compact" }),
  ).toBeVisible();
  await user.type(screen.getByLabelText("Search results"), "absent");
  expect(
    screen.queryByRole("button", { name: "Select TEST-1" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Favorite execution" }));
  expect(client.write).toHaveBeenCalledWith(
    "/executions/run/favorite",
    { favorite: true },
    undefined,
  );
});
it("advances analysis and submits matching evidence with expected version", async () => {
  mount("/executions?id=run");
  await screen.findByText("Build 42 · Failed");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Select TEST-1" }));
  await user.type(
    screen.getByLabelText("Analysis notes"),
    "Investigating fixture",
  );
  await user.click(screen.getByRole("button", { name: "Advance analysis" }));
  expect(client.write).toHaveBeenCalledWith(
    "/executions/run/results/result",
    {
      version: 2,
      analysis: "In Progress",
      analysisNotes: "Investigating fixture",
    },
    "PATCH",
  );
  await user.selectOptions(screen.getByLabelText("Evidence result"), "result");
  await user.type(screen.getByLabelText("Requirement"), "Report");
  await user.type(
    screen.getByLabelText("Reference"),
    "https://simulation.example/report.pdf",
  );
  await user.type(screen.getByLabelText("Evidence title"), "Report artifact");
  await user.type(screen.getByLabelText("SHA-256 checksum"), "a".repeat(64));
  await user.type(screen.getByLabelText("Size bytes"), "100");
  await user.click(screen.getByRole("button", { name: "Attach evidence" }));
  expect(client.write).toHaveBeenCalledWith(
    "/evidence",
    expect.objectContaining({
      executionId: "run",
      resultId: "result",
      requirement: "Report",
      version: 3,
      sizeBytes: 100,
    }),
    undefined,
  );
});
it("preserves error/conflict state and reloads persisted data", async () => {
  mount("/executions?id=run");
  await screen.findByText("Build 42 · Failed");
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Execution changed"), { status: 409 }),
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Re-run execution" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Reload current execution",
  );
  await user.click(
    screen.getByRole("button", { name: "Reload current execution" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
});
it("shows loading and recoverable network failure", async () => {
  client.read.mockRejectedValue(new Error("Cannot reach EQIP"));
  mount();
  expect(screen.getByRole("status")).toHaveTextContent("Loading executions");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Cannot reach EQIP",
  );
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/suites"
        ? { items: [] }
        : path === "/hth/summary"
          ? summary
          : { items: [], total: 0, page: 1, pageSize: 20 },
    ),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Reload current execution" }),
  );
  await screen.findByText("No executions match these filters.");
});

it("restores all result filters and grid settings from URL without sending them to summary", async () => {
  mount(
    "/executions?id=run&resultStatus=FAILED&resultAnalysis=Not+Started&resultColumns=core&resultDensity=compact&resultSort=testSummary",
  );
  await screen.findByText("Build 42 · Failed");
  expect(screen.getByLabelText("Filter test status")).toHaveValue("FAILED");
  expect(screen.getByLabelText("Filter analysis")).toHaveValue("Not Started");
  expect(
    screen.getByRole("button", { name: "Density: compact" }),
  ).toBeVisible();
  expect(client.read).toHaveBeenCalledWith(
    "/hth/summary",
    {},
    expect.any(AbortSignal),
  );
  const user = userEvent.setup();
  await user.selectOptions(
    screen.getByLabelText("Filter analysis"),
    "Root-caused",
  );
  expect(
    screen.queryByRole("button", { name: "Select TEST-1" }),
  ).not.toBeInTheDocument();
  await user.selectOptions(
    screen.getByLabelText("Filter analysis"),
    "Not Started",
  );
  await screen.findByRole("button", { name: "Select TEST-1" });
});
it("submits complete execution fields then rereads durable queued detail", async () => {
  mount();
  await screen.findByText("No executions match these filters.");
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText("Test suite"), "suite");
  await user.selectOptions(screen.getByLabelText("Trigger type"), "Pipeline");
  await user.selectOptions(screen.getByLabelText("Browser"), "Firefox");
  for (const [key, val] of [
    ["pipelineReference", "https://simulation.example/pipeline"],
    ["commitId", "synthetic-commit"],
    ["testingType", "API"],
    ["businessUnit", "Insurance"],
    ["vp", "Synthetic VP"],
    ["squad", "Synthetic squad"],
    ["buildSummaryReport", "https://simulation.example/build.json"],
  ])
    await user.type(screen.getByLabelText(`Execution ${key}`), val);
  await user.type(
    screen.getByLabelText("Description (Jenkins results path)"),
    "SIMULATED build",
  );
  client.write.mockResolvedValueOnce({
    executionId: "run",
    jobId: "job",
    status: "Queued",
    simulated: true,
  });
  await user.click(screen.getByRole("button", { name: "Queue execution" }));
  await screen.findByText("Build 42 · Failed");
  expect(client.write).toHaveBeenCalledWith(
    "/executions",
    expect.objectContaining({
      triggerType: "Pipeline",
      browser: "Firefox",
      testingType: "API",
      commitId: "synthetic-commit",
      businessUnit: "Insurance",
      vp: "Synthetic VP",
      squad: "Synthetic squad",
      description: "SIMULATED build",
      pipelineReference: "https://simulation.example/pipeline",
      buildSummaryReport: "https://simulation.example/build.json",
    }),
    undefined,
  );
  expect(client.read).toHaveBeenCalledWith(
    "/executions/run",
    {},
    expect.any(AbortSignal),
  );
});
it("renders real seven-day KPI chart values and equivalent prior deltas", async () => {
  const h = {
    ...summary,
    trends: {
      total: { current: 3, prior: 1, delta: 2, series: [0, 1, 0, 0, 1, 0, 1] },
    },
    daily: [{ day: "2026-01-01", total: 1, failed: 1, flaky: 1 }],
    total: 3,
  };
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/hth/summary"
        ? h
        : path === "/suites"
          ? { items: [] }
          : { items: [], total: 0, page: 1, pageSize: 20 },
    ),
  );
  mount();
  expect(
    await screen.findByRole("img", { name: "total seven UTC days" }),
  ).toBeVisible();
  expect(
    screen.getByText("7-day delta: 2 · current 3 · prior 1"),
  ).toBeVisible();
  expect(
    screen.getByRole("img", { name: "Failed execution trend" }),
  ).toBeVisible();
});

it("rereads persisted analysis, evidence and favorite after successful actions", async () => {
  let saved = structuredClone(detail);
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/suites"
        ? { items: [] }
        : path === "/hth/summary"
          ? summary
          : structuredClone(saved),
    ),
  );
  client.write.mockImplementation(async (path, body) => {
    if (path.endsWith("/favorite")) saved.favorite = body.favorite;
    else if (path === "/evidence") {
      saved.evidence.push({ ...body, id: "evidence", simulated: true });
      saved.version++;
      saved.evidenceCompletion = { percentage: 100, required: 1, attached: 1 };
    } else if (path.includes("/results/")) {
      saved.results[0] = {
        ...saved.results[0],
        ...body,
        version: body.version + 1,
      };
    }
    return {};
  });
  mount("/executions?id=run");
  await screen.findByText("Build 42 · Failed");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Favorite execution" }));
  await screen.findByRole("button", { name: "Remove favorite" });
  await user.click(screen.getByRole("button", { name: "Select TEST-1" }));
  await user.type(
    screen.getByLabelText("Analysis notes"),
    "Investigating synthetic failure",
  );
  await user.type(screen.getByLabelText("Linked defect ID"), "defect");
  await user.click(screen.getByRole("button", { name: "Advance analysis" }));
  await waitFor(() =>
    expect(screen.getByRole("cell", { name: "In Progress" })).toBeVisible(),
  );
  await user.selectOptions(screen.getByLabelText("Evidence result"), "result");
  await user.selectOptions(screen.getByLabelText("Evidence kind"), "Report");
  await user.selectOptions(
    screen.getByLabelText("Media type"),
    "application/json",
  );
  await user.type(screen.getByLabelText("Requirement"), "Report");
  await user.type(
    screen.getByLabelText("Reference"),
    "https://simulation.example/saved.json",
  );
  await user.type(
    screen.getByLabelText("Evidence title"),
    "SIMULATED saved artifact",
  );
  await user.type(screen.getByLabelText("SHA-256 checksum"), "b".repeat(64));
  await user.type(screen.getByLabelText("Size bytes"), "123");
  await user.click(screen.getByRole("button", { name: "Attach evidence" }));
  await screen.findByRole("link", { name: "SIMULATED saved artifact" });
  expect(screen.getByText("Evidence completion: 100% (1/1)")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Reload current execution" }),
  );
  await screen.findByRole("link", { name: "SIMULATED saved artifact" });
  expect(screen.getByRole("button", { name: "Remove favorite" })).toBeVisible();
});

it("independently hides headers and cells, persists URL columns and restores them on remount", async () => {
  mount(
    "/executions?id=run&resultColumns=Test+Key,Error+Description,Actions&resultDensity=compact&resultStatus=FAILED",
  );
  await screen.findByText("Build 42 · Failed");
  expect(
    screen.queryByRole("columnheader", { name: "Test Summary" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("cell", { name: "Assertion mismatch" }),
  ).toBeVisible();
  const user = userEvent.setup();
  await user.click(screen.getByText("Columns", { selector: "summary" }));
  await user.click(screen.getByRole("checkbox", { name: "Test Summary" }));
  expect(
    screen.getByRole("columnheader", { name: "Test Summary" }),
  ).toBeVisible();
  expect(screen.getByRole("cell", { name: "Contract" })).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "Error Description" }));
  expect(
    screen.queryByRole("columnheader", { name: "Error Description" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("cell", { name: "Assertion mismatch" }),
  ).not.toBeInTheDocument();
  const url = new URLSearchParams(
    screen.getByLabelText("Current URL").textContent,
  );
  expect(url.get("resultColumns")).toBe("Test Key,Test Summary,Actions");
  expect(url.get("resultDensity")).toBe("compact");
  expect(url.get("resultStatus")).toBe("FAILED");
  cleanup();
  mount(`/executions?${url}`);
  await screen.findByText("Build 42 · Failed");
  expect(
    screen.queryByRole("columnheader", { name: "Error Description" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("columnheader", { name: "Test Summary" }),
  ).toBeVisible();
  await user.click(screen.getByRole("link", { name: "Back to HTH dashboard" }));
  await screen.findByText("No executions match these filters.");
  expect(
    new URLSearchParams(screen.getByLabelText("Current URL").textContent).get(
      "resultColumns",
    ),
  ).toBe("Test Key,Test Summary,Actions");
});
it("handles empty and unknown column selections without enabling unknown columns", async () => {
  mount("/executions?id=run&resultColumns=unknown");
  await screen.findByText("Build 42 · Failed");
  expect(
    screen.getByText(
      "No columns selected. Choose columns above to show results.",
    ),
  ).toBeVisible();
  const user = userEvent.setup();
  await user.click(screen.getByText("Columns", { selector: "summary" }));
  await user.click(screen.getByRole("checkbox", { name: "Test Key" }));
  expect(screen.getByRole("cell", { name: "TEST-1" })).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "Test Key" }));
  expect(
    new URLSearchParams(screen.getByLabelText("Current URL").textContent).get(
      "resultColumns",
    ),
  ).toBe("none");
});
it("persists dashboard log and health toggles while applying shareable API filters", async () => {
  const h = {
    ...summary,
    total: 2,
    counts: { Passed: 1, Failed: 1 },
    health: [
      { application: "Claims", segmentId: "insurance", status: "Passed" },
      { application: "Claims", segmentId: "insurance", status: "Failed" },
    ],
    log: [
      { id: "audit", action: "ExecutionCompleted", createdAt: "2026-01-01" },
    ],
    evidenceCompletion: { required: 2, attached: 1, percentage: 50 },
  };
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/hth/summary"
        ? h
        : path === "/suites"
          ? { items: [] }
          : { items: [], total: 0, page: 1, pageSize: 20 },
    ),
  );
  mount("/executions?viewLog=Executions&viewHealth=segment&q=Claims");
  await screen.findByText("No executions match these filters.");
  expect(screen.getByLabelText("Execution health grouping")).toHaveValue(
    "segment",
  );
  expect(screen.getByText("Execution health · insurance")).toBeVisible();
  expect(
    screen.getByText("50% · 1/2 required artifacts attached"),
  ).toBeVisible();
  expect(
    screen.getByRole("img", { name: "Execution status distribution" }),
  ).toBeVisible();
  const user = userEvent.setup();
  await user.selectOptions(
    screen.getByLabelText("EQE log category"),
    "Deployments",
  );
  expect(
    screen.getByText(
      "Deployments log unavailable: no persisted source in this slice.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByText(/Execution · ExecutionCompleted/),
  ).not.toBeInTheDocument();
  await user.selectOptions(
    screen.getByLabelText("Execution health grouping"),
    "application",
  );
  expect(screen.getByText("Execution health · Claims")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Apply filters" }));
  const url = new URLSearchParams(
    screen.getByLabelText("Current URL").textContent,
  );
  expect(url.get("viewLog")).toBe("Deployments");
  expect(url.get("viewHealth")).toBe("application");
  await waitFor(() =>
    expect(client.read).toHaveBeenCalledWith(
      "/hth/summary",
      { q: "Claims" },
      expect.any(AbortSignal),
    ),
  );
});
