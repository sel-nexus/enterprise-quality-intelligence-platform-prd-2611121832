/** Verify complete production interactions at the client boundary. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ProductionPage from "./ProductionPage";
import * as client from "./client";
vi.mock("./client", () => ({
  list: vi.fn(),
  detail: vi.fn(),
  save: vi.fn(),
  createTest: vi.fn(),
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", role: "Platform Administrator" },
    permissions: ["production", "repository"].flatMap((resource) =>
      ["View", "Create", "Edit"].map((permission) => ({
        resource,
        permission,
      })),
    ),
    scopes: [],
  };
  return { useSession: () => ({ loading: false, session }) };
});
const row = {
  id: "record",
  code: "PROD-1",
  applicationId: "app",
  releaseId: "release",
  deploymentId: "deployment",
  summary: "Missing regression",
  rootCause: "Gap",
  correctiveAction: "Add regression",
  learnedAt: "2026-01-01T00:03:00Z",
  version: 1,
  updatedAt: "2026-01-01T00:03:00Z",
};
beforeEach(() => {
  vi.clearAllMocks();
  client.list.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 20,
    metrics: {
      incidents: 1,
      mttdMinutes: 1,
      availability: null,
      context: "Simulated recorded inputs",
    },
  });
  client.detail.mockResolvedValue(row);
  client.save.mockResolvedValue(row);
  client.createTest.mockResolvedValue({
    lesson: { ...row, feedbackTestId: "test" },
    test: { id: "test" },
  });
});
/** Render a URL-addressable view without a second production router. */
function open(url = "/production") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <ProductionPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}
it("reads detail and creates a real feedback request then renders linkage", async () => {
  const user = open("/production?tab=lessons&detail=record");
  await screen.findByRole("button", { name: "Create feedback test" });
  await user.click(
    screen.getByRole("button", { name: "Create feedback test" }),
  );
  await user.type(screen.getByLabelText("Test code"), "FEEDBACK-1");
  await user.type(screen.getByLabelText("Test name"), "Regression");
  await user.click(screen.getByRole("button", { name: "Create test" }));
  await waitFor(() =>
    expect(client.createTest).toHaveBeenCalledWith(
      "record",
      expect.objectContaining({
        version: 1,
        code: "FEEDBACK-1",
        name: "Regression",
        idempotencyKey: expect.any(String),
      }),
    ),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Feedback test created",
  );
});
it.each(["deployments", "events", "lessons"])(
  "submits complete %s create form",
  async (kind) => {
    const user = open(`/production?tab=${kind}`);
    await screen.findByRole("button", { name: `Create ${kind}` });
    await user.click(screen.getByRole("button", { name: `Create ${kind}` }));
    await user.type(screen.getByLabelText("Code"), "NEW-1");
    for (const label of kind === "deployments"
      ? [
          "Application UUID",
          "Release UUID",
          "Deployment time (ISO with timezone)",
        ]
      : kind === "events"
        ? [
            "Deployment UUID",
            "summary",
            "Occurrence time (ISO with timezone)",
            "Detection time (ISO with timezone)",
          ]
        : [
            "Deployment UUID",
            "summary",
            "Root cause",
            "Corrective action",
            "Learned time (ISO with timezone)",
          ]) {
      await user.type(
        screen.getByLabelText(label),
        label.includes("time") ? "2026-01-01T00:03:00Z" : "fixture",
      );
    }
    await user.click(screen.getByRole("button", { name: "Save record" }));
    await waitFor(() =>
      expect(client.save).toHaveBeenCalledWith(
        kind,
        expect.objectContaining({ code: "NEW-1" }),
        undefined,
      ),
    );
  },
);
it("edits with version, retains rejected fields and exposes conflict reload", async () => {
  client.save.mockRejectedValueOnce(
    Object.assign(new Error("Stale record"), { status: 409 }),
  );
  const user = open("/production?tab=lessons&detail=record");
  await user.click(await screen.findByRole("button", { name: "Edit record" }));
  await user.clear(screen.getByLabelText("summary"));
  await user.type(screen.getByLabelText("summary"), "Revised lesson");
  await user.click(screen.getByRole("button", { name: "Save record" }));
  await screen.findByText(/Conflict: reload/);
  expect(screen.getByLabelText("summary")).toHaveValue("Revised lesson");
  expect(client.save).toHaveBeenCalledWith(
    "lessons",
    expect.objectContaining({ version: 1, summary: "Revised lesson" }),
    "record",
  );
  await user.click(screen.getByRole("button", { name: "Reload record" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Save record" }),
    ).not.toBeInTheDocument(),
  );
});
it("retains filters, validates monitoring JSON and supports empty/error recovery", async () => {
  const user = open();
  await screen.findByText("PROD-1");
  await user.type(screen.getByLabelText("Filter Application UUID"), "app");
  await waitFor(() =>
    expect(client.list).toHaveBeenLastCalledWith(
      "deployments",
      expect.objectContaining({ applicationId: "app" }),
      expect.anything(),
    ),
  );
  await user.click(screen.getByRole("button", { name: "Create deployments" }));
  await user.type(screen.getByLabelText("Code"), "x");
  await user.type(screen.getByLabelText("Application UUID"), "app");
  await user.type(screen.getByLabelText("Release UUID"), "release");
  await user.type(
    screen.getByLabelText("Deployment time (ISO with timezone)"),
    "2026-01-01T00:00:00Z",
  );
  await user.clear(
    screen.getByLabelText("Synthetic monitoring results (JSON)"),
  );
  await user.type(
    screen.getByLabelText("Synthetic monitoring results (JSON)"),
    "bad",
  );
  await user.click(screen.getByRole("button", { name: "Save record" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "valid monitoring JSON",
  );
  expect(client.save).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  client.list.mockResolvedValueOnce({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("No observations match this scope.");
  client.list.mockRejectedValueOnce(new Error("Network failed"));
  await user.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("Network failed");
  await user.click(screen.getByRole("button", { name: "Reload record" }));
  await screen.findByText("PROD-1");
});
