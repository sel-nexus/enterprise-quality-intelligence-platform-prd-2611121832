/** Present scoped report pages and governed export actions using the inherited Vital Integrity shell. */
import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import * as client from "./client";
/** Keep category, filters and pages shareable; expose all async error/loading/empty states. */
export default function ReportsPage() {
  const { session, loading: restoring } = useSession();
  const [params, setParams] = useSearchParams();
  const category = params.get("category") ?? "demand-capacity";
  const format = params.get("format") ?? "xlsx";
  const [data, setData] = useState(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [job, setJob] = useState(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [revision, setRevision] = useState(0);
  const filters = Object.fromEntries(
    [
      "inventoryKind",
      "metricPage",
      "q",
      "status",
      "automationStatus",
      "segmentId",
      "applicationId",
      "from",
      "to",
      "page",
      "pageSize",
    ]
      .filter((k) => params.has(k))
      .map((k) => [k, params.get(k)]),
  );
  /** Change a navigable filter without retaining a stale page. */
  function filter(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "category") {
      next.delete("inventoryKind");
      next.delete("metricPage");
      next.delete("q");
      next.delete("status");
      next.delete("automationStatus");
    }
    setParams(next);
  }
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setError("");
    client
      .reports(category, filters, controller.signal)
      .then(setData)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [session?.user.id, params.toString(), revision]);
  /** Execute an action and retain failures rather than claiming a download succeeded. */
  async function action(work) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!job || !["Queued", "Running"].includes(job.status)) return;
    let active = true;
    const timer = setInterval(
      () =>
        client
          .status(job.id)
          .then((x) => {
            if (active) setJob(x);
          })
          .catch((e) => {
            if (active) {
              setError(e.message);
              clearInterval(timer);
            }
          }),
      1500,
    );
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [job?.id, job?.status]);
  if (restoring)
    return (
      <main id="main" className="page" role="status">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const columns = [
    ...new Set((data?.items ?? []).flatMap((x) => Object.keys(x))),
  ];
  return (
    <Shell>
      <main id="main" className="page stack">
        <header>
          <h1>Controlled reports</h1>
          <p>Authorized source records, labeled and masked before sharing.</p>
        </header>
        <section className="card stack" aria-label="Report filters">
          <label>
            Report category
            <select
              value={category}
              onChange={(e) => filter("category", e.target.value)}
            >
              {client.categories.map((c) => (
                <option key={c} value={c}>
                  {c.replaceAll("-", " ")}
                </option>
              ))}
            </select>
          </label>
          {category === "demand-capacity" && (
            <label>
              Inventory source
              <select
                value={filters.inventoryKind ?? ""}
                onChange={(e) => filter("inventoryKind", e.target.value)}
              >
                <option value="">All demand and capacity</option>
                <option value="demand">Demand</option>
                <option value="capacity">Capacity</option>
              </select>
            </label>
          )}
          <label>
            Report from (UTC)
            <input
              type="datetime-local"
              value={filters.from?.slice(0, 16) ?? ""}
              onChange={(e) =>
                filter(
                  "from",
                  e.target.value
                    ? new Date(e.target.value + "Z").toISOString()
                    : "",
                )
              }
            />
          </label>
          <label>
            Report until (UTC, exclusive)
            <input
              type="datetime-local"
              value={filters.to?.slice(0, 16) ?? ""}
              onChange={(e) =>
                filter(
                  "to",
                  e.target.value
                    ? new Date(e.target.value + "Z").toISOString()
                    : "",
                )
              }
            />
          </label>
          <label>
            Output format
            <select
              value={format}
              onChange={(e) => filter("format", e.target.value)}
            >
              {[
                ["xlsx", "Excel XLSX"],
                ["csv", "CSV"],
                ["pdf", "PDF"],
                ["pptx", "PowerPoint PPTX"],
                ["powerbi", "Power BI — simulated JSON handoff"],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {format === "powerbi" && (
            <p>
              No live Power BI exchange occurs. Download a labeled JSON handoff.
            </p>
          )}
          <Button
            busy={busy}
            disabled={busy || loading || !data?.canExport}
            onClick={() =>
              action(async () => {
                setJob(await client.submit({ category, format, filters }));
                setNotice("Export queued on the server.");
              })
            }
          >
            Queue export
          </Button>
          {data && !data.canExport && (
            <p>Export permission is required for this scope.</p>
          )}
          <Button variant="secondary" onClick={() => setRevision((x) => x + 1)}>
            Reload report
          </Button>
        </section>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {loading && <p role="status">Loading report…</p>}
        {job && (
          <section className="card stack" aria-label="Export status">
            <h2>Export status</h2>
            <p role="status">
              {job.status} · attempt {job.attempts}
            </p>
            <p>{job.sensitivity}</p>
            {job.lastError && <p role="alert">{job.lastError}</p>}
            <p>
              {job.checksum
                ? `SHA-256: ${job.checksum}`
                : "File not generated yet."}
            </p>
            <Button
              variant="secondary"
              busy={busy}
              onClick={() =>
                action(async () => setJob(await client.status(job.id)))
              }
            >
              Refresh export status
            </Button>
            <Button
              disabled={busy || job.status !== "Completed"}
              onClick={() =>
                action(async () => {
                  await client.download(job);
                  setNotice("Download received from the server.");
                })
              }
            >
              Download export
            </Button>
            {job.status === "Failed" && (
              <p>
                Correct the cause and queue a new export. Transient failures
                retry automatically.
              </p>
            )}
          </section>
        )}
        {data && (
          <section className="card stack" aria-label="Report source data">
            <h2>{category.replaceAll("-", " ")} report</h2>
            <p>{data.sensitivity}</p>
            <p>{data.watermark}</p>
            <p>{data.provenance}</p>
            {filters.inventoryKind && (
              <p>Source selection: {filters.inventoryKind}</p>
            )}
            {category === "ai-impact" && (
              <p>
                AI metrics use current UTC seven-day/today windows. Requested
                dates filter source rows only, not AI review metrics.
              </p>
            )}
            {filters.inventoryKind === "demand" && (
              <p>
                Demand inventory dates select requestedDate; until is inclusive.
              </p>
            )}
            {data.metricCoverage && (
              <p role="status">
                Metrics: {data.metricCoverage.computedApplications} of{" "}
                {data.metricCoverage.totalApplications} applications ·{" "}
                {data.metricCoverage.reason}
              </p>
            )}
            <Button
              variant="secondary"
              disabled={(data?.metricCoverage?.page ?? 1) <= 1}
              onClick={() =>
                filter("metricPage", String(data.metricCoverage.page - 1))
              }
            >
              Previous metric cohort page
            </Button>
            <Button
              variant="secondary"
              disabled={
                !data?.metricCoverage ||
                data.metricCoverage.page * data.metricCoverage.pageSize >=
                  data.metricCoverage.totalApplications
              }
              onClick={() =>
                filter("metricPage", String(data.metricCoverage.page + 1))
              }
            >
              Next metric cohort page
            </Button>
            <h3>Metrics, trends and scorecards</h3>
            <div className="overflow-x-auto">
              <table>
                <caption>
                  Scoped computed metrics; unavailable is not zero
                </caption>
                <thead>
                  <tr>
                    {[
                      "metric",
                      "value",
                      "unit",
                      "status",
                      "previous",
                      "delta",
                      "scorecard",
                      "formula",
                      "source",
                    ].map((k) => (
                      <th scope="col" key={k}>
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(data.metrics ?? []).map((m, i) => (
                    <tr key={i}>
                      {[
                        "metric",
                        "value",
                        "unit",
                        "status",
                        "previous",
                        "delta",
                        "scorecard",
                        "formula",
                        "source",
                      ].map((k) => (
                        <td key={k}>{m[k] ?? "Unavailable"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              {data.total} source rows · generated {data.generatedAt}
            </p>
            {!data.items.length ? (
              <p>No source records match the selected filters.</p>
            ) : (
              <div className="overflow-x-auto">
                <table>
                  <caption>Scoped report source records</caption>
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th key={c} scope="col">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row, i) => (
                      <tr key={row.id ?? i}>
                        {columns.map((c) => (
                          <td key={c}>{row[c] ?? ""}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Button
              variant="secondary"
              disabled={data.page <= 1}
              onClick={() => filter("page", String(data.page - 1))}
            >
              Previous report page
            </Button>
            <Button
              variant="secondary"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => filter("page", String(data.page + 1))}
            >
              Next report page
            </Button>
          </section>
        )}
      </main>
    </Shell>
  );
}
