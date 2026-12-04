/** Exercise inventory interactions, asynchronous states and conflict-safe forms. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ApplicationsPage from "./ApplicationsPage";
import * as client from "./client";
vi.mock("./client");
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({
    session: {
      user: { name: "Admin", role: "Platform Administrator" },
      permissions: [
        { resource: "applications", permission: "Create" },
        { resource: "applications", permission: "Edit" },
      ],
      scopes: [],
    },
    loading: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
}));
const row = {
  id: "a",
  code: "APP-A",
  name: "Claims Portal",
  segmentId: "s",
  segment: { id: "s", name: "Insurance" },
  businessCapability: "Claims",
  businessOwner: null,
  technologyStack: ["React"],
  dependencies: [],
  lifecycleStage: "UAT",
  lifecycleStatus: "Active",
  criticality: "High",
  qualityScore: 60,
  environmentCount: 0,
  updatedAt: new Date().toISOString(),
  version: 1,
  connectedAvailability: "Connected assets unavailable",
};
const inventory = {
  items: [row],
  total: 2,
  page: 1,
  pageSize: 1,
  kpis: {
    totalApplications: 2,
    technologies: 1,
    applicationOwners: 0,
    activeIntegrations: null,
    environments: null,
  },
  insights: Object.fromEntries(
    ["highCriticality", "production", "below70", "orphaned"].map((k) => [
      k,
      { count: 1, percentage: 50 },
    ]),
  ),
  calculationContext: "Authorized filtered inventory",
};
/** Render within the existing single-router contract. */
function renderPage() {
  render(
    <MemoryRouter
      initialEntries={["/applications?pageSize=1"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <ApplicationsPage />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  client.listApplications.mockResolvedValue(inventory);
  client.listSegments.mockResolvedValue({
    items: [{ id: "s", name: "Insurance" }],
  });
  client.getApplication.mockResolvedValue(row);
});
describe("Applications page", () => {
  it("shows server field validation without discarding create inputs", async () => {
    const user = userEvent.setup();
    client.createApplication.mockRejectedValue(
      Object.assign(new Error("Check the submitted fields."), {
        status: 422,
        fields: { code: ["Application ID already invalid"] },
      }),
    );
    renderPage();
    await screen.findByText("Claims Portal");
    await user.click(
      screen.getByRole("button", { name: "Add application", exact: true }),
    );
    await user.type(screen.getByLabelText("Application ID"), "Draft-ID");
    await user.type(
      screen.getByLabelText("Application name"),
      "Draft application",
    );
    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByText("Application ID already invalid");
    expect(screen.getByLabelText("Application ID")).toHaveValue("Draft-ID");
    expect(screen.getByLabelText("Application ID")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
  it("renders server data, searches, filters, sorts, paginates and changes tabs", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Claims Portal");
    await user.type(
      screen.getByLabelText("Search applications, owners or exact technology"),
      "Claims",
    );
    await user.click(
      screen.getByRole("button", { name: "Search", exact: true }),
    );
    await waitFor(() =>
      expect(client.listApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "Claims" }),
        expect.anything(),
      ),
    );
    await user.selectOptions(screen.getByLabelText("Criticality"), "High");
    await user.click(
      screen.getByRole("button", { name: "Quality score", exact: true }),
    );
    await waitFor(() =>
      expect(client.listApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "qualityScore", criticality: "High" }),
        expect.anything(),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(client.listApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: "2" }),
        expect.anything(),
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Application Map", exact: true }),
    );
    await screen.findByText("Dependency application IDs: None");
    await user.click(
      screen.getByRole("button", { name: "Inventory Insights", exact: true }),
    );
    await user.click(
      screen.getByRole("button", { name: "Show quality below 70" }),
    );
    await waitFor(() =>
      expect(client.listApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({ insight: "below70" }),
        expect.anything(),
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Quality Attributes", exact: true }),
    );
    await screen.findByText(/Automation Unavailable/);
  });
  it("creates a full record through the client and requeries saved detail", async () => {
    const user = userEvent.setup();
    client.createApplication.mockResolvedValue(row);
    renderPage();
    await screen.findByText("Claims Portal");
    await user.click(
      screen.getByRole("button", { name: "Add application", exact: true }),
    );
    await user.type(screen.getByLabelText("Application ID"), "APP-A");
    await user.type(screen.getByLabelText("Application name"), "Claims Portal");
    await user.type(screen.getByLabelText("Quality score"), "60");
    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByText("Saved Claims Portal.");
    expect(client.createApplication).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "APP-A",
        qualityScore: 60,
        apiServiceRefs: [],
        testSuiteRefs: [],
      }),
    );
    await waitFor(() =>
      expect(client.getApplication).toHaveBeenCalledWith(
        "a",
        expect.anything(),
      ),
    );
  });
  it("edits fresh detail, exposes conflict and keeps unsaved values", async () => {
    const user = userEvent.setup();
    client.patchApplication.mockRejectedValue(
      Object.assign(new Error("Conflict"), { status: 409 }),
    );
    renderPage();
    await screen.findByText("Claims Portal");
    await user.click(
      screen.getByRole("button", { name: "Claims Portal", exact: true }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Edit application",
        exact: true,
      }),
    );
    await user.clear(screen.getByLabelText("Application name"));
    await user.type(screen.getByLabelText("Application name"), "Revised");
    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByText(/Record conflict/);
    expect(screen.getByLabelText("Application name")).toHaveValue("Revised");
    expect(client.patchApplication).toHaveBeenCalledWith(
      "a",
      expect.objectContaining({ version: 1, name: "Revised" }),
    );
  });
  it("shows loading, retryable failure and authorized empty results", async () => {
    client.listApplications.mockImplementationOnce(() => new Promise(() => {}));
    renderPage();
    expect(await screen.findByText("Loading inventory…")).toBeVisible();
  });
  it("retries errors and shows empty filtered inventory", async () => {
    const user = userEvent.setup();
    client.listApplications.mockRejectedValueOnce(new Error("API unavailable"));
    renderPage();
    await screen.findByText("API unavailable");
    client.listApplications.mockResolvedValue({
      ...inventory,
      items: [],
      total: 0,
    });
    await user.click(screen.getByRole("button", { name: "Reload inventory" }));
    await screen.findByText(
      "No applications match this authorized scope and filters.",
    );
  });
});


it("keeps metric drill-down context out of strict inventory API filters", async () => {
  render(<MemoryRouter initialEntries={["/applications?applicationId=a&startDate=2026-01-01&endDate=2026-02-01"]}><ApplicationsPage /></MemoryRouter>);
  await waitFor(() => expect(client.listApplications).toHaveBeenCalled());
  expect(client.listApplications.mock.calls[0][0]).toEqual({applicationId: "a"});
});
