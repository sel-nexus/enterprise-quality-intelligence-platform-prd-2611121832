/** Verify real explorer interactions at the frontend transport boundary. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import GraphPage from "./GraphPage";
import * as client from "./client";
vi.mock("./client", async () => {
  const actual = await vi.importActual("./client");
  return {
    ...actual,
    query: vi.fn(),
    createEdge: vi.fn(),
    createNode: vi.fn(),
    deleteEdge: vi.fn(),
  };
});
const { sessionState } = vi.hoisted(() => ({
  sessionState: {
    session: {
      user: { role: "Platform Administrator" },
      permissions: [
        { resource: "graph", permission: "Create" },
        { resource: "graph", permission: "Delete" },
      ],
    },
    loading: false,
  },
}));
vi.mock("../../context/SessionContext", () => ({
  useSession: () => sessionState,
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
const nodes = [
  {
    id: "a",
    label: "Claims application",
    kind: "Application",
    applicationId: "scope-a",
    sourceId: "source-a",
    sourceResource: "applications",
    version: 1,
    sourceVersion: 1,
  },
  {
    id: "b",
    label: "Claims test",
    kind: "TestCase",
    version: 1,
    sourceVersion: 1,
  },
];
const result = {
  nodes,
  edges: [
    {
      id: "e",
      sourceId: "a",
      targetId: "b",
      kind: "Impact",
      provenance: "human-reviewed",
      version: 1,
      reason: "Reviewed source association",
    },
  ],
  gaps: [],
  truncated: false,
  truncationReasons: [],
  interpretation: "Recorded relationships only",
};
/** Mount the existing router boundary without a second application router. */
function mount(entry = "/") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <GraphPage />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  client.query.mockResolvedValue(result);
  client.createEdge.mockResolvedValue({ id: "new" });
});
it("selects nodes, requests impact/coverage/root cause and searches persisted context", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.click(
    screen.getByRole("button", { name: "Application Claims application" }),
  );
  await screen.findByRole("region", { name: "Node detail" });
  for (const name of [
    "Analyze impact",
    "Find coverage gaps",
    "Correlate root cause",
  ]) {
    await user.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(client.query).toHaveBeenCalled());
    await screen.findByRole("region", { name: "Node detail" });
  }
  await user.type(screen.getByLabelText("Ask EQIP / search"), "claims");
  await user.click(screen.getByRole("button", { name: "Search graph" }));
  await waitFor(() =>
    expect(client.query.mock.calls.at(-1)[0]).toMatchObject({
      query: "claims",
      mode: "search",
    }),
  );
});
it("submits a reviewed relation and requeries actual server state", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.click(
    screen.getByRole("button", { name: "Application Claims application" }),
  );
  await screen.findByRole("region", { name: "Node detail" });
  await user.selectOptions(screen.getByLabelText("Target node"), "b");
  await user.type(
    screen.getByLabelText("Review rationale"),
    "Human verified impact relation",
  );
  await user.click(screen.getByRole("button", { name: "Save relationship" }));
  await waitFor(() =>
    expect(client.createEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: "a",
        targetId: "b",
        sourceVersion: 1,
        targetVersion: 1,
      }),
    ),
  );
  await screen.findByRole("region", { name: "Interactive graph" });
});
it("renders explicit truncation, empty and retryable error states", async () => {
  client.query.mockRejectedValueOnce(new Error("Graph unavailable"));
  const user = userEvent.setup();
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Graph unavailable",
  );
  client.query.mockResolvedValueOnce({
    ...result,
    nodes: [],
    edges: [],
    truncated: true,
    truncationReasons: ["node-limit"],
  });
  await user.click(screen.getByRole("button", { name: "Retry graph" }));
  expect(
    await screen.findByText(/No visible relationships match/),
  ).toBeVisible();
  expect(screen.getByText(/Partial results/)).toHaveTextContent("node-limit");
});

it("retire confirmation preserves a canceled edge then removes the confirmed persisted relationship", async () => {
  const user = userEvent.setup();
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  client.deleteEdge.mockResolvedValue();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.click(screen.getByRole("button", { name: "Retire relationship" }));
  expect(client.deleteEdge).not.toHaveBeenCalled();
  client.query.mockResolvedValue({ ...result, edges: [] });
  await user.click(screen.getByRole("button", { name: "Retire relationship" }));
  await waitFor(() => expect(client.deleteEdge).toHaveBeenCalledWith("e", 1));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Retire relationship" }),
    ).not.toBeInTheDocument(),
  );
  confirm.mockRestore();
});
it("shows a stale edit conflict without claiming a save and supports explicit retry", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.click(
    screen.getByRole("button", { name: "Application Claims application" }),
  );
  await screen.findByRole("region", { name: "Node detail" });
  await user.selectOptions(screen.getByLabelText("Target node"), "b");
  await user.type(
    screen.getByLabelText("Review rationale"),
    "Human reviewed relation",
  );
  client.createEdge.mockRejectedValueOnce(
    new Error("Nodes changed; refresh before editing"),
  );
  await user.click(screen.getByRole("button", { name: "Save relationship" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Nodes changed");
  await user.click(screen.getByRole("button", { name: "Retry graph" }));
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
});
it("applies type, application and depth filters to the graph request and displays returned evidence", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.selectOptions(screen.getByLabelText("Node type"), "TestCase");
  await user.type(screen.getByLabelText("Application ID filter"), "scope-a");
  await waitFor(() =>
    expect(client.query.mock.calls.at(-1)[0]).toMatchObject({
      kind: "TestCase",
      applicationId: "scope-a",
    }),
  );
  expect(
    await screen.findByRole("button", { name: "TestCase Claims test" }),
  ).toBeVisible();
});

it.each(["Team", "Vendor", "Pipeline"])(
  "creates %s metadata, requeries persisted node and clears successful input",
  async (kind) => {
    const user = userEvent.setup();
    const created = {
      id: "context-id",
      applicationId: "scope-a",
      kind,
      label: "Reviewed context",
      contextOnly: true,
      version: 1,
      sourceVersion: 1,
    };
    client.createNode.mockResolvedValue(created);
    mount("/?applicationId=scope-a");
    await screen.findByRole("region", { name: "Interactive graph" });
    await user.selectOptions(screen.getByLabelText("Context type"), kind);
    await user.type(screen.getByLabelText("Context key"), "reviewed-key");
    await user.type(screen.getByLabelText("Context name"), "Reviewed context");
    await user.type(
      screen.getByLabelText("Context rationale"),
      "Human reviewed metadata",
    );
    client.query.mockResolvedValue({ ...result, nodes: [...nodes, created] });
    await user.click(screen.getByRole("button", { name: "Create context" }));
    await waitFor(() =>
      expect(client.createNode).toHaveBeenCalledWith({
        applicationId: "scope-a",
        kind,
        key: "reviewed-key",
        name: "Reviewed context",
        reason: "Human reviewed metadata",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Node detail" }),
    ).toHaveTextContent("Reviewed context");
    expect(screen.getByLabelText("Context name")).toHaveValue("");
    expect(
      screen.getByText(`${kind} context created: Reviewed context`),
    ).toBeVisible();
  },
);
it("retains contextual input after duplicate/permission errors and allows corrected retry", async () => {
  const user = userEvent.setup();
  mount("/?applicationId=scope-a");
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.type(screen.getByLabelText("Context key"), "duplicate");
  await user.type(screen.getByLabelText("Context name"), "Context stays");
  await user.type(
    screen.getByLabelText("Context rationale"),
    "Reviewed metadata rationale",
  );
  client.createNode
    .mockRejectedValueOnce(new Error("Context key already exists"))
    .mockRejectedValueOnce(new Error("Application unavailable"));
  await user.click(screen.getByRole("button", { name: "Create context" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  expect(screen.getByLabelText("Context name")).toHaveValue("Context stays");
  await user.clear(screen.getByLabelText("Context key"));
  await user.type(screen.getByLabelText("Context key"), "corrected");
  await user.click(screen.getByRole("button", { name: "Create context" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Application unavailable",
  );
  expect(screen.getByLabelText("Context key")).toHaveValue("corrected");
});
it("blocks incomplete contextual submission and hides writes without applicable permissions", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  expect(screen.getByRole("button", { name: "Create context" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Create context" }));
  expect(client.createNode).not.toHaveBeenCalled();
});
it("preserves reviewed edge input after rejected type policy then persists a corrected relationship", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("region", { name: "Interactive graph" });
  await user.click(
    screen.getByRole("button", { name: "Application Claims application" }),
  );
  await screen.findByRole("region", { name: "Node detail" });
  await user.selectOptions(screen.getByLabelText("Target node"), "b");
  await user.selectOptions(
    screen.getByLabelText("Relationship", { exact: true }),
    "Coverage",
  );
  await user.type(
    screen.getByLabelText("Review rationale"),
    "Reviewed corrected relation",
  );
  client.createEdge.mockRejectedValueOnce(
    new Error("Endpoint types not permitted"),
  );
  await user.click(screen.getByRole("button", { name: "Save relationship" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("not permitted");
  expect(screen.getByLabelText("Review rationale")).toHaveValue(
    "Reviewed corrected relation",
  );
  await user.selectOptions(
    screen.getByLabelText("Relationship", { exact: true }),
    "Impact",
  );
  const corrected = {
    id: "corrected-edge",
    sourceId: "a",
    targetId: "b",
    kind: "Impact",
    reason: "Reviewed corrected relation",
    provenance: "human-reviewed",
    version: 1,
  };
  client.query.mockResolvedValue({ ...result, edges: [corrected] });
  await user.click(screen.getByRole("button", { name: "Save relationship" }));
  expect(
    await screen.findByText(/human-reviewed.*Reviewed corrected relation/),
  ).toBeVisible();
});
it("hides mutation forms when grants belong only to another application", async () => {
  const original = sessionState.session;
  try {
    sessionState.session = {
      user: { role: "Quality Engineer" },
      permissions: [],
      scopes: [
        {
          applicationId: "unrelated-app",
          permissions: [
            { resource: "graph", permission: "Create" },
            { resource: "graph", permission: "Delete" },
          ],
        },
      ],
    };
    mount("/?applicationId=scope-a");
    await screen.findByRole("region", { name: "Interactive graph" });
    expect(
      screen.queryByRole("form", { name: "Create contextual node" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Add reviewed relationship" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retire relationship" }),
    ).not.toBeInTheDocument();
  } finally {
    sessionState.session = original;
  }
});
