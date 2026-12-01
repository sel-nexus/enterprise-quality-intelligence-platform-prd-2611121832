/** Present real schedules, calendar occurrences and defined automation intelligence. */
import { useEffect, useState } from "react";
import { Navigate, Link, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
/** Keep unknown observations explicit. */
function value(v) {
  return v == null
    ? "Unavailable"
    : typeof v === "number"
      ? Number(v.toFixed(2))
      : v;
}
/** Render labeled controls with stable field identity. */
function Field({ label, children }) {
  return (
    <label className="field">
      {label}
      {children}
    </label>
  );
}
Field.propTypes = {
  label: PropTypes.string.isRequired,
  children: PropTypes.node.isRequired,
};
/** Show measured metrics with denominators and accessible charts. */
function Automation({ data }) {
  return (
    <section className="card stack">
      <h2>Automation intelligence</h2>
      <div className="application-kpis">
        {Object.entries(data)
          .filter(
            ([, v]) =>
              v && typeof v === "object" && !Array.isArray(v) && "value" in v,
          )
          .map(([key, metric]) => (
            <article key={key}>
              <h3>{key}</h3>
              <strong>{value(metric.value)}</strong>
              {metric.value != null && metric.denominator > 0 && (
                <meter
                  aria-label={key}
                  min="0"
                  max="100"
                  value={metric.value}
                />
              )}
              <p>
                {metric.numerator != null
                  ? `${metric.numerator}/${metric.denominator} · `
                  : ""}
                {metric.definition}
              </p>
            </article>
          ))}
      </div>
      <p>
        Automated Test Count: {data.automatedTestCount} · Manual Test Count:{" "}
        {data.manualTestCount} · Flaky Test Count: {data.flakyTestCount}
      </p>
      <h3>Framework health</h3>
      {data.frameworkHealth.map((f) => (
        <p key={f.framework}>
          {f.framework}: {value(f.value)}% ({f.numerator}/{f.denominator}) ·{" "}
          {f.definition}
        </p>
      ))}
      <figure>
        <figcaption>
          Execution duration trend (average automated result milliseconds, seven
          UTC days)
        </figcaption>
        <svg
          role="img"
          aria-label="Execution duration trend"
          viewBox="0 0 280 80"
          width="280"
          height="80"
        >
          {data.executionDurationTrend.map((d, i) =>
            d.value == null ? null : (
              <rect
                key={d.day}
                x={i * 40}
                y={
                  70 -
                  (60 * d.value) /
                    Math.max(
                      1,
                      ...data.executionDurationTrend.map((x) => x.value ?? 0),
                    )
                }
                width="24"
                height={
                  (60 * d.value) /
                  Math.max(
                    1,
                    ...data.executionDurationTrend.map((x) => x.value ?? 0),
                  )
                }
                fill="currentColor"
              />
            ),
          )}
        </svg>
        {data.executionDurationTrend.map((d) => (
          <p key={d.day}>
            {d.day}: {value(d.value)} ms ({d.count} measured results)
          </p>
        ))}
      </figure>
      <h3>Automation candidates</h3>
      {data.automationCandidates.length ? (
        data.automationCandidates.map((c) => (
          <p key={c.id}>
            <Link to={`/repository?id=${c.id}`}>{c.name}</Link> · {c.priority} ·{" "}
            {c.reason}
          </p>
        ))
      ) : (
        <p>No eligible manual candidates.</p>
      )}
      <h3>Recommended next automations</h3>
      <p>Rule-based recommendations, not AI inference or approved mutations.</p>
      {data.recommendedNextAutomations.map((c) => (
        <p key={c.id}>
          {c.name} · {c.reason}
        </p>
      ))}
      <details>
        <summary>Metric definitions and result details</summary>
        <p>
          {data.definitions.source} · excluded tests {data.definitions.excluded}{" "}
          · unmeasured results {data.definitions.notExecuted}
        </p>
        {data.details.map((d, i) => (
          <p key={i}>
            <Link to={`/executions?id=${d.executionId}`}>{d.status}</Link> ·{" "}
            {d.framework} · flaky {String(d.flaky)} · {value(d.duration)} ms
          </p>
        ))}
      </details>
    </section>
  );
}
Automation.propTypes = { data: PropTypes.object.isRequired };
/** Own real CRUD/action state and URL filters without inventing local schedule storage. */
export default function SchedulingPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [suites, setSuites] = useState([]);
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [deleting, setDeleting] = useState(null);
  const query = params.toString();
  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    setPending(true);
    setError(null);
    const filters = Object.fromEntries(params);
    Promise.all([
      client.read(
        "/schedules",
        Object.fromEntries(
          Object.entries(filters).filter(([k]) =>
            ["applicationId", "segmentId", "status", "q", "page", "pageSize"].includes(k),
          ),
        ),
        abort.signal,
      ),
      client.read(
        "/automation/summary",
        Object.fromEntries(
          Object.entries(filters).filter(([k]) =>
            ["applicationId", "segmentId", "framework", "startDate", "endDate"].includes(k),
          ),
        ),
        abort.signal,
      ),
      client.read("/suites", { pageSize: 100 }, abort.signal),
    ])
      .then(([d, s, t]) => {
        setData(d);
        setSummary(s);
        setSuites(t.items);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setPending(false);
      });
    return () => abort.abort();
  }, [session, query, revision]);
  /** Persist action and preserve inputs on conflict/failure. */
  async function action(path, body, method) {
    setBusy(true);
    setError(null);
    try {
      const result = await client.write(path, body, method);
      setMessage(
        result?.executionId
          ? `Queued execution ${result.executionId}`
          : "Schedule saved.",
      );
      setEdit(null);
      setDeleting(null);
      setRevision((n) => n + 1);
    } catch (e) {
      setError(
        e.status === 409
          ? `${e.message} Reload schedules before retrying.`
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <main id="main">Restoring session…</main>;
  if (!session) return <Navigate to="/login" replace />;
  const grants = [
    ...(session.permissions ?? []),
    ...(session.scopes ?? []).flatMap((s) => s.permissions),
  ].filter((p) => p.resource === "scheduling");
  const allowed = (p) => grants.some((g) => g.permission === p);
  return (
    <Shell>
      <main id="main" className="page stack repository-page">
        <h1>Scheduling and automation</h1>
        <p>
          Durable internal orchestration · simulated runner and external
          notification delivery.
        </p>
        <Button variant="secondary" onClick={() => setRevision((n) => n + 1)}>
          Reload schedules
        </Button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {pending && <p role="status">Loading schedules…</p>}
        <p role="status">{message}</p>
        <form
          className="repository-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            setParams(
              Object.fromEntries(
                [...new FormData(e.currentTarget)].filter(([, v]) => v),
              ),
            );
          }}
        >
          {["applicationId", "q", "framework", "startDate", "endDate"].map(
            (k) => (
              <Field key={k} label={`Filter ${k}`}>
                <input name={k} defaultValue={params.get(k) ?? ""} />
              </Field>
            ),
          )}
          <Field label="Filter status">
            <select name="status" defaultValue={params.get("status") ?? ""}>
              <option value="">All</option>
              {["Active", "Paused", "Disabled"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Button>Apply filters</Button>
        </form>
        {(allowed("Create") || (edit && allowed("Edit"))) && (
          <form
            key={edit?.id ?? "new"}
            className="card"
            onSubmit={(e) => {
              e.preventDefault();
              const f = Object.fromEntries(new FormData(e.currentTarget));
              const suite = suites.find((s) => s.id === f.suiteId);
              if (!suite) {
                setError("Choose a suite.");
                return;
              }
              action(
                edit ? `/schedules/${edit.id}` : "/schedules",
                {
                  ...f,
                  applicationId: suite.applicationId,
                  ownerId: f.ownerId || session.user.id,
                  endTime: f.endTime || null,
                  environmentId: f.environmentId || null,
                  retryLimit: Number(f.retryLimit),
                  retryDelayMs: Number(f.retryDelayMs),
                  notificationRules: f.notificationRules
                    ? f.notificationRules.split(",").map((v) => v.trim())
                    : [],
                  ...(edit ? { version: edit.version } : {}),
                },
                edit ? "PATCH" : "POST",
              );
            }}
          >
            <h2>{edit ? "Edit schedule" : "Create schedule"}</h2>
            <div className="repository-fields">
              {[
                "name",
                "environment",
                "environmentId",
                "ownerId",
                "startTime",
                "endTime",
                "timezone",
                "notificationRules",
              ].map((k) => (
                <Field key={k} label={k}>
                  <input
                    name={k}
                    required={[
                      "name",
                      "environment",
                      "startTime",
                      "timezone",
                    ].includes(k)}
                    defaultValue={
                      edit?.[k] ??
                      {
                        timezone: "UTC",
                        ownerId: session.user.id,
                        notificationRules: "Completed,Failed,InApp",
                      }[k] ??
                      ""
                    }
                    placeholder={
                      k === "startTime" ? "2026-12-01T12:00:00Z" : undefined
                    }
                  />
                </Field>
              ))}
              <Field label="Test suite">
                <select
                  name="suiteId"
                  required
                  defaultValue={edit?.suiteId ?? ""}
                >
                  <option value="">Choose suite</option>
                  {suites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              {[
                ["frequency", ["Once", "Hourly", "Daily", "Weekly"]],
                ["triggerType", ["Automated", "Pipeline"]],
                ["failureHandling", ["Continue", "Pause", "Disable"]],
                [
                  "scenario",
                  [
                    "passed",
                    "failed",
                    "blocked",
                    "flaky",
                    "retryOnce",
                    "runnerFailure",
                  ],
                ],
              ].map(([k, options]) => (
                <Field key={k} label={k}>
                  <select name={k} defaultValue={edit?.[k] ?? options[0]}>
                    {options.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </Field>
              ))}
              <Field label="Retry limit">
                <input
                  name="retryLimit"
                  type="number"
                  min="0"
                  max="4"
                  defaultValue={edit?.retryLimit ?? 0}
                />
              </Field>
              <Field label="Retry delay milliseconds">
                <input
                  name="retryDelayMs"
                  type="number"
                  min="1"
                  max="60000"
                  defaultValue={edit?.retryDelayMs ?? 1000}
                />
              </Field>
            </div>
            <p>
              Use ISO instants with offsets and IANA timezone. Daily/weekly
              preserve local start time; DST gaps are skipped and overlaps run
              once. Environment label is retained metadata; optional
              environmentId is a validated resource reservation.
            </p>
            <Button busy={busy}>
              {edit ? "Save changes" : "Create schedule"}
            </Button>
            {edit && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEdit(null)}
              >
                Cancel edit
              </Button>
            )}
          </form>
        )}
        {data && (
          <section className="card stack">
            <h2>Schedules</h2>
            {!data.items.length && <p>No schedules match these filters.</p>}
            {data.items.map((row) => (
              <article key={row.id}>
                <h3>{row.name}</h3>
                <p>
                  {row.status} · {row.application.name} · {row.suite.name} ·{" "}
                  {row.owner.name}
                </p>
                <dl>
                  {[
                    "id",
                    "environment",
                    "frequency",
                    "timezone",
                    "startTime",
                    "endTime",
                    "triggerType",
                    "lastRun",
                    "nextRun",
                    "failureHandling",
                    "retryLimit",
                    "retryDelayMs",
                    "notificationRules",
                  ].map((k) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>
                        {Array.isArray(row[k])
                          ? row[k].join(", ")
                          : value(row[k])}
                      </dd>
                    </div>
                  ))}
                </dl>
                {allowed("Edit") && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setEdit({
                        ...row,
                        notificationRules: row.notificationRules.join(","),
                      })
                    }
                  >
                    Edit {row.name}
                  </Button>
                )}
                {["pause", "resume", "disable", "run"].map(
                  (op) =>
                    allowed(op === "run" ? "Execute" : "Edit") && (
                      <Button
                        key={op}
                        variant="secondary"
                        busy={busy}
                        disabled={
                          op === "resume"
                            ? row.status !== "Paused"
                            : row.status !== "Active"
                        }
                        onClick={() =>
                          action(`/schedules/${row.id}/${op}`, {
                            version: row.version,
                          })
                        }
                      >
                        {op} {row.name}
                      </Button>
                    ),
                )}
                {allowed("Delete") && (
                  <Button variant="secondary" onClick={() => setDeleting(row)}>
                    Delete {row.name}
                  </Button>
                )}
                <h4>Schedule execution history</h4>
                {row.executions.length ? (
                  row.executions.map((x) => (
                    <p key={x.id}>
                      <Link to={`/executions?id=${x.id}`}>
                        {x.status} · {x.scheduledFor}
                      </Link>{" "}
                      · attempts {x.job?.attempts} ·{" "}
                      {x.results
                        .map((r) => `${r.testKey}: ${r.status}`)
                        .join(", ")}
                    </p>
                  ))
                ) : (
                  <p>No executions yet.</p>
                )}
              </article>
            ))}
            <p>{data.total} schedules</p>
            <Button
              variant="secondary"
              disabled={data.page <= 1}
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
        {deleting && (
          <section className="card" aria-label="Confirm schedule deletion">
            <h2>Delete {deleting.name}?</h2>
            <p>
              Schedules with history cannot be deleted; disable them instead.
            </p>
            <Button
              busy={busy}
              onClick={() =>
                action(
                  `/schedules/${deleting.id}`,
                  { version: deleting.version },
                  "DELETE",
                )
              }
            >
              Confirm delete
            </Button>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Cancel deletion
            </Button>
          </section>
        )}
        <section className="card">
          <h2>Execution calendar · next occurrences</h2>
          <p>
            Current inventory page; paused and disabled schedules have no
            upcoming occurrence.
          </p>
          {data?.items
            .filter((r) => r.nextRun)
            .sort((a, b) => a.nextRun.localeCompare(b.nextRun))
            .map((r) => (
              <p key={r.id}>
                <time dateTime={r.nextRun}>
                  {new Date(r.nextRun).toLocaleString(undefined, {
                    timeZone: r.timezone,
                  })}
                </time>{" "}
                · {r.timezone} · {r.name}
              </p>
            ))}
        </section>
        {summary && <Automation data={summary} />}
      </main>
    </Shell>
  );
}
