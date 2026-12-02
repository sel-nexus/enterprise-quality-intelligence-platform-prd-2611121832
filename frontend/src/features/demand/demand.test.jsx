/** Exercise full intake, lifecycle and conflict UI at the transport boundary. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import DemandPage, { Pipeline } from "./DemandPage";
import * as client from "./client";
vi.mock("./client", async () => ({
  ...(await vi.importActual("./client")),
  list: vi.fn(),
  summary: vi.fn(),
  detail: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
  transition: vi.fn(),
  requestApproval: vi.fn(),
  decide: vi.fn(),
}));
const state = vi.hoisted(() => ({
  session: { user: { id: "owner" } },
  loading: false,
}));
vi.mock("../../context/SessionContext", () => ({ useSession: () => state }));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
const choices = {
  portfolios: [
    {
      id: "portfolio",
      name: "Insurance",
      segmentId: "segment",
      teams: [{ id: "team", name: "QE squad" }],
    },
  ],
  applications: [{ id: "app", name: "Claims", segmentId: "segment" }],
  owners: [{ id: "owner", name: "Alex" }],
};
const row = {
  id: "demand",
  initiativeName: "Claims demand",
  requestType: "Test Automation Request",
  resourceSource: "Employee",
  segmentId: "segment",
  portfolioId: "portfolio",
  applicationId: "app",
  portfolio: choices.portfolios[0],
  status: "New",
  businessPriority: "High",
  riskLevel: "Medium",
  estimatedFte: "2.25",
  committedFte: "0",
  expectedValue: "Coverage",
  requestedDate: "2026-01-01T00:00:00Z",
  targetGoLiveDate: "2026-02-01T00:00:00Z",
  requestor: { name: "Alex" },
  approvalStatus: "Not Requested",
  version: 1,
  dependencies: [],
  skillRequirements: [],
  environmentRequirements: [],
  testDataRequirements: [],
  riskReasons: [],
  attachments: [],
  notes: "",
  approvals: [],
  history: [],
};
const metrics = {
  totalFte: "2.25",
  deltaFte: "0.00",
  committedFte: "0.00",
  atRisk: [],
  pipeline: [],
  portfolios: [],
  recentIntake: [],
  capacity: { status: "Unavailable", reason: "Capacity slice pending" },
};
/** Mount a shareable contextual demand URL. */
function mount(url = "/demand?view=all") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <DemandPage />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  client.list.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 20,
    choices,
  });
  client.summary.mockResolvedValue(metrics);
  client.detail.mockResolvedValue(row);
  client.create.mockResolvedValue(row);
  client.patch.mockResolvedValue(row);
  client.transition.mockResolvedValue(row);
});
it("submits full intake through backend client", async () => {
  const user = userEvent.setup();
  mount("/demand?view=intake");
  await screen.findByText("Submit new intake");
  await user.type(screen.getByLabelText("Initiative Name"), "New initiative");
  await user.type(
    screen.getByLabelText("Expected Value / Business Outcome"),
    "Coverage",
  );
  await user.selectOptions(
    screen.getAllByLabelText("Segment").at(-1),
    "segment",
  );
  await user.selectOptions(
    screen.getAllByLabelText("Portfolio").at(-1),
    "portfolio",
  );
  await user.type(screen.getByLabelText("Target Go Live Date"), "2027-01-01");
  await user.click(screen.getByRole("button", { name: "Save demand" }));
  await waitFor(() =>
    expect(client.create).toHaveBeenCalledWith(
      expect.objectContaining({
        initiativeName: "New initiative",
        portfolioId: "portfolio",
        estimatedFte: "1.00",
        attachments: [],
      }),
    ),
  );
});
it("triages current version and preserves conflicts until reload", async () => {
  const user = userEvent.setup();
  mount("/demand?view=all&id=demand");
  await screen.findByText("Lifecycle / review");
  await user.type(screen.getByLabelText("Action reason"), "Reviewed intake");
  client.transition.mockRejectedValueOnce(
    Object.assign(new Error("Demand changed"), { status: 409 }),
  );
  await user.click(screen.getByRole("button", { name: "Apply transition" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("alert")).toHaveTextContent("Conflict");
  expect(client.transition).toHaveBeenCalledWith("demand", {
    version: 1,
    status: "In Review",
    reason: "Reviewed intake",
  });
  await user.click(
    screen.getByRole("button", { name: "Reload after conflict / retry" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
});
it("assigns funded owner squad and decimal FTE", async () => {
  client.detail.mockResolvedValue({
    ...row,
    status: "Approved",
    approvalStatus: "Approved",
  });
  const user = userEvent.setup();
  mount("/demand?view=all&id=demand");
  await screen.findByLabelText("Assigned Owner");
  await user.type(screen.getByLabelText("Action reason"), "Start delivery");
  await user.selectOptions(screen.getByLabelText("Assigned Owner"), "owner");
  await user.selectOptions(
    screen.getByLabelText("Assigned Team/Squad"),
    "team",
  );
  await user.type(screen.getByLabelText("Committed FTE"), "1.75");
  await user.click(screen.getByLabelText("Funding confirmed"));
  await user.click(screen.getByRole("button", { name: "Apply transition" }));
  await waitFor(() =>
    expect(client.transition).toHaveBeenCalledWith(
      "demand",
      expect.objectContaining({
        status: "In Progress",
        committedFte: "1.75",
        ownerId: "owner",
        teamId: "team",
        funded: true,
      }),
    ),
  );
});
it("closes only delivered demand with an explicit reason", async () => {
  client.detail.mockResolvedValue({ ...row, status: "Delivered" });
  const user = userEvent.setup();
  mount("/demand?view=all&id=demand");
  await screen.findByLabelText("Action reason");
  await user.type(screen.getByLabelText("Action reason"), "Outcome accepted");
  await user.click(screen.getByRole("button", { name: "Apply transition" }));
  await waitFor(() =>
    expect(client.transition).toHaveBeenCalledWith("demand", {
      version: 1,
      status: "Closed",
      reason: "Outcome accepted",
    }),
  );
});
it("renders capacity unavailable and all named contextual links", async () => {
  mount("/demand?view=home");
  await screen.findByText("Next 90 days");
  expect(screen.getByText(/Capacity slice pending/)).toBeInTheDocument();
  for (const name of Object.values(client.views))
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      expect.stringContaining("view="),
    );
});
it("edits triage without losing complete demand requirements", async () => {
  const user = userEvent.setup();
  mount("/demand?view=all&id=demand");
  await screen.findByText("Triage / edit demand");
  await user.type(screen.getByLabelText("Notes"), "Triage notes");
  await user.click(screen.getByRole("button", { name: "Save demand" }));
  await waitFor(() =>
    expect(client.patch).toHaveBeenCalledWith(
      "demand",
      expect.objectContaining({
        version: 1,
        notes: "Triage notes",
        estimatedFte: "2.25",
      }),
    ),
  );
});
it("shows retryable fetch errors instead of fabricated records", async () => {
  client.list.mockRejectedValueOnce(new Error("Forbidden scope"));
  mount();
  await screen.findByRole("alert");
  expect(screen.getByRole("alert")).toHaveTextContent("Forbidden scope");
  expect(screen.queryByText("Claims demand")).not.toBeInTheDocument();
});

it.each(["In Review", "Queued", "On Hold", "In Progress", "Closed"])(
  "presents lifecycle variant %s with correct next actions",
  async (status) => {
    client.detail.mockResolvedValue({ ...row, status });
    mount("/demand?view=all&id=demand");
    await screen.findByText("Lifecycle / review");
    if (status === "Closed")
      expect(
        screen.queryByRole("button", { name: "Apply transition" }),
      ).not.toBeInTheDocument();
    else
      expect(screen.getByLabelText("Next status").value).toBe(
        {
          "In Review": "Queued",
          Queued: "On Hold",
          "On Hold": "In Review",
          "In Progress": "Delivered",
        }[status],
      );
  },
);
it.each(["Approved", "Rejected"])(
  "submits distinct routed %s review and rereads detail",
  async (decision) => {
    client.detail.mockResolvedValue({
      ...row,
      status: "Queued",
      approvalStatus: "Pending",
      requestorId: "requestor",
      canReview: true,
      approvals: [
        {
          id: "approval",
          status: "Pending",
          demandVersion: 1,
          version: 2,
          reviewerId: "owner",
          reviewer: { name: "Reviewer" },
        },
      ],
    });
    client.decide.mockResolvedValue({ status: decision });
    const user = userEvent.setup();
    mount("/demand?view=all&id=demand");
    await screen.findByText("Routed reviewer: Reviewer");
    await user.type(
      screen.getByLabelText("Action reason"),
      "Independent review",
    );
    await user.click(
      screen.getByRole("button", {
        name: decision === "Approved" ? "Approve demand" : "Reject demand",
      }),
    );
    await waitFor(() =>
      expect(client.decide).toHaveBeenCalledWith("approval", {
        version: 2,
        decision,
        reason: "Independent review",
      }),
    );
  },
);
it("requests queued approval with current version and explicit reason", async () => {
  client.detail.mockResolvedValue({ ...row, status: "Queued" });
  client.requestApproval.mockResolvedValue(row);
  const user = userEvent.setup();
  mount("/demand?view=all&id=demand");
  await screen.findByText("Lifecycle / review");
  await user.type(screen.getByLabelText("Action reason"), "Review effort");
  await user.click(screen.getByRole("button", { name: "Request approval" }));
  await waitFor(() =>
    expect(client.requestApproval).toHaveBeenCalledWith("demand", {
      version: 1,
      reason: "Review effort",
    }),
  );
});
it("suppresses reader mutation and self-review controls", async () => {
  client.detail.mockResolvedValue({
    ...row,
    status: "Queued",
    canEdit: false,
    allowedTransitions: [],
    canReview: false,
    requestorId: "owner",
    approvalStatus: "Pending",
    approvals: [
      {
        id: "approval",
        status: "Pending",
        demandVersion: 1,
        reviewerId: "owner",
        reviewer: { name: "Alex" },
      },
    ],
  });
  mount("/demand?view=all&id=demand");
  await screen.findByText("Lifecycle / review");
  expect(
    screen.queryByRole("button", { name: "Approve demand" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Apply transition" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Triage / edit demand")).not.toBeInTheDocument();
});
it("renders accessible FTE donut and complete count/FTE/percentage legend", () => {
  render(
    <Pipeline
      totalFte="4.00"
      pipeline={[
        { name: "Scoping", count: 2, fte: "3.00", percentage: "75.00" },
        { name: "Estimating", count: 1, fte: "1.00", percentage: "25.00" },
      ]}
    />,
  );
  expect(screen.getByRole("img")).toHaveAccessibleName(
    "4.00 FTE across pipeline stages; see legend",
  );
  expect(
    screen.getByText(/Scoping: 2 initiatives · 3.00 FTE · 75.00%/),
  ).toBeInTheDocument();
});
it("does not invent a zero-denominator pipeline percentage", () => {
  render(
    <Pipeline
      totalFte="0.00"
      pipeline={[{ name: "Scoping", count: 0, fte: "0.00", percentage: null }]}
    />,
  );
  expect(screen.getByRole("img")).toHaveAccessibleName(
    "No demand FTE; percentages unavailable",
  );
  expect(screen.getByText(/Percentage unavailable/)).toBeInTheDocument();
});
it.each(Object.keys(client.views))(
  "loads named contextual view %s through the client",
  async (view) => {
    mount("/demand?view=" + view);
    await screen.findByRole("heading", { name: client.views[view], level: 1 });
    await waitFor(() =>
      expect(client.list).toHaveBeenCalledWith(
        expect.objectContaining({ view }),
      ),
    );
  },
);
it("clears previously visible payload when a new scope is denied", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByText("Claims demand");
  client.list.mockRejectedValueOnce(new Error("Scope denied"));
  await user.selectOptions(screen.getAllByLabelText("Segment")[0], "segment");
  await screen.findByRole("alert");
  expect(screen.queryByText("Claims demand")).not.toBeInTheDocument();
});

it("leads with demand KPIs and preserves every view and advanced URL filter", async () => {
  mount("/demand?view=home&riskLevel=High");
  const scorecard = await screen.findByRole("region", {
    name: "Demand at a glance",
  });
  const toggle = screen.getByText("Advanced filters · Details");
  const details = toggle.closest("details");
  expect(details).not.toHaveAttribute("open");
  expect(scorecard).toHaveTextContent("Total Demand");
  expect(
    scorecard.compareDocumentPosition(details) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.getByRole("textbox", { name: "Global demand search" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Segment" })).toBeInTheDocument();
  const nav = screen.getByRole("navigation", { name: "Demand views" });
  expect(nav).toHaveAttribute("tabindex", "0");
  expect(nav.querySelectorAll("a")).toHaveLength(
    Object.keys(client.views).length,
  );
  expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  await userEvent.click(toggle);
  expect(details).toHaveAttribute("open");
  for (const name of [
    "Portfolio",
    "Application",
    "Owner",
    "Request type",
    "Risk level",
    "Resource source",
    "Sort by",
    "Sort direction",
    "Status",
    "Date range",
  ])
    expect(screen.getByRole("combobox", { name })).toBeInTheDocument();
  expect(screen.getByLabelText("From date")).toBeInTheDocument();
  expect(screen.getByLabelText("To date")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Risk level" })).toHaveValue(
    "High",
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Risk level" }),
    "Low",
  );
  await waitFor(() =>
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ riskLevel: "Low" }),
    ),
  );
  await userEvent.click(toggle);
  expect(details).not.toHaveAttribute("open");
  await userEvent.click(toggle);
  expect(screen.getByRole("combobox", { name: "Risk level" })).toHaveValue(
    "Low",
  );
});
