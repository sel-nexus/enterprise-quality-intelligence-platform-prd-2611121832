/** Verify user-visible integration configuration, sync history, errors and own notification actions. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import IntegrationsPage from "./IntegrationsPage";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original()),
  list: vi.fn(),
  detail: vi.fn(),
  history: vi.fn(),
  configure: vi.fn(),
  sync: vi.fn(),
  notifications: vi.fn(),
  readState: vi.fn(),
  preferences: vi.fn(),
  savePreferences: vi.fn(),
}));
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({
    session: {
      user: { id: "user", name: "Alex", role: "Platform Administrator" },
      permissions: [
        { resource: "integrations", permission: "Configure" },
        { resource: "integrations", permission: "Execute" },
      ],
      scopes: [],
    },
    loading: false,
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));
const row = {
  id: "integration",
  name: "Workday",
  systemType: "Capacity",
  ownerId: "user",
  owner: { name: "Alex" },
  connectionStatus: "Ready",
  syncFrequency: "OnDemand",
  authenticationMethod: "None",
  dataObjects: ["Capacity Snapshots"],
  retryLimit: 2,
  retryDelayMs: 1000,
  simulationScenario: "success",
  errorCount: 0,
  version: 1,
  auditLogs: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  client.list.mockResolvedValue({
    items: [row],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  client.detail.mockResolvedValue(row);
  client.history.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
  client.notifications.mockResolvedValue({
    items: [],
    unreadCount: 0,
    total: 0,
  });
  client.preferences.mockResolvedValue({
    channels: ["InApp"],
    triggers: ["Integration Sync Failure"],
    version: 1,
  });
  client.configure.mockResolvedValue({ ...row, version: 2 });
  client.sync.mockResolvedValue({
    jobId: "job",
    status: "Queued",
    simulated: true,
  });
  client.savePreferences.mockResolvedValue({
    channels: ["InApp", "Email"],
    triggers: ["Integration Sync Failure"],
    version: 2,
  });
});
/** Render through the established router rather than replacing navigation with component state. */
function page(path = "/integrations") {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <IntegrationsPage />
    </MemoryRouter>,
  );
}
it("loads catalog, selects detail, saves config and clicks real client sync", async () => {
  page();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Workday" }));
  await screen.findByRole("heading", {
    name: "Workday configuration and history",
  });
  await user.selectOptions(screen.getByLabelText("Sync frequency"), "Daily");
  await user.click(screen.getByRole("button", { name: "Save configuration" }));
  await screen.findByText("Simulation configuration saved");
  expect(client.configure).toHaveBeenCalledWith(
    "integration",
    expect.objectContaining({ version: 1, syncFrequency: "Daily" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Sync simulated connection" }),
  );
  await screen.findByText("Simulated sync queued");
  expect(client.sync).toHaveBeenCalledWith("integration", 1);
});
it("shows failed attempt history, output and retry action", async () => {
  client.detail.mockResolvedValue({ ...row, connectionStatus: "Failed" });
  client.history.mockResolvedValue({
    items: [
      {
        id: "attempt",
        status: "Failed",
        attempt: 1,
        error: "Simulated unavailable",
        output: { simulated: true, records: 0 },
        snapshots: [],
      },
    ],
    total: 1,
  });
  page("/integrations?id=integration");
  await screen.findByText("Simulated unavailable");
  await userEvent.click(
    screen.getByRole("button", { name: "Retry failed sync" }),
  );
  expect(client.sync).toHaveBeenCalledWith("integration", 1);
});
it("retains conflict draft and exposes reload recovery", async () => {
  client.configure.mockRejectedValue(
    Object.assign(new Error("Conflict"), { status: 409 }),
  );
  page("/integrations?id=integration");
  await screen.findByLabelText("Retry limit");
  await userEvent.selectOptions(
    screen.getByLabelText("Sync frequency"),
    "Weekly",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save configuration" }),
  );
  await screen.findByText(/Configuration changed/);
  expect(screen.getByLabelText("Sync frequency")).toHaveValue("Weekly");
});
it("saves personal preferences and marks own alert read with persisted version", async () => {
  client.notifications.mockResolvedValue({
    items: [
      {
        id: "n",
        trigger: "Integration Sync Failure",
        channel: "InApp",
        deliveryStatus: "Available",
        version: 1,
        readAt: null,
      },
    ],
    unreadCount: 1,
    total: 1,
  });
  page();
  await userEvent.click(await screen.findByLabelText("Email"));
  await userEvent.click(
    screen.getByRole("button", { name: "Save notification preferences" }),
  );
  await screen.findByText("Notification preferences saved");
  expect(client.savePreferences).toHaveBeenCalledWith({
    version: 1,
    channels: ["InApp", "Email"],
    triggers: ["Integration Sync Failure"],
  });
  await userEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await waitFor(() =>
    expect(client.readState).toHaveBeenCalledWith({
      id: "n",
      version: 1,
      read: true,
    }),
  );
  expect(
    screen.getByRole("link", { name: "Notifications, 1 unread" }),
  ).toBeInTheDocument();
});
it("renders empty, loading and retryable errors without fabricated rows", async () => {
  client.list.mockRejectedValue(new Error("Catalog unavailable"));
  page();
  await screen.findByText("Catalog unavailable");
  client.list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  await userEvent.click(
    screen.getByRole("button", { name: "Reload integrations" }),
  );
  await screen.findByText(/No matching integrations/);
});

it("offers only allowlisted trigger checkboxes and URL-backed catalog/history sorting", async () => {
  page("/integrations?id=integration&page=3&sort=errorCount&direction=desc");
  await screen.findByLabelText("Sort history");
  expect(screen.getByLabelText("Sort integrations")).toHaveValue("errorCount");
  expect(screen.getByLabelText("Sort direction")).toHaveValue("desc");
  expect(
    screen.queryByRole("textbox", { name: /Enabled triggers/ }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByLabelText("Release Ready"));
  await userEvent.click(
    screen.getByRole("button", { name: "Save notification preferences" }),
  );
  expect(client.savePreferences).toHaveBeenCalledWith(
    expect.objectContaining({
      triggers: ["Integration Sync Failure", "Release Ready"],
    }),
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Sort integrations"),
    "lastSync",
  );
  await waitFor(() =>
    expect(client.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: "lastSync", direction: "desc" }),
    ),
  );
  expect(client.list.mock.calls.at(-1)[0]).not.toHaveProperty("page");
  await userEvent.selectOptions(
    screen.getByLabelText("Sort history"),
    "status",
  );
  await waitFor(() =>
    expect(client.history).toHaveBeenLastCalledWith(
      "integration",
      expect.objectContaining({ sort: "status", direction: "desc" }),
    ),
  );
});
it("preserves preference selections on conflict and surfaces read denial", async () => {
  client.savePreferences.mockRejectedValue(
    Object.assign(new Error("stale"), { status: 409 }),
  );
  client.readState.mockRejectedValue(new Error("Notification not found"));
  client.notifications.mockResolvedValue({
    items: [
      { id: "n", version: 1, trigger: "Release Ready", channel: "InApp" },
    ],
    unreadCount: 1,
  });
  page();
  await userEvent.click(await screen.findByLabelText("Slack"));
  await userEvent.click(
    screen.getByRole("button", { name: "Save notification preferences" }),
  );
  await screen.findByText(/Preferences changed/);
  expect(screen.getByLabelText("Slack")).toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "Mark read" }));
  await screen.findByText("Notification not found");
});

it("surfaces associated validation errors without discarding configuration input", async () => {
  client.configure.mockRejectedValue(
    Object.assign(new Error("Check the submitted fields."), {
      status: 422,
      fields: { ownerId: ["Invalid UUID"] },
    }),
  );
  page("/integrations?id=integration");
  await screen.findByLabelText("Sync frequency");
  await userEvent.click(
    screen.getByRole("button", { name: "Save configuration" }),
  );
  await screen.findByText("ownerId: Invalid UUID");
  const owner = screen.getAllByLabelText("Owner UUID")[1];
  expect(owner).toHaveAttribute("aria-invalid", "true");
  expect(owner).toHaveValue("user");
});
it("keeps notification sorting and channel selection in the URL-backed query", async () => {
  page("/integrations?notificationsort=trigger&notificationdirection=asc");
  await screen.findByLabelText("Notification channel");
  await waitFor(() =>
    expect(client.notifications).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "trigger", direction: "asc" }),
    ),
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Notification channel"),
    "Email",
  );
  await waitFor(() =>
    expect(client.notifications).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: "Email" }),
    ),
  );
  expect(client.list.mock.calls.at(-1)[0]).not.toHaveProperty(
    "notificationchannel",
  );
});
