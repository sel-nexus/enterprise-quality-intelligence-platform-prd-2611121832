/** Exercise category, format, queue, status, download and recovery interactions. */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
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
function mount() {
  render(
    <MemoryRouter>
      <ReportsPage />
    </MemoryRouter>,
  );
}
describe("reporting interactions", () => {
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
