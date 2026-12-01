/** Test capacity interactions at the HTTP-client boundary. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import CapacityPage from "./CapacityPage";
import * as api from "./client";
vi.mock("./client", () => ({
  snapshots: vi.fn(),
  summary: vi.fn(),
  forecast: vi.fn(),
  scenarios: vi.fn(),
  scenarioDetail: vi.fn(),
  createScenario: vi.fn(),
  evaluate: vi.fn(),
  createSnapshot: vi.fn(),
}));
const sessionState = vi.hoisted(() => ({
  session: { user: { id: "u" } },
  loading: false,
}));
vi.mock("../../context/SessionContext", () => ({
  useSession: () => sessionState,
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
const rows = [
  {
    id: "a",
    skill: "API",
    availableFte: "2.25",
    segmentId: "segment",
    applicationId: null,
  },
  {
    id: "b",
    skill: "API",
    availableFte: "3.00",
    segmentId: "segment",
    applicationId: null,
  },
];
beforeEach(() => {
  vi.resetAllMocks();
  api.snapshots.mockResolvedValue({
    items: rows,
    actions: { create: true, edit: true },
  });
  api.summary.mockResolvedValue({
    utilization: null,
    reason: "Measured rates",
    skills: [],
    portfolios: [],
    atRisk: [],
    recommendations: { narrative: "Simulation", items: [] },
  });
  api.forecast.mockResolvedValue({ points: [], provenance: "Simulated bands" });
  api.scenarios.mockResolvedValue({ items: [] });
  api.scenarioDetail.mockImplementation(async (id) => ({
    id,
    name:
      id === "conflict"
        ? "Conflicting"
        : id === "read"
          ? "Saved read-only"
          : "Balance",
    reason: "Improve",
    version: 1,
  }));
});
it("shows unavailable denominators and preserves filter interactions", async () => {
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Measured rates")).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Filter skill"), "API");
  expect(await screen.findByText("Measured rates")).toBeInTheDocument();
  expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
});
it("saves and evaluates a scenario and renders comparison without applying actuals", async () => {
  api.createScenario.mockResolvedValue({
    id: "s",
    name: "Balance",
    reason: "Improve",
    version: 1,
  });
  api.evaluate.mockResolvedValue({
    id: "s",
    name: "Balance",
    reason: "Improve",
    version: 2,
    evaluation: {
      comparison: [{ id: "a", beforeFte: "2.25", afterFte: "1.75" }],
    },
  });
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  await screen.findByText("Measured rates");
  await userEvent.type(screen.getByLabelText("Scenario name"), "Balance");
  await userEvent.selectOptions(screen.getByLabelText("From snapshot"), "a");
  await userEvent.selectOptions(screen.getByLabelText("To snapshot"), "b");
  await userEvent.type(screen.getByLabelText("Transfer FTE"), "0.50");
  await userEvent.type(screen.getByLabelText("Decision rationale"), "Improve");
  await userEvent.click(screen.getByRole("button", { name: "Save scenario" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "Evaluate scenario" }),
  );
  expect(
    await screen.findByText("Simulation evaluated. Actuals unchanged."),
  ).toBeInTheDocument();
  expect(screen.getByText(/2.25 → 1.75/)).toBeInTheDocument();
});
it("shows network error and retries", async () => {
  api.summary.mockRejectedValueOnce(new Error("Network unavailable"));
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Network unavailable",
  );
  await userEvent.click(screen.getByRole("button", { name: "Retry / reload" }));
  expect(await screen.findByText("Measured rates")).toBeInTheDocument();
});

it("hides all mutation controls for read-only permissions", async () => {
  api.snapshots.mockResolvedValue({
    items: rows,
    actions: { create: false, edit: false },
  });
  api.scenarios.mockResolvedValue({
    items: [
      { id: "read", name: "Saved read-only", version: 1, reason: "Read" },
    ],
  });
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  await screen.findByText("Measured rates");
  expect(
    screen.queryByRole("button", { name: "Save actual capacity" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save scenario" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Saved read-only" }),
  );
  expect(
    screen.queryByRole("button", { name: "Evaluate scenario" }),
  ).not.toBeInTheDocument();
});
it("retains scenario proposal on conflict and permits reload", async () => {
  const row = {
    id: "conflict",
    name: "Conflicting",
    version: 1,
    reason: "Keep proposal",
  };
  api.scenarios.mockResolvedValue({ items: [row] });
  api.evaluate.mockRejectedValue(
    Object.assign(new Error("stale"), { status: 409 }),
  );
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Conflicting" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Evaluate scenario" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Conflict: reload",
  );
  await userEvent.click(screen.getByRole("button", { name: "Retry / reload" }));
  expect(
    await screen.findByRole("heading", { name: "Conflicting" }),
  ).toBeInTheDocument();
});
it("renders loading and empty planning states", async () => {
  api.snapshots.mockResolvedValue({
    items: [],
    actions: { create: true, edit: true },
  });
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Loading capacity");
  expect(
    await screen.findByText("No snapshots available for scenario planning."),
  ).toBeInTheDocument();
});

it("creates actual capacity with scoped reference choices and editable assignment form", async () => {
  api.snapshots.mockResolvedValue({
    items: rows,
    actions: { create: true, edit: true },
    segments: [{ id: "segment", name: "Segment" }],
    choices: [
      {
        id: "portfolio",
        name: "Portfolio",
        segmentId: "segment",
        teams: [{ id: "team", name: "Team", portfolioId: "portfolio" }],
      },
    ],
    applications: [],
    demands: [],
  });
  api.createSnapshot.mockResolvedValue({ id: "actual" });
  render(
    <MemoryRouter>
      <CapacityPage />
    </MemoryRouter>,
  );
  await screen.findByText("Measured rates");
  await userEvent.selectOptions(
    screen.getByLabelText("Actual segmentId"),
    "segment",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Actual portfolioId"),
    "portfolio",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Actual squadId"),
    "team",
  );
  for (const [key, value] of [
    ["skill", "API"],
    ["availableFte", "2.25"],
    ["committedFte", "0"],
    ["provenance", "Measured local capacity"],
  ])
    await userEvent.type(screen.getByLabelText("Actual " + key), value);
  // Native datetime-local editing is dispatched directly to retain deterministic browser semantics in jsdom.
  const { fireEvent } = await import("@testing-library/react");
  fireEvent.change(screen.getByLabelText("Actual periodStart"), {
    target: { value: "2026-01-01T00:00" },
  });
  fireEvent.change(screen.getByLabelText("Actual periodEnd"), {
    target: { value: "2026-04-01T00:00" },
  });
  await userEvent.click(screen.getByRole("button", { name: "Add assignment" }));
  expect(screen.getByLabelText("Assignment demand 1")).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Remove assignment 1" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save actual capacity" }),
  );
  expect(await screen.findByText("Actual capacity saved.")).toBeInTheDocument();
  expect(api.createSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      availableFte: "2.25",
      applicationId: null,
      assignments: [],
      periodStart: "2026-01-01T00:00:00.000Z",
    }),
  );
});

it("loads bookmarked scenario outside the first list page", async () => {
  api.scenarioDetail.mockResolvedValue({
    id: "old",
    name: "Older bookmarked scenario",
    reason: "Frozen decision",
    version: 3,
  });
  render(
    <MemoryRouter initialEntries={["/capacity?scenarioId=old&skill=API"]}>
      <CapacityPage />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("heading", { name: "Older bookmarked scenario" }),
  ).toBeInTheDocument();
  expect(api.scenarioDetail).toHaveBeenCalledWith("old");
  expect(api.scenarios).toHaveBeenCalledWith({ skill: "API" });
});
it.each([404, 403])(
  "clears scenario fields and reports detail %s",
  async (status) => {
    api.scenarioDetail.mockRejectedValue(
      Object.assign(new Error("server"), { status }),
    );
    render(
      <MemoryRouter initialEntries={["/capacity?scenarioId=hidden"]}>
        <CapacityPage />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      status === 404 ? "Scenario not found." : "Scenario access changed.",
    );
    expect(
      screen.queryByRole("button", { name: "Evaluate scenario" }),
    ).not.toBeInTheDocument();
  },
);
