/** Verify create, edit, reservation, conflict and retry interactions without mocking persistence logic. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import EnvironmentsPage from "./EnvironmentsPage";
import * as client from "./client";
vi.mock("./client", () => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Test owner", role: "Platform Administrator" },
    permissions: ["View", "Create", "Edit", "Execute"].map((permission) => ({
      resource: "environments",
      permission,
    })),
    scopes: [{ segmentId: "segment" }],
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
  id: "env",
  name: "Synthetic QA",
  code: "QA-1",
  type: "QA",
  segmentId: "segment",
  ownerId: "owner",
  owner: { name: "Owner" },
  segment: { name: "Insurance" },
  applicationIds: ["app"],
  applications: [{ id: "app", name: "Claims" }],
  capacity: 5,
  activeUsers: 0,
  healthStatus: "Healthy",
  availabilityStatus: "Available",
  dataRefreshStatus: "Current",
  lastRefreshDate: "2026-01-01T00:00:00Z",
  dependencyIds: [],
  dependencies: [],
  maintenanceWindows: [],
  incidentHistory: [],
  readiness: [],
  version: 1,
  updatedAt: "2026-01-01T00:00:00Z",
};
/** Return realistic public response shapes at the network boundary. */
beforeEach(() => {
  vi.clearAllMocks();
  client.read.mockImplementation(async (path) =>
    path === "/environments"
      ? {
          items: [row],
          total: 1,
          page: 1,
          pageSize: 20,
          kpis: { healthy: 1, unavailable: 0, capacity: 5, activeUsers: 0 },
        }
      : path === "/reservations"
        ? { items: [] }
        : row,
  );
  client.write.mockResolvedValue(row);
});
/** Mount the actual page using shareable URL state. */
function mount(path = "/environments") {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <EnvironmentsPage />
    </MemoryRouter>,
  );
}
it("creates full fields then opens persisted detail", async () => {
  mount();
  await screen.findByRole("heading", { name: "Environment inventory" });
  await userEvent.click(
    screen.getByRole("button", { name: "New environment" }),
  );
  await userEvent.type(screen.getByLabelText("Environment code"), "QA-NEW");
  await userEvent.type(screen.getByLabelText("Environment name"), "New QA");
  await userEvent.type(
    screen.getByLabelText("Application UUIDs (comma-separated)"),
    "app",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save environment" }),
  );
  await screen.findByRole("heading", { name: "Synthetic QA detail" });
  expect(client.write).toHaveBeenCalledWith(
    "/environments",
    expect.objectContaining({
      name: "New QA",
      applicationIds: ["app"],
      currentReleaseId: null,
      monitoringSimulated: true,
      capacity: 1,
    }),
    "POST",
  );
});
it("edits with version, retains rejected values and recovers from stale conflict", async () => {
  mount("/environments?id=env");
  await screen.findByRole("heading", { name: "Synthetic QA detail" });
  await userEvent.click(
    screen.getByRole("button", { name: "Edit environment" }),
  );
  const input = screen.getByLabelText("Environment name");
  await userEvent.clear(input);
  await userEvent.type(input, "Edited QA");
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Environment changed. Reload first."), {
      status: 409,
    }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save environment" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Conflict");
  expect(input).toHaveValue("Edited QA");
  await userEvent.click(
    screen.getByRole("button", { name: "Reload and retry" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save environment" }),
  );
  await screen.findByText("Saved to PostgreSQL.");
  expect(client.write).toHaveBeenLastCalledWith(
    "/environments/env",
    expect.objectContaining({ version: 1, name: "Edited QA" }),
    "PATCH",
  );
});
it("reserves, shows overlap, retains window and retries after reload", async () => {
  mount("/environments?id=env");
  await screen.findByRole("heading", { name: "Synthetic QA detail" });
  await userEvent.type(
    screen.getByLabelText("Reservation start (ISO UTC)"),
    "2027-01-01T10:00:00Z",
  );
  await userEvent.type(
    screen.getByLabelText("Reservation end (ISO UTC)"),
    "2027-01-01T11:00:00Z",
  );
  await userEvent.type(
    screen.getByLabelText("Reservation purpose"),
    "Smoke tests",
  );
  client.write.mockRejectedValueOnce(
    Object.assign(new Error("Reservation overlaps an existing window."), {
      status: 409,
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Reserve window" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("overlaps");
  expect(screen.getByLabelText("Reservation purpose")).toHaveValue(
    "Smoke tests",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Reload and retry" }),
  );
  await screen.findByRole("button", { name: "Reserve window" });
  await userEvent.click(screen.getByRole("button", { name: "Reserve window" }));
  await screen.findByText("Saved to PostgreSQL.");
  expect(client.write).toHaveBeenLastCalledWith(
    "/reservations",
    expect.objectContaining({
      environmentId: "env",
      applicationId: "app",
      ownerId: "owner",
      version: 1,
      users: 1,
      purpose: "Smoke tests",
    }),
    "POST",
  );
});
it("shows persisted readiness and cancellable reservation history", async () => {
  client.read.mockImplementation(async (path) =>
    path === "/environments"
      ? { items: [row], total: 1, page: 1, pageSize: 20, kpis: {} }
      : path === "/reservations"
        ? {
            items: [
              {
                id: "reserve",
                status: "Reserved",
                ownerId: "owner",
                version: 1,
                startTime: "2027-01-01T10:00:00Z",
                endTime: "2027-01-01T11:00:00Z",
                users: 1,
                purpose: "Smoke",
              },
            ],
          }
        : {
            ...row,
            readiness: [
              {
                id: "ready",
                status: "NotReady",
                environmentVersion: 1,
                createdAt: "2026-01-01",
                findings: { issues: ["Open incident"] },
              },
            ],
          },
  );
  mount("/environments?id=env");
  await screen.findByText(/Open incident/);
  await userEvent.click(
    screen.getByRole("button", { name: "Validate readiness" }),
  );
  expect(client.write).toHaveBeenCalledWith(
    "/environments/env/validate",
    { version: 1 },
    "POST",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Cancel reservation" }),
  );
  expect(client.write).toHaveBeenLastCalledWith(
    "/reservations/reserve/cancel",
    { version: 1 },
    "POST",
  );
});
it("reports invalid JSON and network errors with usable retry", async () => {
  client.read.mockRejectedValueOnce(new Error("Cannot reach EQIP"));
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach");
  await userEvent.click(
    screen.getByRole("button", { name: "Reload and retry" }),
  );
  await screen.findByRole("heading", { name: "Environment inventory" });
  await userEvent.click(
    screen.getByRole("button", { name: "New environment" }),
  );
  await userEvent.type(screen.getByLabelText("Environment code"), "QA");
  await userEvent.type(screen.getByLabelText("Environment name"), "QA");
  await userEvent.type(
    screen.getByLabelText("Application UUIDs (comma-separated)"),
    "app",
  );
  await userEvent.clear(screen.getByLabelText("Maintenance windows (JSON)"));
  await userEvent.type(
    screen.getByLabelText("Maintenance windows (JSON)"),
    "bad",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save environment" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("valid JSON");
  expect(client.write).not.toHaveBeenCalled();
});
it("shows filtered empty inventory without fabricated healthy values", async () => {
  client.read.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    kpis: { healthy: 0, unavailable: 0, capacity: 0, activeUsers: 0 },
  });
  mount("/environments?q=missing");
  await screen.findByText(/No environments match/);
  expect(screen.getByLabelText("Search environments")).toHaveValue("missing");
  expect(client.read).toHaveBeenCalledWith(
    "/environments",
    { q: "missing" },
    expect.any(AbortSignal),
  );
});

it("inventory column and density controls change visible cells without leaking UI filters to API", async () => {
  mount("/environments?density=compact&columns=Environment,Health");
  await screen.findByRole("heading", { name: "Environment inventory" });
  expect(screen.getByRole("columnheader", { name: "Health" })).toBeInTheDocument();
  expect(screen.queryByRole("columnheader", { name: "Owner" })).not.toBeInTheDocument();
  expect(screen.getByRole("table")).toHaveClass("compact");
  await userEvent.click(screen.getByRole("checkbox", { name: "Owner" }));
  await screen.findByRole("columnheader", { name: "Owner" });
  expect(client.read).toHaveBeenCalledWith("/environments", {}, expect.any(AbortSignal));
});
it("reservation pagination and filters restore from URL independently of inventory paging", async () => {
  client.read.mockImplementation(async (path, filters) => path === "/environments" ? { items: [row], total: 1, page: 1, pageSize: 20, kpis: {} } : path === "/reservations" ? { items: [], total: 40, page: Number(filters.page ?? 1), pageSize: 10 } : row);
  mount("/environments?id=env&reservationPage=2&reservationPageSize=10&reservationStatus=Reserved");
  await screen.findByText("Reservation page 2 · 40 reservations");
  expect(client.read).toHaveBeenCalledWith("/reservations", { environmentId: "env", page: "2", pageSize: "10", status: "Reserved" }, expect.any(AbortSignal));
  expect(client.read).toHaveBeenCalledWith("/environments", {}, expect.any(AbortSignal));
  await userEvent.click(screen.getByRole("button", { name: "Next reservations" }));
  await screen.findByText("Reservation page 3 · 40 reservations");
  await userEvent.selectOptions(screen.getByLabelText("Reservation status filter"), "Cancelled");
  await screen.findByText("Reservation page 1 · 40 reservations");
  expect(client.read).toHaveBeenLastCalledWith("/reservations", { environmentId: "env", pageSize: "10", status: "Cancelled" }, expect.any(AbortSignal));
});
