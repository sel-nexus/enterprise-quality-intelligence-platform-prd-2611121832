/** Verify visible metric workflows, URL filters and retry/conflict states. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import IntelligencePage from "./IntelligencePage";
import * as client from "./client";
vi.mock("./client", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    dashboard: vi.fn(),
    definitions: vi.fn(),
    selectors: vi.fn(),
    configure: vi.fn(),
    observe: vi.fn(),
  };
});
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
vi.mock("../../context/SessionContext", () => {
  const state = {
    session: {
      user: { name: "Test", role: "Platform Administrator" },
      permissions: [{ resource: "intelligence", permission: "Configure" }],
      scopes: [],
    },
    loading: false,
  };
  return { useSession: () => state };
});
const metric = {
  id: "metric",
  key: "cost_avoidance",
  name: "Cost Avoidance",
  category: "Adoption",
  value: null,
  unit: "USD",
  inputUnit: "USD",
  status: "Unavailable",
  freshness: "Unavailable",
  configVersion: 1,
  version: 1,
  source: null,
  formulaId: "sum",
  description: "Measured ledger, not invented benefits",
  sourcePrecedence: ["measured"],
  effectiveFrom: "2020-01-01T00:00:00Z",
  freshnessHours: 24,
  threshold: null,
  provenance: [],
  reason: "No inputs",
  trend: { previous: null, delta: null },
  drilldown: "/applications?applicationId=app",
};
const result = {
  view: "adoption",
  applications: [
    {
      id: "app",
      name: "Scoped claims",
      segmentId: "segment",
      segment: { name: "Claims" },
    },
  ],
  metrics: [metric],
  recommendations: [],
  startDate: "2026-01-01",
  endDate: "2026-01-03",
};
beforeEach(() => {
  vi.resetAllMocks();
  client.dashboard.mockResolvedValue(result);
  client.definitions.mockResolvedValue({ items: [metric] });
  client.selectors.mockResolvedValue({
    applications: [
      {
        id: "app",
        name: "Scoped claims",
        segmentId: "segment",
        segment: { name: "Claims" },
      },
    ],
    segments: [{ id: "segment", name: "Claims" }],
    releases: [],
    environments: [],
    errors: [],
  });
});
/** Render through the real URL state mechanism. */
function mount(url = "/intelligence?view=adoption") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <IntelligencePage />
    </MemoryRouter>,
  );
}
it("shows grouped unavailable values and definition context", async () => {
  mount();
  expect(await screen.findByText("Adoption evidence")).toBeInTheDocument();
  expect(screen.getAllByText("Unavailable")[0]).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Definition and inputs" }),
  );
  expect(
    await screen.findByText("Measured ledger, not invented benefits"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Drill into Cost Avoidance" }),
  ).toHaveAttribute("href", "/applications?applicationId=app");
});
it("applies shareable scope and date filters to backend requests", async () => {
  mount();
  await screen.findByText("Adoption evidence");
  await userEvent.click(screen.getByText("Advanced filters · Details"));
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Application" }),
    "app",
  );
  await userEvent.type(
    screen.getByLabelText("Start date (UTC)"),
    "2026-01-01T00:00",
  );
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.dashboard).toHaveBeenLastCalledWith(
      "adoption",
      { applicationId: "app", startDate: "2026-01-01T00:00:00.000Z" },
      expect.any(AbortSignal),
    ),
  );
});
it("handles loading, empty scope and retryable backend error", async () => {
  client.dashboard.mockRejectedValueOnce(new Error("Backend unavailable"));
  mount();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading scoped evidence",
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Backend unavailable",
  );
  client.dashboard.mockResolvedValueOnce({ ...result, applications: [] });
  await userEvent.click(
    screen.getByRole("button", { name: "Retry intelligence" }),
  );
  expect(
    await screen.findByText("No applications match this authorized scope."),
  ).toBeInTheDocument();
});
it("saves attributable measured observation through the client", async () => {
  client.observe.mockResolvedValue({ id: "persisted" });
  mount("/intelligence?view=adoption&metric=cost_avoidance");
  await screen.findByText("Record measured input");
  await userEvent.type(
    screen.getByLabelText("Observed at (local time)"),
    "2026-01-02T00:00",
  );
  await userEvent.type(screen.getByLabelText("Numerator (USD)"), "12.25");
  await userEvent.type(screen.getByLabelText("Source reference"), "ledger-1");
  await userEvent.type(
    screen.getByLabelText("Provenance and measurement method"),
    "Validated finance ledger",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Observation classification"),
    "false",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save observation" }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Saved to PostgreSQL",
  );
  expect(client.observe).toHaveBeenCalledWith(
    expect.objectContaining({
      numerator: "12.25",
      provenance: "Validated finance ledger",
      applicationId: "app",
      synthetic: false,
    }),
  );
});
it("retains configuration input after 409 and exposes reload", async () => {
  client.configure.mockRejectedValue(
    Object.assign(new Error("Stale version"), { status: 409 }),
  );
  mount("/intelligence?view=adoption&metric=cost_avoidance");
  await screen.findByText("Configure definition v1");
  await userEvent.type(
    screen.getByLabelText("Effective from (local time)"),
    "2026-01-03T00:00",
  );
  await userEvent.type(
    screen.getByLabelText("Reason"),
    "Validated policy update",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save definition" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(screen.getByLabelText("Reason")).toHaveValue(
    "Validated policy update",
  );
});

it("renders heterogeneous app variants and opens the exact variant", async () => {
  const variant = {
    ...metric,
    id: "variant",
    applicationId: "app",
    segmentId: "segment",
    scopeKey: "app",
    value: "7",
    provenance: [
      {
        source: "measured",
        configVersion: 1,
        numerator: "7",
        denominator: null,
        unit: "USD",
        inputUnit: "USD",
        synthetic: true,
        reference: "scope-ledger",
      },
    ],
  };
  client.dashboard.mockResolvedValue({
    ...result,
    metrics: [
      {
        ...metric,
        pooling: "NotPooled",
        reason: "Heterogeneous definitions",
        scopePartitions: [
          { applicationId: "app", segmentId: "segment", metric: variant },
        ],
      },
    ],
  });
  mount();
  await screen.findByText("Heterogeneous definitions");
  expect(within(screen.getByRole("article")).getByText("Not pooled")).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", {
      name: "Definition and inputs for this application",
    }),
  );
  expect(
    (await screen.findAllByText(/Definition variant/))[0],
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("Synthetic input — not realized benefit")[0],
  ).toBeInTheDocument();
});
it("retains current and previous effective bucket values and source provenance", async () => {
  const part = (startDate, value, version) => ({
    startDate,
    endDate: "2026-01-02T00:00:00Z",
    value,
    configVersion: version,
    source: "internal",
    freshness: "Cohort",
    provenance: [
      {
        source: "internal",
        configVersion: version,
        numerator: "2",
        denominator: "4",
        inputUnit: "count",
        unit: "percent",
        details: { obligations: [{ procedureId: "procedure", weight: "0.5" }] },
      },
    ],
  });
  client.dashboard.mockResolvedValue({
    ...result,
    metrics: [
      {
        ...metric,
        partitions: [part("2026-01-01", "3", 1), part("2026-01-02", "7", 2)],
        trend: {
          previous: null,
          delta: null,
          reason: "Historical mutable source unavailable",
          partitions: [
            part("2025-12-01", "0.1", 1),
            part("2025-12-02", "2", 2),
          ],
        },
      },
    ],
  });
  mount();
  expect(
    await screen.findByRole("table", {
      name: "Current effective partitions values (USD)",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("table", {
      name: "Previous effective partitions values (USD)",
    }),
  ).toHaveTextContent("0.1");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  await userEvent.click(screen.getByText("Bucket inputs: 2026-01-01"));
  await userEvent.click(
    screen.getAllByText("Source and obligation details")[0],
  );
  expect(screen.getAllByText("procedure")[0]).toBeInTheDocument();
  expect(screen.getAllByText(/Numerator: 2/)[0]).toHaveTextContent(
    "Denominator: 4",
  );
});
it("shows source denied and advisory threshold reasons without historical interpolation", async () => {
  client.dashboard.mockResolvedValue({
    ...result,
    metrics: [
      {
        ...metric,
        value: "0",
        thresholdRisk: "Review",
        reason: "Source View denied",
        trend: {
          previous: null,
          delta: null,
          reason: "Live state cannot establish historical trends",
        },
      },
    ],
  });
  mount();
  expect(await screen.findByText("Source View denied")).toBeInTheDocument();
  expect(screen.getByText(/Threshold advisory: Review/)).toBeInTheDocument();
  expect(
    screen.getByText("Live state cannot establish historical trends"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
it("rejects unordered date ranges locally", async () => {
  mount();
  await screen.findByText("Adoption evidence");
  await userEvent.click(screen.getByText("Advanced filters · Details"));
  await userEvent.type(
    screen.getByLabelText("Start date (UTC)"),
    "2026-01-03T00:00",
  );
  await userEvent.type(
    screen.getByLabelText("End date (exclusive) (UTC)"),
    "2026-01-01T00:00",
  );
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Start must precede exclusive end",
  );
});
it("writes scoped configuration without changing the global scope", async () => {
  client.configure.mockResolvedValue({ ...metric, id: "variant", version: 2 });
  mount("/intelligence?view=adoption&metric=cost_avoidance");
  await screen.findByText("Configure definition v1");
  await userEvent.selectOptions(
    screen.getByLabelText("Configuration scope"),
    "app:app",
  );
  await userEvent.type(
    screen.getByLabelText("Effective from (local time)"),
    "2026-01-03T00:00",
  );
  await userEvent.type(screen.getByLabelText("Reason"), "Scoped policy update");
  await userEvent.click(
    screen.getByRole("button", { name: "Save definition" }),
  );
  await waitFor(() =>
    expect(client.configure).toHaveBeenCalledWith(
      "metric",
      expect.objectContaining({
        applicationId: "app",
        segmentId: "segment",
        version: 1,
        weights: {},
      }),
    ),
  );
});
it("associates server observation field errors and retains synthetic draft", async () => {
  client.observe.mockRejectedValue(
    Object.assign(new Error("Check submitted fields"), {
      status: 422,
      fields: { numerator: ["Invalid decimal"] },
    }),
  );
  mount("/intelligence?view=adoption&metric=cost_avoidance");
  await screen.findByText("Record measured input");
  await userEvent.type(
    screen.getByLabelText("Observed at (local time)"),
    "2026-01-02T00:00",
  );
  await userEvent.type(screen.getByLabelText("Numerator (USD)"), "12");
  await userEvent.type(
    screen.getByLabelText("Source reference"),
    "ledger-test",
  );
  await userEvent.type(
    screen.getByLabelText("Provenance and measurement method"),
    "Synthetic test ledger",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Observation classification"),
    "true",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save observation" }),
  );
  expect(await screen.findByText("Invalid decimal")).toBeInTheDocument();
  expect(screen.getByLabelText("Numerator (USD)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.getByLabelText("Numerator (USD)")).toHaveValue("12");
  expect(client.observe).toHaveBeenCalledWith(
    expect.objectContaining({ synthetic: true }),
  );
});
it("shows all metric categories even in focused adoption view", async () => {
  client.dashboard.mockResolvedValue({
    ...result,
    metrics: [
      metric,
      {
        ...metric,
        id: "testing",
        key: "test_coverage",
        name: "Test Coverage",
        category: "Testing",
      },
      {
        ...metric,
        id: "production",
        key: "availability",
        name: "Availability",
        category: "Production",
      },
    ],
  });
  mount();
  expect(await screen.findByText("Adoption evidence")).toBeInTheDocument();
  expect(screen.getByText("Testing evidence")).toBeInTheDocument();
  expect(screen.getByText("Production evidence")).toBeInTheDocument();
});
it("does not offer scalar ROI observations", async () => {
  client.dashboard.mockResolvedValue({
    ...result,
    metrics: [{ ...metric, key: "automation_roi", name: "Automation ROI" }],
  });
  mount("/intelligence?view=automation&metric=automation_roi");
  expect(
    await screen.findByText(/Scalar observation unavailable/),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save observation" }),
  ).not.toBeInTheDocument();
});

it("allows only registered weighted components and rejects an invalid sum", async () => {
  const weighted = {
    ...metric,
    key: "quality_score",
    formulaId: "weighted",
    weights: { test_execution_pass_rate: "0.5", quality_gate_pass_rate: "0.5" },
  };
  client.definitions.mockResolvedValue({ items: [weighted] });
  client.dashboard.mockResolvedValue({ ...result, metrics: [weighted] });
  mount("/intelligence?view=quality&metric=quality_score");
  await screen.findByText("Allowlisted weights (blank excludes component)");
  expect(
    screen.getByLabelText("deployment_success_rate weight"),
  ).toBeInTheDocument();
  await userEvent.clear(
    screen.getByLabelText("test_execution_pass_rate weight"),
  );
  await userEvent.type(
    screen.getByLabelText("test_execution_pass_rate weight"),
    "0.9",
  );
  await userEvent.type(
    screen.getByLabelText("Effective from (local time)"),
    "2026-01-03T00:00",
  );
  await userEvent.type(
    screen.getByLabelText("Reason"),
    "Weighted policy reason",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save definition" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "weights must sum to 1",
  );
  expect(client.configure).not.toHaveBeenCalled();
});
it("shows current stored and older evaluated versions with selectable effective history", async () => {
  const configured = {
    ...metric,
    version: 3,
    configVersion: 1,
    histories: [
      { version: 1, effectiveFrom: "2020-01-01", reason: "Original" },
      { version: 3, effectiveFrom: "2026-02-01", reason: "Latest" },
    ],
  };
  client.dashboard.mockResolvedValue({ ...result, metrics: [configured] });
  client.definitions.mockResolvedValue({ items: [configured] });
  mount("/intelligence?view=adoption&metric=cost_avoidance");
  expect(
    await screen.findByText(/current stored v3; evaluated v1/),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Effective configuration version")).toHaveValue(
    "1",
  );
  expect(
    screen.getByRole("option", { name: "v3 — from 2026-02-01" }),
  ).toBeInTheDocument();
});
it("loads paginated real selector endpoints and reports source denial", async () => {
  const real = await vi.importActual("./client");
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) => {
      const parsed = new URL(url, "http://eqip.test");
      if (parsed.pathname.endsWith("environments"))
        return {
          ok: false,
          status: 403,
          json: async () => ({ error: { message: "Environment View denied" } }),
        };
      const first =
        parsed.pathname.endsWith("applications") &&
        parsed.searchParams.get("page") === "1";
      return {
        ok: true,
        json: async () => ({
          total: first ? 101 : 1,
          items: first
            ? Array.from({ length: 100 }, (_, index) => ({ id: String(index) }))
            : [{ id: "last" }],
        }),
      };
    });
  try {
    const result = await real.selectors(
      { segmentId: "segment" },
      new AbortController().signal,
    );
    expect(result.applications).toHaveLength(101);
    expect(result.environments).toEqual([]);
    expect(result.errors).toEqual(["environments: Environment View denied"]);
    expect(fetch.mock.calls.some(([url]) => url.includes("page=2"))).toBe(true);
  } finally {
    fetch.mockRestore();
  }
});

it("renders backend agentMetrics ratios and null denominators", async () => {
  client.dashboard.mockResolvedValue({
    ...result,
    agentMetrics: {
      executionsToday: 3,
      executionsWeekly: 8,
      tasksCompletedToday: 2,
      queueDepth: 1,
      criticFindings: 4,
      autonomousTestDiscoveries: 1,
      accuracy: { value: null, numerator: 0, denominator: 0 },
      trend: { delta: null, previous: null },
      recommendationAdoption: {
        value: 50,
        numerator: 2,
        denominator: 4,
        formula: "accepted/completed",
        provenance: "Stored decisions",
      },
    },
  });
  mount();
  expect(
    await screen.findByText(/Recommendation adoption: 50.0%/),
  ).toHaveTextContent("2/4");
  expect(screen.getByText(/Human acceptance: Unavailable/)).toHaveTextContent(
    "0/0",
  );
});

it("leads with scoped metrics and keeps advanced filters accessible through Details", async () => {
  mount("/intelligence?view=adoption&riskLevel=High");
  const scorecard = await screen.findByRole("region", {
    name: "Intelligence at a glance",
  });
  const toggle = screen.getByText("Advanced filters · Details");
  const details = toggle.closest("details");
  expect(details).not.toHaveAttribute("open");
  expect(
    scorecard.compareDocumentPosition(details) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Segment" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Intelligence views" });
  expect(nav).toHaveAttribute("tabindex", "0");
  expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  await userEvent.click(toggle);
  expect(details).toHaveAttribute("open");
  expect(screen.getByRole("combobox", { name: "Risk level" })).toHaveValue(
    "High",
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Risk level" }),
    "Low",
  );
  await userEvent.click(toggle);
  expect(details).not.toHaveAttribute("open");
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.dashboard).toHaveBeenLastCalledWith(
      "adoption",
      { riskLevel: "Low" },
      expect.any(AbortSignal),
    ),
  );
});
