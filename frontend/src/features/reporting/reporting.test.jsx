/** Exercise category, format, queue, status, download and recovery interactions. */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import ReportsPage from "./ReportsPage";
import * as client from "./client";
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({ session: { user: { id: "user" } }, loading: false }),
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
vi.mock("./client", async (original) => ({
  ...(await original()),
  reports: vi.fn(),
  submit: vi.fn(),
  status: vi.fn(),
  download: vi.fn(),
}));
const report = {
  category: "demand-capacity",
  items: [
    { id: "row", initiativeName: "Persisted initiative", estimatedFte: "3.50" },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
  canExport: true,
  sensitivity: "Confidential",
  watermark: "MASKED EXPORT",
  provenance: "Persisted EQIP source",
  generatedAt: "2026-01-01",
};
beforeEach(() => {
  vi.clearAllMocks();
  client.reports.mockResolvedValue(report);
  client.submit.mockResolvedValue({
    id: "job",
    status: "Queued",
    attempts: 0,
    sensitivity: "Confidential",
    filename: "eqip-report.csv",
  });
  client.status.mockResolvedValue({
    id: "job",
    status: "Completed",
    attempts: 1,
    checksum: "checksum",
    filename: "eqip-report.csv",
  });
  client.download.mockResolvedValue();
});
/** Expose the router URL so filter tests verify shareable state. */
function ReportLocation() {
  const location = useLocation();
  return (
    <pre aria-label="Report URL">
      {location.pathname + location.search}
    </pre>
  );
}
function mount(entry = "/reports") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <ReportsPage />
      <ReportLocation />
    </MemoryRouter>,
  );
}
describe("reporting interactions", () => {
  it("selects and clears inventory source in the URL while preserving scope and dates", async () => {
    const user = userEvent.setup();
    const preserved = {
      segmentId: "segment",
      applicationId: "application",
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-12-02T00:00:00.000Z",
      pageSize: "20",
    };
    mount(
      `/reports?category=demand-capacity&format=csv&page=3&${new URLSearchParams(preserved)}`,
    );
    await screen.findByText("Persisted initiative");
    const source = screen.getByRole("combobox", { name: "Inventory source" });
    expect(source).toHaveValue("");
    for (const inventoryKind of ["demand", "capacity", ""]) {
      await user.selectOptions(source, inventoryKind);
      const expectedFilters = inventoryKind
        ? { ...preserved, inventoryKind }
        : preserved;
      await waitFor(() =>
        expect(client.reports).toHaveBeenLastCalledWith(
          "demand-capacity",
          expectedFilters,
          expect.any(AbortSignal),
        ),
      );
      const url = new URL(
        screen.getByLabelText("Report URL").textContent,
        "https://eqip.example",
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        category: "demand-capacity",
        format: "csv",
        ...expectedFilters,
      });
      expect(source).toHaveValue(inventoryKind);
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Queue export" }),
      ).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Queue export" }));
    expect(client.submit).toHaveBeenCalledWith({
      category: "demand-capacity",
      format: "csv",
      filters: preserved,
    });
  });
  it("restores inventory source from a URL and clears it when category changes", async () => {
    const user = userEvent.setup();
    mount(
      "/reports?category=demand-capacity&inventoryKind=demand&metricPage=2&q=initiative&status=New&automationStatus=Manual&page=3&segmentId=segment&format=csv",
    );
    await screen.findByText("Persisted initiative");
    expect(
      screen.getByRole("combobox", { name: "Inventory source" }),
    ).toHaveValue("demand");
    await user.selectOptions(
      screen.getByLabelText("Report category"),
      "application",
    );
    await waitFor(() =>
      expect(client.reports).toHaveBeenLastCalledWith(
        "application",
        { segmentId: "segment" },
        expect.any(AbortSignal),
      ),
    );
    expect(
      screen.queryByRole("combobox", { name: "Inventory source" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Report URL")).toHaveTextContent(
      "/reports?category=application&segmentId=segment&format=csv",
    );
    await user.selectOptions(
      screen.getByLabelText("Report category"),
      "demand-capacity",
    );
    expect(
      screen.getByRole("combobox", { name: "Inventory source" }),
    ).toHaveValue("");
  });
  it("renders real client rows and changes category/format before queue/status/download", async () => {
    const user = userEvent.setup();
    mount();
    expect(await screen.findByText("Persisted initiative")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByLabelText("Report category"),
      "application",
    );
    await waitFor(() =>
      expect(client.reports.mock.calls.at(-1)[0]).toBe("application"),
    );
    await user.selectOptions(screen.getByLabelText("Output format"), "csv");
    await user.click(screen.getByRole("button", { name: "Queue export" }));
    expect(
      await screen.findByText("Export queued on the server."),
    ).toBeInTheDocument();
    expect(client.submit).toHaveBeenCalledWith({
      category: "application",
      format: "csv",
      filters: {},
    });
    await user.click(
      screen.getByRole("button", { name: "Refresh export status" }),
    );
    expect(await screen.findByText("SHA-256: checksum")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download export" }));
    expect(
      await screen.findByText("Download received from the server."),
    ).toBeInTheDocument();
  });
  it("labels simulated handoff and never enables exports without permission", async () => {
    const user = userEvent.setup();
    client.reports.mockResolvedValue({ ...report, canExport: false });
    mount();
    await screen.findByText("Persisted initiative");
    expect(screen.getByRole("button", { name: "Queue export" })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Output format"), "powerbi");
    expect(screen.getByText(/No live Power BI exchange/)).toBeInTheDocument();
  });
  it("shows load/empty/error and reload recovers", async () => {
    const user = userEvent.setup();
    client.reports.mockRejectedValueOnce(new Error("Report unavailable"));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Report unavailable",
    );
    client.reports.mockResolvedValue({ ...report, items: [], total: 0 });
    await user.click(screen.getByRole("button", { name: "Reload report" }));
    expect(
      await screen.findByText("No source records match the selected filters."),
    ).toBeInTheDocument();
  });
  it("does not claim queue success or download success on failures", async () => {
    const user = userEvent.setup();
    client.submit.mockRejectedValueOnce(new Error("Export denied"));
    mount();
    await screen.findByText("Persisted initiative");
    await user.click(screen.getByRole("button", { name: "Queue export" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Export denied");
    await user.click(screen.getByRole("button", { name: "Queue export" }));
    await screen.findByText("Export queued on the server.");
    await user.click(
      screen.getByRole("button", { name: "Refresh export status" }),
    );
    client.download.mockRejectedValueOnce(new Error("Grant revoked"));
    await user.click(screen.getByRole("button", { name: "Download export" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Grant revoked");
    expect(
      screen.queryByText("Download received from the server."),
    ).not.toBeInTheDocument();
  });
  it("shows loading while request is pending", () => {
    client.reports.mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.getByRole("status")).toHaveTextContent("Loading report");
    expect(screen.getByRole("button", { name: "Queue export" })).toBeDisabled();
  });
  it("preserves demand inventory dates for export only after server permission resolves", async () => {
    const user = userEvent.setup();
    const filters = {
      inventoryKind: "demand",
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-12-02T00:00:00.000Z",
    };
    let resolveReport;
    client.reports.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveReport = resolve;
      }),
    );
    mount(
      `/reports?category=demand-capacity&format=csv&${new URLSearchParams(filters)}`,
    );
    const queue = screen.getByRole("button", { name: "Queue export" });
    expect(queue).toBeDisabled();
    expect(client.reports).toHaveBeenCalledWith(
      "demand-capacity",
      filters,
      expect.any(AbortSignal),
    );
    resolveReport(report);
    await waitFor(() => expect(queue).toBeEnabled());
    expect(screen.getByText("Source selection: demand")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Demand inventory dates select requestedDate; until is inclusive/,
      ),
    ).toBeInTheDocument();
    await user.click(queue);
    await screen.findByText("Export queued on the server.");
    expect(client.submit).toHaveBeenCalledWith({
      category: "demand-capacity",
      format: "csv",
      filters,
    });
    client.reports.mockResolvedValue({ ...report, canExport: false });
    await user.click(screen.getByRole("button", { name: "Reload report" }));
    await screen.findByText("Export permission is required for this scope.");
    expect(queue).toBeDisabled();
    await user.click(queue);
    expect(client.submit).toHaveBeenCalledTimes(1);
  });
});

it("shows partial metric provenance and navigates the next metric cohort page", async () => {
  client.reports.mockResolvedValue({
    ...report,
    metricCoverage: {
      page: 1,
      pageSize: 5,
      totalApplications: 51,
      computedApplications: 5,
      complete: false,
      reason:
        "Paginated per-application metrics; not a complete cohort aggregate",
    },
  });
  mount();
  expect(await screen.findByText(/Metrics: 5 of 51/)).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Next metric cohort page" }),
  );
  await waitFor(() =>
    expect(client.reports.mock.calls.at(-1)[1].metricPage).toBe("2"),
  );
});
