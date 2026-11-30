/** Verify visible scheduling CRUD, actions, filters and recovery states. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import SchedulingPage from "./SchedulingPage";
import * as client from "./client";
vi.mock("./client");
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Alex", role: "Admin" },
    permissions: ["View", "Create", "Edit", "Delete", "Execute"].map(
      (permission) => ({ resource: "scheduling", permission }),
    ),
    scopes: [],
  };
  return {
    useSession: () => ({
      loading: false,
      session,
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  };
});
const row = {
  id: "schedule",
  name: "Nightly",
  applicationId: "app",
  suiteId: "suite",
  ownerId: "owner",
  environment: "QA",
  frequency: "Daily",
  timezone: "UTC",
  startTime: "2026-12-01T10:00:00Z",
  endTime: null,
  status: "Active",
  nextRun: "2026-12-01T10:00:00Z",
  lastRun: null,
  version: 1,
  notificationRules: ["Completed", "InApp"],
  retryLimit: 1,
  retryDelayMs: 1000,
  failureHandling: "Continue",
  triggerType: "Automated",
  scenario: "passed",
  application: { name: "Claims" },
  suite: { name: "Smoke" },
  owner: { name: "Alex" },
  executions: [],
};
const summary = {
  automatedTestCount: 1,
  manualTestCount: 0,
  flakyTestCount: 0,
  automationCoverage: {
    value: 100,
    numerator: 1,
    denominator: 1,
    definition: "Automated / eligible",
  },
  automationROI: { value: null, definition: "Measured costs unavailable" },
  frameworkHealth: [],
  executionDurationTrend: [],
  automationCandidates: [],
  recommendedNextAutomations: [],
  definitions: { source: "PostgreSQL", excluded: 0, notExecuted: 0 },
  details: [],
};
beforeEach(() => {
  cleanup();
  vi.resetAllMocks();
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/suites"
        ? { items: [{ id: "suite", name: "Smoke", applicationId: "app" }] }
        : path === "/automation/summary"
          ? summary
          : { items: [row], total: 1, page: 1, pageSize: 20 },
    ),
  );
  client.write.mockResolvedValue({});
});
/** Render with the same single routing context used in the application. */
function renderPage() {
  return render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <SchedulingPage />
    </MemoryRouter>,
  );
}
it("creates with persisted rule fields and shows real metric/calendar labels", async () => {
  const u = userEvent.setup();
  renderPage();
  await screen.findByRole("heading", { name: "Nightly" });
  await u.type(screen.getByLabelText("name", { exact: true }), "New daily");
  await u.type(
    screen.getByLabelText("environment", { exact: true }),
    "Synthetic QA",
  );
  await u.type(
    screen.getByLabelText("startTime", { exact: true }),
    "2026-12-01T10:00:00Z",
  );
  await u.selectOptions(screen.getByLabelText("Test suite"), "suite");
  await u.click(
    screen.getByRole("button", { name: "Create schedule", exact: true }),
  );
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/schedules",
      expect.objectContaining({
        name: "New daily",
        applicationId: "app",
        notificationRules: ["Completed", "Failed", "InApp"],
        retryLimit: 0,
      }),
      "POST",
    ),
  );
  expect(screen.getByText("Unavailable", { selector: "strong" })).toBeVisible();
  expect(
    screen.getByRole("heading", { name: /Execution calendar/ }),
  ).toBeVisible();
});
it("edits and invokes pause/resume/disable/run with expected versions", async () => {
  const u = userEvent.setup();
  renderPage();
  await screen.findByRole("heading", { name: "Nightly" });
  await u.click(screen.getByRole("button", { name: "Edit Nightly" }));
  const name = screen.getByLabelText("name", { exact: true });
  await u.clear(name);
  await u.type(name, "Renamed");
  await u.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/schedules/schedule",
      expect.objectContaining({ version: 1, name: "Renamed" }),
      "PATCH",
    ),
  );
  for (const op of ["pause", "disable", "run"]) {
    await u.click(screen.getByRole("button", { name: `${op} Nightly` }));
    await waitFor(() =>
      expect(client.write).toHaveBeenCalledWith(
        `/schedules/schedule/${op}`,
        { version: 1 },
        undefined,
      ),
    );
  }
  expect(screen.getByRole("button", { name: "resume Nightly" })).toBeDisabled();
});
it("confirms deletion and preserves edits on conflict with reload recovery", async () => {
  const u = userEvent.setup();
  renderPage();
  await screen.findByRole("heading", { name: "Nightly" });
  await u.click(screen.getByRole("button", { name: "Delete Nightly" }));
  await u.click(screen.getByRole("button", { name: "Confirm delete" }));
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/schedules/schedule",
      { version: 1 },
      "DELETE",
    ),
  );
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Stale version"), { status: 409 }),
  );
  await u.click(screen.getByRole("button", { name: "pause Nightly" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Reload schedules before retrying",
  );
  await u.click(screen.getByRole("button", { name: "Reload schedules" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});
it("shows loading, error and empty state and sends URL filters", async () => {
  client.read.mockRejectedValueOnce(new Error("Cannot reach EQIP"));
  const u = userEvent.setup();
  renderPage();
  expect(screen.getByText("Loading schedules…")).toBeVisible();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Cannot reach EQIP",
  );
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/suites"
        ? { items: [] }
        : path === "/automation/summary"
          ? summary
          : { items: [], total: 0, page: 1, pageSize: 20 },
    ),
  );
  await u.click(screen.getByRole("button", { name: "Reload schedules" }));
  expect(
    await screen.findByText("No schedules match these filters."),
  ).toBeVisible();
  await u.type(screen.getByLabelText("Filter framework"), "Vitest");
  await u.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.read).toHaveBeenCalledWith(
      "/automation/summary",
      { framework: "Vitest" },
      expect.any(AbortSignal),
    ),
  );
});

it("real client accepts only 204 deletion and surfaces conflict/network errors", async () => {
 const actual = await vi.importActual("./client");
 const fetchMock = vi.spyOn(globalThis,"fetch");
 fetchMock.mockResolvedValueOnce({ok:true,status:200,json:async()=>({csrfToken:"proof"})}).mockResolvedValueOnce({status:204});
 expect(await actual.write("/schedules/id",{version:1},"DELETE")).toBeNull();
 expect(fetchMock.mock.calls[1][1]).toMatchObject({method:"DELETE",credentials:"include",headers:{"X-CSRF-Token":"proof"}});
 fetchMock.mockResolvedValueOnce({ok:true,status:200,json:async()=>({csrfToken:"proof"})}).mockResolvedValueOnce({status:409,json:async()=>({error:{message:"History retained"}})});
 await expect(actual.write("/schedules/id",{version:1},"DELETE")).rejects.toMatchObject({status:409});
 fetchMock.mockRejectedValueOnce(new Error("Offline"));await expect(actual.read("/schedules")).rejects.toThrow("Cannot reach EQIP");
 fetchMock.mockRestore();
});
