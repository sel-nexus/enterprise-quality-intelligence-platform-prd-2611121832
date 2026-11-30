/** Verify persisted-workforce client workflows, errors and review form behavior. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AgentsPage from "./AgentsPage";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original()),
  list: vi.fn(),
  detail: vi.fn(),
  save: vi.fn(),
}));
const identity = vi.hoisted(() => ({
  session: {
    user: { id: "human", role: "Platform Administrator" },
    permissions: ["View", "Configure", "Execute", "Approve"].map(
      (permission) => ({ resource: "agents", permission }),
    ),
    scopes: [],
  },
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({ loading: false, session: identity.session }),
}));
const agent = {
  id: "agent",
  name: "Quality Intelligence Agent",
  type: "Quality Intelligence Agent",
  purpose: "Recorded analysis",
  applicationId: "app",
  version: 1,
  status: "Active",
  confidenceThreshold: 0.75,
  createdAt: "2026-01-01",
};
const catalog = {
  items: [agent],
  total: 1,
  page: 1,
  pageSize: 20,
  catalog: [[agent.name, agent.purpose]],
  capabilities: ["Ask EQIP"],
  metrics: {
    active: 1,
    configured: 1,
    executionsToday: 2,
    tasksCompletedToday: 1,
    queueDepth: 1,
    accuracy: { value: null },
    trend: { delta: null },
    context: "SIMULATED uncalibrated acceptance",
    executionsWeekly: 2,
    criticFindings: 1,
    promptPolicyCompliance: 1,
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  identity.session.permissions = [
    "View",
    "Configure",
    "Execute",
    "Approve",
  ].map((permission) => ({ resource: "agents", permission }));
  client.list.mockResolvedValue(catalog);
  client.detail.mockResolvedValue(agent);
  client.save.mockResolvedValue({ id: "saved" });
});
/** Mount one addressable agents view. */
function open(url = "/agents") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <AgentsPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}
it("queues a simulated initiative using actual client contract and renders queued run feedback", async () => {
  const user = open();
  await user.click(
    await screen.findByRole("button", { name: "New Agent Initiative" }),
  );
  await user.type(
    screen.getByLabelText("Analysis question"),
    "Review scoped records",
  );
  client.save.mockResolvedValue({ runId: "run-123" });
  await user.click(
    screen.getByRole("button", { name: "Queue simulated analysis" }),
  );
  await waitFor(() =>
    expect(client.save).toHaveBeenCalledWith(
      "runs",
      {
        agentId: "agent",
        applicationId: "app",
        version: 1,
        capability: "Ask EQIP",
        prompt: "Review scoped records",
      },
      undefined,
    ),
  );
  expect(
    await screen.findByText("SIMULATED run queued: run-123"),
  ).toBeInTheDocument();
});
it("retains form values and shows version conflict errors", async () => {
  const user = open();
  await user.click(
    await screen.findByRole("button", { name: "Manage prompts" }),
  );
  await user.type(
    screen.getByLabelText("Prompt template"),
    "Recorded template",
  );
  await user.type(
    screen.getByLabelText("Version reason"),
    "New bounded template",
  );
  client.save.mockRejectedValue(
    Object.assign(new Error("Stale version"), { status: 409 }),
  );
  await user.click(screen.getByRole("button", { name: "Save configuration" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(screen.getByLabelText("Prompt template")).toHaveValue(
    "Recorded template",
  );
});
it("opens the distinct review form and persists rejection rather than local domain edits", async () => {
  const rec = {
    id: "rec",
    summary: "SIMULATED advice",
    version: 1,
    status: "Review",
    createdAt: "2026-01-01",
    run: {
      agent,
      applicationId: "app",
      critics: [
        {
          id: "critic",
          kind: "HumanReview",
          message: "Distinct review required",
        },
      ],
    },
  };
  client.list.mockImplementation((kind) =>
    Promise.resolve(
      kind === "recommendations"
        ? { items: [rec], total: 1, page: 1, pageSize: 20 }
        : catalog,
    ),
  );
  const user = open("/agents?tab=recommendations");
  await user.click(
    await screen.findByRole("button", { name: "Review recommendation" }),
  );
  await user.type(
    screen.getByLabelText("Review reason"),
    "Insufficient evidence",
  );
  await user.click(
    screen.getByRole("button", { name: "Submit human decision" }),
  );
  await waitFor(() =>
    expect(client.save).toHaveBeenCalledWith(
      "review",
      { version: 1, decision: "Rejected", reason: "Insufficient evidence" },
      "rec",
    ),
  );
  expect(
    await screen.findByText("Persisted successfully."),
  ).toBeInTheDocument();
});
it("shows a retryable load failure and empty persisted state", async () => {
  client.list.mockRejectedValue(new Error("Cannot reach EQIP"));
  const user = open();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Cannot reach EQIP",
  );
  client.list.mockResolvedValue({ ...catalog, items: [], total: 0 });
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByText(/No matching persisted records/),
  ).toBeInTheDocument();
});
it("manages version-fenced agent configuration", async () => {
  const user = open();
  await user.click(
    await screen.findByRole("button", { name: "Manage agent", exact: true }),
  );
  await user.clear(screen.getByLabelText("Purpose"));
  await user.type(screen.getByLabelText("Purpose"), "Updated policy purpose");
  await user.click(screen.getByRole("button", { name: "Save configuration" }));
  await waitFor(() =>
    expect(client.save).toHaveBeenCalledWith(
      "agents",
      expect.objectContaining({
        version: 1,
        purpose: "Updated policy purpose",
      }),
      "agent",
    ),
  );
});
it("loads URL details and preserves type search filters in requests", async () => {
  open("/agents?detail=agent&type=Quality+Intelligence+Agent");
  await waitFor(() =>
    expect(client.detail).toHaveBeenCalledWith(
      "agents",
      "agent",
      expect.any(AbortSignal),
    ),
  );
  expect(client.list).toHaveBeenCalledWith(
    "agents",
    { type: agent.type },
    expect.any(AbortSignal),
  );
});

it("hides configure, execute and approve actions with View alone", async () => {
  identity.session.permissions = [{ resource: "agents", permission: "View" }];
  open();
  await screen.findByRole("heading", { name: agent.name });
  expect(
    screen.queryByRole("button", { name: "New Agent Initiative" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Manage Agents" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Manage prompts" }),
  ).not.toBeInTheDocument();
});
it("renders ratio objects and real daily evidence without object children", async () => {
  client.list.mockResolvedValue({
    ...catalog,
    metrics: {
      ...catalog.metrics,
      recommendationAdoption: {
        value: 25,
        numerator: 1,
        denominator: 4,
        formula: "accepted / completed",
        provenance: "Stored recommendations",
      },
      daily: [{ date: "2026-01-02", executions: 7, completed: 3 }],
      autonomousTestDiscoveries: 2,
    },
  });
  open();
  expect(
    await screen.findByText(/Recommendation adoption: 25.0%/),
  ).toHaveTextContent("1/4");
  expect(screen.getByRole("table")).toHaveTextContent("2026-01-02");
  expect(screen.getByRole("table")).toHaveTextContent("7");
});
it("associates API validation with the retained prompt field", async () => {
  const user = open();
  await user.click(
    await screen.findByRole("button", { name: "New Agent Initiative" }),
  );
  await user.type(
    screen.getByLabelText("Analysis question"),
    "Invalid bounded question",
  );
  client.save.mockRejectedValue(
    Object.assign(new Error("Check fields"), {
      status: 422,
      fields: { prompt: ["Prompt injection pattern rejected"] },
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Queue simulated analysis" }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Analysis question")).toHaveAttribute(
      "aria-invalid",
      "true",
    ),
  );
  expect(screen.getByLabelText("Analysis question")).toHaveAttribute(
    "aria-describedby",
    "agent-prompt-error",
  );
});
it("matches exact scope and Vendor Partner application grants", () => {
  const session = {
    user: { role: "Quality Engineer" },
    scopes: [
      {
        segmentId: "segment",
        applicationId: "app",
        role: "Vendor Partner",
        permissions: [{ resource: "agents", permission: "Execute" }],
      },
    ],
  };
  expect(
    client.allowed(session, "Execute", {
      applicationId: "app",
      application: { segmentId: "segment" },
    }),
  ).toBe(true);
  expect(
    client.allowed(session, "Execute", {
      applicationId: "other",
      application: { segmentId: "segment" },
    }),
  ).toBe(false);
  expect(
    client.allowed(session, "Configure", {
      applicationId: "app",
      application: { segmentId: "segment" },
    }),
  ).toBe(false);
});
