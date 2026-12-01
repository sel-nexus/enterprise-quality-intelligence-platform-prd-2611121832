/** Present persisted HTH metrics, durable queue, build history and evidence triage. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { InventoryExport } from "../reporting/InventoryExport";
import { Button } from "../../components/Button";
import * as client from "./client";
/** Keep missing denominators visibly unavailable. */
function value(v) {
  return v == null
    ? "Unavailable"
    : typeof v === "number"
      ? Number(v.toFixed(1))
      : v;
}
/** Render reusable labeled bounded form controls. */
function Field({ name, children }) {
  return (
    <label className="field">
      {name}
      {children}
    </label>
  );
}
Field.propTypes = {
  name: PropTypes.string.isRequired,
  children: PropTypes.node.isRequired,
};
/** Plot measured values with gaps for unavailable denominators and a text alternative. */
function Sparkline({ label, series }) {
  const known = series.filter((x) => x != null);
  const max = Math.max(1, ...known);
  return (
    <figure>
      <svg
        role="img"
        aria-label={label}
        viewBox="0 0 140 40"
        width="140"
        height="40"
      >
        {series.map((v, i) =>
          v == null ? null : (
            <circle
              key={i}
              cx={5 + i * 21}
              cy={35 - (30 * v) / max}
              r="2"
              fill="currentColor"
            />
          ),
        )}
        {series
          .slice(1)
          .map((v, i) =>
            v == null || series[i] == null ? null : (
              <line
                key={i}
                x1={5 + i * 21}
                y1={35 - (30 * series[i]) / max}
                x2={5 + (i + 1) * 21}
                y2={35 - (30 * v) / max}
                stroke="currentColor"
              />
            ),
          )}
      </svg>
      <figcaption>
        {label}: {series.map(value).join(", ")}
      </figcaption>
    </figure>
  );
}
Sparkline.propTypes = {
  label: PropTypes.string.isRequired,
  series: PropTypes.array.isRequired,
};
/** Compare scoped counts with labeled bars rather than color-only meaning. */
function CountChart({ label, counts }) {
  const max = Math.max(1, ...Object.values(counts));
  return (
    <figure>
      <figcaption>{label}</figcaption>
      {Object.entries(counts).map(([name, n]) => (
        <div key={name}>
          <span>
            {name}: {n}{" "}
          </span>
          <meter min="0" max={max} value={n} aria-label={`${label} ${name}`} />
        </div>
      ))}
    </figure>
  );
}
CountChart.propTypes = {
  label: PropTypes.string.isRequired,
  counts: PropTypes.object.isRequired,
};
/** Show measured category shares with a text legend and no invented denominator. */
function ShareChart({ label, counts }) {
  const total = Object.values(counts).reduce((n, v) => n + v, 0);
  let offset = 0;
  return (
    <figure>
      <figcaption>{label}</figcaption>
      {total > 0 ? (
        <svg
          role="img"
          aria-label={label}
          viewBox="0 0 100 100"
          width="140"
          height="140"
        >
          {Object.entries(counts).map(([name, n], i) => {
            const share = (100 * n) / total;
            const start = offset;
            offset += share;
            return (
              <circle
                key={name}
                cx="50"
                cy="50"
                r="35"
                fill="none"
                stroke="currentColor"
                strokeWidth="14"
                opacity={1 - i * 0.12}
                pathLength="100"
                strokeDasharray={`${share} ${100 - share}`}
                strokeDashoffset={-start}
                transform="rotate(-90 50 50)"
              />
            );
          })}
        </svg>
      ) : (
        <p>No records available for this distribution.</p>
      )}
      <ul>
        {Object.entries(counts).map(([name, n]) => (
          <li key={name}>
            {name}: {n} ({total ? value((100 * n) / total) : "Unavailable"}%)
          </li>
        ))}
      </ul>
    </figure>
  );
}
ShareChart.propTypes = {
  label: PropTypes.string.isRequired,
  counts: PropTypes.object.isRequired,
};

/** Render actual last-25-build outcomes with a textual table alternative. */
function Builds({ items }) {
  const [params] = useSearchParams();
  return (
    <section className="card">
      <h2>Build history · last 25 builds</h2>
      {!items.length ? (
        <p>Run information unavailable.</p>
      ) : (
        <>
          <div className="execution-builds" aria-hidden="true">
            {items
              .slice()
              .reverse()
              .map((b) => (
                <div
                  key={b.id}
                  title={`Build ${b.buildNumber}: ${b.passed} passed, ${b.failed} failed, ${b.other} other`}
                >
                  <span
                    className="build-passed"
                    style={{ height: `${b.passed * 12 + 2}px` }}
                  />
                  <span
                    className="build-failed"
                    style={{ height: `${b.failed * 12}px` }}
                  />
                  <span
                    className="build-other"
                    style={{ height: `${b.other * 12}px` }}
                  />
                  <small>{b.buildNumber}</small>
                </div>
              ))}
          </div>
          <table>
            <caption>Persisted build outcomes</caption>
            <thead>
              <tr>
                {["Build", "Passed", "Failed", "Other"].map((x) => (
                  <th scope="col" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link
                      to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: b.id })}`}
                    >
                      {b.buildNumber}
                    </Link>
                  </td>
                  <td>{b.passed}</td>
                  <td>{b.failed}</td>
                  <td>{b.other}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
Builds.propTypes = { items: PropTypes.array.isRequired };
/** Edit result analysis and attach safe evidence through versioned API operations. */
function Results({ run, busy, action }) {
  const [params, setParams] = useSearchParams();
  const search = params.get("resultQ") ?? "";
  const status = params.get("resultStatus") ?? "";
  const analysis = params.get("resultAnalysis") ?? "";
  const automation = params.get("resultAutomation") ?? "";
  const flaky = params.get("resultFlaky") ?? "";
  const sort = params.get("resultSort") ?? "testKey";
  const update = (key, v) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (v) next.set(key, v);
      else next.delete(key);
      return next;
    });
  const setSearch = (v) => update("resultQ", v);
  const setStatus = (v) => update("resultStatus", v);

  const compact = params.get("resultDensity") === "compact";
  const columnNames = [
    "Test Key",
    "Test Summary",
    "Test Status",
    "Analysis",
    "History",
    "Report",
    "Error Description",
    "Actions",
  ];
  const savedColumns = params.get("resultColumns");
  const columns =
    savedColumns == null || savedColumns === "all"
      ? columnNames
      : savedColumns === "core"
        ? columnNames.filter(
            (x) => !["History", "Report", "Error Description"].includes(x),
          )
        : savedColumns.split(",").filter((x) => columnNames.includes(x));
  const visible = (name) => columns.includes(name);
  const setCompact = (v) =>
    update("resultDensity", v ? "compact" : "comfortable");
  const setColumn = (name, checked) => {
    const next = columnNames.filter((x) => (x === name ? checked : visible(x)));
    update("resultColumns", next.length ? next.join(",") : "none");
  };
  const [selected, setSelected] = useState("");
  const [notes, setNotes] = useState("");
  const [defectId, setDefectId] = useState("");
  return (
    <section className="card">
      <h2>Test results</h2>
      <div className="repository-toolbar">
        <Field name="Search results">
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <Field name="Filter test status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {["PASSED", "FAILED", "ERROR", "NOT_EXECUTED"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
        {[
          [
            "Filter analysis",
            "resultAnalysis",
            analysis,
            ["Not Started", "In Progress", "Root-caused"],
          ],
          [
            "Filter automation",
            "resultAutomation",
            automation,
            ["Automated", "Manual", "NotRequired", "NotFeasible"],
          ],
          ["Filter flaky", "resultFlaky", flaky, ["true", "false"]],
          [
            "Sort results",
            "resultSort",
            sort,
            ["testKey", "testSummary", "status", "analysis"],
          ],
        ].map(([label, key, v, options]) => (
          <Field key={key} name={label}>
            <select value={v} onChange={(e) => update(key, e.target.value)}>
              <option value="">All</option>
              {options.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
        ))}
        <details>
          <summary>Columns</summary>
          <fieldset>
            <legend>Visible result columns</legend>
            {columnNames.map((name) => (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={visible(name)}
                  onChange={(e) => setColumn(name, e.target.checked)}
                />
                {name}
              </label>
            ))}
          </fieldset>
        </details>
        <Button variant="secondary" onClick={() => setCompact(!compact)}>
          Density: {compact ? "compact" : "comfortable"}
        </Button>
      </div>
      <p className="muted">
        Export unavailable until controlled reporting. External reports are
        simulated references.
      </p>
      <div className={`repository-table ${compact ? "compact" : ""}`}>
        <table>
          <thead>
            <tr>
              {columnNames.filter(visible).map((x) => (
                <th scope="col" key={x}>
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {run.results
              .filter(
                (r) =>
                  (!status || r.status === status) &&
                  (!analysis || r.analysis === analysis) &&
                  (!automation || r.automationStatus === automation) &&
                  (!flaky || String(r.flaky) === flaky) &&
                  `${r.testKey} ${r.testSummary}`
                    .toLowerCase()
                    .includes(search.toLowerCase()),
              )
              .sort((a, b) => String(a[sort]).localeCompare(String(b[sort])))
              .map((r) => (
                <tr key={r.id}>
                  {visible("Test Key") && (
                    <td>
                      {r.testLink ? (
                        <a href={r.testLink} target="_blank" rel="noreferrer">
                          {r.testKey}
                        </a>
                      ) : (
                        r.testKey
                      )}
                    </td>
                  )}
                  {visible("Test Summary") && <td>{r.testSummary}</td>}
                  {visible("Test Status") && <td>{r.status}</td>}
                  {visible("Analysis") && <td>{r.analysis}</td>}
                  {visible("History") && (
                    <td>
                      {run.resultHistory
                        ?.filter((h) => h.testId === r.testId)
                        .map((h) => (
                          <Link
                            key={h.id}
                            to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: h.executionId })}`}
                          >
                            {h.status}{" "}
                          </Link>
                        ))}
                    </td>
                  )}
                  {visible("Report") && (
                    <td>
                      {r.report && (
                        <a href={r.report} target="_blank" rel="noreferrer">
                          Simulated report
                        </a>
                      )}
                    </td>
                  )}
                  {visible("Error Description") && (
                    <td>{r.errorDescription ?? "None"}</td>
                  )}
                  {visible("Actions") && (
                    <td>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSelected(r.id);
                          setNotes(r.analysisNotes ?? "");
                          setDefectId(r.defectId ?? "");
                        }}
                      >
                        Select {r.testKey}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {!columns.length && (
        <p>No columns selected. Choose columns above to show results.</p>
      )}
      {!run.results.length && <p>No results yet.</p>}
      {selected && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const r = run.results.find((x) => x.id === selected);
            action(
              `/executions/${run.id}/results/${selected}`,
              {
                version: r.version,
                analysis:
                  r.analysis === "Not Started" ? "In Progress" : "Root-caused",
                analysisNotes: notes,
                ...(defectId ? { defectId } : {}),
              },
              "PATCH",
            );
          }}
        >
          <h3>Selected result analysis</h3>
          <Field name="Analysis notes">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
            />
          </Field>
          <Field name="Linked defect ID">
            <input
              value={defectId}
              onChange={(e) => setDefectId(e.target.value)}
            />
          </Field>
          <Button busy={busy}>Advance analysis</Button>
          <p>Failed/error results only. Root-caused requires notes.</p>
        </form>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          action("/evidence", {
            executionId: run.id,
            resultId: f.get("resultId") || null,
            version: run.version,
            kind: f.get("kind"),
            requirement: f.get("requirement") || null,
            reference: f.get("reference"),
            title: f.get("title"),
            mediaType: f.get("mediaType"),
            checksum: f.get("checksum"),
            sizeBytes: Number(f.get("sizeBytes")),
          });
        }}
      >
        <h3>Attach evidence reference</h3>
        <div className="repository-fields">
          <Field name="Evidence result">
            <select name="resultId">
              <option value="">
                Execution-level (not required completion)
              </option>
              {run.results.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.testKey}
                </option>
              ))}
            </select>
          </Field>
          <Field name="Requirement">
            <input name="requirement" maxLength={2000} />
          </Field>
          <Field name="Evidence kind">
            <select name="kind">
              {["Logs", "Screenshot", "Video", "Report", "Other"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
          <Field name="Reference">
            <input
              name="reference"
              type="url"
              required
              placeholder="https://simulation.example/artifacts/report.pdf"
            />
          </Field>
          <Field name="Evidence title">
            <input name="title" required maxLength={2000} />
          </Field>
          <Field name="Media type">
            <select name="mediaType">
              {[
                "application/pdf",
                "text/plain",
                "image/png",
                "video/mp4",
                "application/json",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
          <Field name="SHA-256 checksum">
            <input name="checksum" required pattern="[a-f0-9]{64}" />
          </Field>
          <Field name="Size bytes">
            <input
              name="sizeBytes"
              type="number"
              required
              min="1"
              max="100000000"
            />
          </Field>
        </div>
        <Button busy={busy}>Attach evidence</Button>
      </form>
      <h3>Required artifacts</h3>
      {run.results.map((r) => (
        <p key={r.id}>
          {r.testKey}: {r.requiredArtifacts.join(", ") || "None"}
        </p>
      ))}
      <h3>Persisted evidence</h3>
      {run.evidence.map((e) => (
        <p key={e.id}>
          <a href={e.reference} rel="noreferrer" target="_blank">
            {e.title}
          </a>{" "}
          · {e.kind} · simulated · {e.requirement ?? "Supplemental"}
        </p>
      ))}
      <p>
        Evidence completion: {value(run.evidenceCompletion.percentage)}% (
        {run.evidenceCompletion.attached}/{run.evidenceCompletion.required})
      </p>
    </section>
  );
}
Results.propTypes = {
  run: PropTypes.object.isRequired,
  busy: PropTypes.bool.isRequired,
  action: PropTypes.func.isRequired,
};
/** Own URL filters, loading/error recovery and durable submission/detail refresh. */
export default function ExecutionPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [suites, setSuites] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const query = params.toString();
  const logTab = [
    "All",
    "Deployments",
    "Executions",
    "Environments",
    "Alerts",
    "Governance",
  ].includes(params.get("viewLog"))
    ? params.get("viewLog")
    : "All";
  const healthGroup =
    params.get("viewHealth") === "segment" ? "segment" : "application";
  const setView = (key, v) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set(key, v);
      return next;
    });
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setPending(true);
    setError(null);
    const filters = Object.fromEntries(
      [...params].filter(
        ([k, v]) =>
          k !== "id" && !k.startsWith("result") && !k.startsWith("view") && v,
      ),
    );
    Promise.all([
      client.read(
        id ? `/executions/${id}` : "/executions",
        id ? {} : filters,
        controller.signal,
      ),
      client.read("/hth/summary", filters, controller.signal),
      client.read("/suites", { pageSize: 100 }, controller.signal),
    ])
      .then(([d, h, s]) => {
        setData(d);
        setSummary(h);
        setSuites(s.items);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [session, query, revision, id]);
  /** Commit actions only through the backend; preserve forms on failure and expose stale-write recovery. */
  async function action(path, body, method) {
    setBusy(true);
    setError(null);
    try {
      const result = await client.write(path, body, method);
      if (result.executionId)
        setParams((p) => {
          const next = new URLSearchParams(p);
          next.set("id", result.executionId);
          return next;
        });
      else setRevision((n) => n + 1);
    } catch (e) {
      setError(
        e.status === 409
          ? `${e.message} Reload current execution before retrying.`
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main" className="page">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page repository-page execution-page stack">
        <header>
          <h1>{id ? "Execution detail" : "Humana Test Harness"}</h1>
        <InventoryExport category="execution" params={params} />
          <p>
            Intelligent orchestration. Seamless execution. Quality at speed.
          </p>
          <p className="muted">
            Simulated runner · real PostgreSQL results · no external pipeline
            calls
          </p>
          <Button variant="secondary" onClick={() => setRevision((n) => n + 1)}>
            Reload current execution
          </Button>
          {id && (
            <Link
              to={`/executions?${new URLSearchParams([...params].filter(([k]) => k !== "id"))}`}
            >
              Back to HTH dashboard
            </Link>
          )}
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {pending && <p role="status">Loading executions…</p>}
        {!id && (
          <>
            <form
              className="repository-toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                setParams(
                  (p) =>
                    new URLSearchParams([
                      ...[...p].filter(
                        ([k]) => k.startsWith("view") || k.startsWith("result"),
                      ),
                      ...Object.entries(fields).filter(([, v]) => v),
                    ]),
                );
              }}
            >
              {[
                "segmentId",
                "applicationId",
                "suiteId",
                "status",
                "sort",
                "direction",
                "pageSize",
                "businessUnit",
                "vp",
                "squad",
                "q",
              ].map((k) => (
                <Field key={k} name={`Filter ${k}`}>
                  <input name={k} defaultValue={params.get(k) ?? ""} />
                </Field>
              ))}
              <Field name="Start date UTC">
                <input
                  name="startDate"
                  placeholder="2026-01-01T00:00:00Z"
                  defaultValue={params.get("startDate") ?? ""}
                />
              </Field>
              <Field name="End date UTC">
                <input
                  name="endDate"
                  placeholder="2026-12-31T23:59:59Z"
                  defaultValue={params.get("endDate") ?? ""}
                />
              </Field>
              <Button>Apply filters</Button>
            </form>
            <form
              className="card"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const suite = suites.find((s) => s.id === f.get("suiteId"));
                if (!suite) {
                  setError("Choose a suite.");
                  return;
                }
                action("/executions", {
                  suiteId: suite.id,
                  applicationId: suite.applicationId,
                  scenario: f.get("scenario"),
                  buildNumber: f.get("buildNumber"),
                  triggerType: f.get("triggerType"),
                  environmentId: f.get("environmentId") || null,
                  releaseId: f.get("releaseId") || null,
                  browser: f.get("browser"),
                  description: f.get("description"),
                  ...Object.fromEntries(
                    [
                      "pipelineReference",
                      "commitId",
                      "testingType",
                      "businessUnit",
                      "vp",
                      "squad",
                      "buildSummaryReport",
                    ].map((k) => [
                      k,
                      f.get(k) ||
                        (["pipelineReference", "buildSummaryReport"].includes(k)
                          ? null
                          : ""),
                    ]),
                  ),
                });
              }}
            >
              <h2>Queue simulated execution</h2>
              <div className="repository-fields">
                <Field name="Test suite">
                  <select name="suiteId" required>
                    <option value="">Choose suite</option>
                    {suites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Scenario">
                  <select name="scenario">
                    {[
                      "passed",
                      "failed",
                      "blocked",
                      "flaky",
                      "retryOnce",
                      "runnerFailure",
                    ].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field name="Build number">
                  <input
                    name="buildNumber"
                    required
                    defaultValue="1"
                    maxLength={2000}
                  />
                </Field>
                <Field name="Release UUID (optional)">
                  <input name="releaseId" />
                </Field>
                <Field name="Environment UUID (optional)">
                  <input name="environmentId" />
                </Field>
                <Field name="Trigger type">
                  <select name="triggerType">
                    {["Manual", "Automated", "Pipeline"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field name="Browser">
                  <select name="browser">
                    {["Chromium", "Firefox", "WebKit", "None"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field name="Description (Jenkins results path)">
                  <input name="description" maxLength={2000} />
                </Field>
              </div>
              <div className="repository-fields">
                {[
                  "pipelineReference",
                  "commitId",
                  "testingType",
                  "businessUnit",
                  "vp",
                  "squad",
                  "buildSummaryReport",
                ].map((k) => (
                  <Field key={k} name={`Execution ${k}`}>
                    <input name={k} maxLength={2000} />
                  </Field>
                ))}
              </div>
              <Button busy={busy}>Queue execution</Button>
            </form>
            {summary && (
              <>
                <section className="application-kpis">
                  {[
                    "total",
                    "passRate",
                    "failureRate",
                    "averageDuration",
                    "defectsFound",
                    "testCoverage",
                    "rerunCount",
                  ].map((k) => (
                    <div className="card" key={k}>
                      <h2>{k}</h2>
                      <strong>{value(summary[k])}</strong>
                      {summary.trends?.[k] && (
                        <>
                          <p>
                            7-day delta: {value(summary.trends[k].delta)} ·
                            current {value(summary.trends[k].current)} · prior{" "}
                            {value(summary.trends[k].prior)}
                          </p>
                          <Sparkline
                            label={`${k} seven UTC days`}
                            series={summary.trends[k].series}
                          />
                        </>
                      )}
                    </div>
                  ))}
                </section>
                <section className="card">
                  <h2>Execution overview</h2>
                  <ShareChart
                    label="Execution status distribution"
                    counts={summary.counts}
                  />
                  <Sparkline
                    label="Failed execution trend"
                    series={summary.daily.map((d) => d.failed)}
                  />
                  <Sparkline
                    label="Flaky result trend"
                    series={summary.daily.map((d) => d.flaky)}
                  />
                  <CountChart
                    label="Repository test types"
                    counts={summary.repository.types}
                  />
                  <ShareChart
                    label="Manual and automated tests"
                    counts={{
                      Manual: summary.repository.manual,
                      Automated: summary.repository.automated,
                    }}
                  />
                  <Field name="Execution health grouping">
                    <select
                      value={healthGroup}
                      onChange={(e) => setView("viewHealth", e.target.value)}
                    >
                      <option value="application">Application</option>
                      <option value="segment">Segment</option>
                    </select>
                  </Field>
                  {[
                    ...new Set(
                      (summary.health ?? []).map((r) =>
                        healthGroup === "application"
                          ? r.application
                          : r.segmentId,
                      ),
                    ),
                  ].map((group) => (
                    <CountChart
                      key={group}
                      label={`Execution health · ${group}`}
                      counts={Object.fromEntries(
                        [
                          "Passed",
                          "Failed",
                          "Blocked",
                          "Queued",
                          "In Progress",
                        ].map((status) => [
                          status,
                          summary.health.filter(
                            (r) =>
                              (healthGroup === "application"
                                ? r.application
                                : r.segmentId) === group && r.status === status,
                          ).length,
                        ]),
                      )}
                    />
                  ))}
                  <h3>Evidence completion</h3>
                  <p>
                    {value(summary.evidenceCompletion?.percentage)}% ·{" "}
                    {summary.evidenceCompletion?.attached ?? 0}/
                    {summary.evidenceCompletion?.required ?? 0} required
                    artifacts attached
                  </p>
                  <h3>Recent executions</h3>
                  {(summary.recent ?? []).map((r) => (
                    <p key={r.id}>
                      <Link
                        to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: r.id })}`}
                      >
                        {r.suite.name} · Build {r.buildNumber}
                      </Link>{" "}
                      · {r.status} · Pipeline: {value(r.pipelineReference)} ·
                      Environment: {value(r.environmentId)} · Started:{" "}
                      {value(r.startTime)} · Duration: {value(r.duration)} ms
                    </p>
                  ))}
                  {Object.entries(summary.counts).map(([k, v]) => (
                    <p key={k}>
                      {k}: {v} (
                      {summary.total
                        ? value((100 * v) / summary.total)
                        : "Unavailable"}
                      %)
                    </p>
                  ))}
                  <h3>7-day failed and flaky trends</h3>
                  {summary.daily.map((d) => (
                    <p key={d.day}>
                      {d.day}: {d.total} total · {d.failed} failed · {d.flaky}{" "}
                      flaky
                    </p>
                  ))}
                  <h3>Repository summary</h3>
                  <p>
                    {summary.repository.total} active tests ·{" "}
                    {summary.repository.manual} manual ·{" "}
                    {summary.repository.automated} automated
                  </p>
                  {Object.entries(summary.repository.types).map(([k, v]) => (
                    <span key={k}>
                      {k}: {v} ·{" "}
                    </span>
                  ))}
                  <h3>Recorded production deployments</h3>
                  <p>
                    {summary.deployments.status}: {summary.deployments.reason}
                  </p>
                  {(summary.deployments.items ?? []).map((deployment) => (
                    <p key={deployment.id}>
                      <Link to={`/production?detail=${deployment.id}`}>
                        {deployment.code}
                      </Link>{" "}
                      · {deployment.status} · {deployment.productionHealth} ·{" "}
                      {deployment.deployedAt}
                    </p>
                  ))}
                  <h3>Environment health</h3>
                  {(summary.environmentHealth.items ?? []).map((env) => (
                    <p key={env.id}>
                      <Link to={`/environments?id=${env.id}`}>{env.name}</Link>{" "}
                      · {env.type} · {env.health} · {env.activeIssues} active
                      issues · {env.updatedAt}
                    </p>
                  ))}
                  <p>
                    {summary.environmentHealth.status}:{" "}
                    {summary.environmentHealth.reason}
                  </p>
                  <h3>Execution health by application and segment</h3>
                  {summary.health?.map((r, i) => (
                    <p key={i}>
                      {r.application} · {r.segmentId} · {r.status}
                    </p>
                  ))}
                  <h3>Top risks</h3>
                  {summary.topRisks.map((r, i) => (
                    <p key={i}>
                      {r.risk} · {r.impact} · {r.area} · Last updated:{" "}
                      {r.updatedAt}
                    </p>
                  ))}
                  <h3>Execution queue</h3>
                  {summary.queue.length ? (
                    summary.queue.map((r) => (
                      <p key={r.id}>
                        <Link
                          to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: r.id })}`}
                        >
                          {r.suite.name}
                        </Link>{" "}
                        · {r.status}
                      </p>
                    ))
                  ) : (
                    <p>Queue empty.</p>
                  )}
                  <h3>Execution calendar (submission dates)</h3>
                  {summary.calendar.map((r) => (
                    <p key={r.id}>
                      <time>{r.date}</time> · {r.name} · {r.status}
                    </p>
                  ))}
                  <h3>EQE log</h3>
                  <Field name="EQE log category">
                    <select
                      value={logTab}
                      onChange={(e) => setView("viewLog", e.target.value)}
                    >
                      {[
                        "All",
                        "Deployments",
                        "Executions",
                        "Environments",
                        "Alerts",
                        "Governance",
                      ].map((tab) => (
                        <option key={tab}>{tab}</option>
                      ))}
                    </select>
                  </Field>
                  {["All", "Executions"].includes(logTab) ? (
                    summary.log.length ? (
                      summary.log.map((r) => (
                        <p key={r.id}>
                          Execution · {r.action} · {r.createdAt}
                        </p>
                      ))
                    ) : (
                      <p>No execution log entries match this scope.</p>
                    )
                  ) : (
                    <p>
                      {logTab} log unavailable: no persisted source in this
                      slice.
                    </p>
                  )}
                  <p className="muted">
                    Deployments, environments, alerts and governance logs
                    unavailable until their owning slices.
                  </p>
                  <p>{summary.context}</p>
                </section>
              </>
            )}
            {data?.items && (
              <section className="card">
                <h2>Execution inventory</h2>
                {data.items.length ? (
                  data.items.map((r) => (
                    <p key={r.id}>
                      <Link
                        to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: r.id })}`}
                      >
                        {r.suite.name} · Build {r.buildNumber}
                      </Link>{" "}
                      · {r.status} · {r.startTime ?? "Not started"} ·{" "}
                      {value(r.duration)} ms
                    </p>
                  ))
                ) : (
                  <p>No executions match these filters.</p>
                )}
                <p>{data.total} executions</p>
                <Button
                  variant="secondary"
                  disabled={(data.page ?? 1) <= 1}
                  onClick={() =>
                    setParams({
                      ...Object.fromEntries(params),
                      page: String(data.page - 1),
                    })
                  }
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  disabled={data.page * data.pageSize >= data.total}
                  onClick={() =>
                    setParams({
                      ...Object.fromEntries(params),
                      page: String(data.page + 1),
                    })
                  }
                >
                  Next
                </Button>
              </section>
            )}
          </>
        )}
        {id && data?.id === id && (
          <>
            <section className="card">
              <h2>
                Build {data.buildNumber} · {data.status}
              </h2>
              <p>
                Job: {data.job?.status} · attempts {data.job?.attempts}
              </p>
              <Button
                busy={busy}
                disabled={["Queued", "In Progress"].includes(data.status)}
                onClick={() =>
                  action(`/executions/${id}/rerun`, { version: data.version })
                }
              >
                Re-run execution
              </Button>
              <Button
                variant="secondary"
                busy={busy}
                onClick={() =>
                  action(`/executions/${id}/favorite`, {
                    favorite: !data.favorite,
                  })
                }
              >
                {data.favorite ? "Remove favorite" : "Favorite execution"}
              </Button>
              <a
                href={`mailto:?subject=${encodeURIComponent(`Simulated execution ${data.code}`)}&body=${encodeURIComponent(window.location.href)}`}
              >
                Email execution link (opens mail client)
              </a>
              {data.environmentId && (
                <Link to={`/environments?id=${data.environmentId}`}>
                  Open environment readiness
                </Link>
              )}
              <dl>
                {[
                  "code",
                  "applicationId",
                  "segmentId",
                  "releaseId",
                  "environmentId",
                  "triggerType",
                  "startTime",
                  "endTime",
                  "duration",
                  "pipelineReference",
                  "buildNumber",
                  "commitId",
                  "description",
                  "browser",
                  "testingType",
                  "createdAt",
                  "failureReason",
                  "aiFailureAnalysis",
                  "recommendedRemediation",
                ].map((k) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{value(data[k])}</dd>
                  </div>
                ))}
              </dl>
              <p>Executed by: {data.actor.name}</p>
              {data.buildSummaryReport && (
                <a href={data.buildSummaryReport} rel="noreferrer">
                  Simulated build summary
                </a>
              )}
            </section>
            <Builds items={data.buildHistory ?? []} />
            <Results key={data.id} run={data} busy={busy} action={action} />
          </>
        )}
      </main>
    </Shell>
  );
}
