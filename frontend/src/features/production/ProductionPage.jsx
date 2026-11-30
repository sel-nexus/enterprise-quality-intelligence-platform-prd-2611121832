/** Maintain deployment observations, incidents, validation and repository feedback. */
import { useEffect, useState } from "react";
import { Navigate, Link, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
const defaults = {
  deployments: {
    code: "",
    applicationId: "",
    releaseId: "",
    deployedAt: "",
    status: "Succeeded",
    productionHealth: "Unknown",
    changeFailure: false,
    rollback: false,
    rollbackAt: null,
    customerImpact: "",
    errorRate: null,
    availability: null,
    performanceDegradation: null,
    syntheticMonitoringResults: [],
    observabilityAlerts: [],
    validationStatus: "Pending",
    monitoringSimulated: true,
  },
  events: {
    code: "",
    deploymentId: "",
    kind: "Incident",
    summary: "",
    status: "Open",
    severity: "High",
    occurredAt: "",
    detectedAt: "",
    resolvedAt: null,
    customerImpact: "",
    validationStatus: "Pending",
    testId: null,
    executionId: null,
    incidentId: null,
  },
  lessons: {
    code: "",
    deploymentId: "",
    eventId: null,
    summary: "",
    rootCause: "",
    correctiveAction: "",
    learnedAt: "",
  },
};
const options = {
  status: {
    deployments: ["Succeeded", "Failed", "RolledBack"],
    events: ["Open", "Investigating", "Resolved"],
  },
  productionHealth: ["Unknown", "Healthy", "Degraded", "Unhealthy"],
  kind: ["Incident", "EscapedDefect", "Validation", "Signal"],
  severity: ["Critical", "High", "Medium", "Low"],
  validationStatus: ["Pending", "Passed", "Failed", "NotApplicable"],
};
const labels = {
  code: "Code",
  applicationId: "Application UUID",
  releaseId: "Release UUID",
  deploymentId: "Deployment UUID",
  eventId: "Event UUID",
  incidentId: "Incident UUID",
  testId: "Test UUID",
  executionId: "Execution UUID",
  deployedAt: "Deployment time (ISO with timezone)",
  occurredAt: "Occurrence time (ISO with timezone)",
  detectedAt: "Detection time (ISO with timezone)",
  resolvedAt: "Resolution time (ISO with timezone)",
  rollbackAt: "Rollback time (ISO with timezone)",
  learnedAt: "Learned time (ISO with timezone)",
  rootCause: "Root cause",
  correctiveAction: "Corrective action",
  customerImpact: "Customer impact",
  productionHealth: "Production health",
  changeFailure: "Change failure",
  errorRate: "Error rate (%)",
  availability: "Availability (%)",
  performanceDegradation: "Performance degradation (%)",
  syntheticMonitoringResults: "Synthetic monitoring results (JSON)",
  observabilityAlerts: "Observability alerts (JSON)",
  validationStatus: "Validation status",
};
/** Check existing server-issued grants without inventing a persona. */
function allowed(session, action, row, resource = "production") {
  const has = (p) =>
    ["View", action].every((v) =>
      p.some((x) => x.resource === resource && x.permission === v),
    );
  return session.user.role === "Platform Administrator"
    ? has(session.permissions)
    : session.scopes.some(
        (x) =>
          (!row || !x.applicationId || x.applicationId === row.applicationId) &&
          has(x.permissions),
      );
}
/** Render a complete field editor with retained input and associated validation. */
function Editor({ kind, initial, busy, errors, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [local, setLocal] = useState("");
  /** Normalize nullable metrics and structured monitoring before submission. */
  function submit(e) {
    e.preventDefault();
    try {
      const body = { ...form };
      for (const key of Object.keys(body)) {
        if (
          ["errorRate", "availability", "performanceDegradation"].includes(key)
        )
          body[key] =
            body[key] === "" || body[key] === null ? null : Number(body[key]);
        if (Array.isArray(defaults[kind][key]))
          body[key] =
            typeof body[key] === "string" ? JSON.parse(body[key]) : body[key];
        if (defaults[kind][key] === null && body[key] === "") body[key] = null;
      }
      setLocal("");
      onSave(body);
    } catch {
      setLocal("Enter valid monitoring JSON arrays.");
    }
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>
        {initial.version ? "Edit" : "Create"} {kind}
      </h2>
      <p>
        Record observations only. External monitoring is simulated, not live.
      </p>
      <div className="production-form">
        {Object.entries(form)
          .filter(([key]) => !["version", "monitoringSimulated"].includes(key))
          .map(([key, value]) => {
            const choices =
              key === "status" ? options.status[kind] : options[key];
            const label = labels[key] ?? key;
            if (choices)
              return (
                <div className="field" key={key}>
                  <label htmlFor={`production-${key}`}>{label}</label>
                  <select
                    id={`production-${key}`}
                    value={value ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.value })
                    }
                  >
                    {choices.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
              );
            if (typeof defaults[kind][key] === "boolean")
              return (
                <label className="field" key={key}>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.checked })
                    }
                  />
                  {label}
                </label>
              );
            return (
              <FormField
                key={key}
                id={`production-${key}`}
                label={label}
                value={
                  Array.isArray(value) ? JSON.stringify(value) : (value ?? "")
                }
                multiline={[
                  "summary",
                  "rootCause",
                  "correctiveAction",
                  "customerImpact",
                  "syntheticMonitoringResults",
                  "observabilityAlerts",
                ].includes(key)}
                type={
                  [
                    "errorRate",
                    "availability",
                    "performanceDegradation",
                  ].includes(key)
                    ? "number"
                    : "text"
                }
                min={0}
                max={100}
                step="any"
                required={[
                  "code",
                  "applicationId",
                  "releaseId",
                  "deploymentId",
                  "deployedAt",
                  "occurredAt",
                  "detectedAt",
                  "learnedAt",
                  "summary",
                  "rootCause",
                  "correctiveAction",
                ].includes(key)}
                error={
                  Array.isArray(errors[key])
                    ? errors[key].join(" ")
                    : errors[key]
                }
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            );
          })}
      </div>
      {local && <p role="alert">{local}</p>}
      <div className="actions">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save record"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
Editor.propTypes = {
  kind: PropTypes.string.isRequired,
  initial: PropTypes.object.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Show full observations and link persisted traceability, never fabricated health. */
function Details({ row, kind }) {
  return (
    <section className="card stack">
      <h2>{row.code}</h2>
      <dl className="production-detail">
        {Object.entries(row)
          .filter(
            ([key]) =>
              !["events", "lessons", "application", "release"].includes(key),
          )
          .map(([key, value]) => (
            <div key={key}>
              <dt>{labels[key] ?? key}</dt>
              <dd>
                {value === null
                  ? "Unavailable"
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value)}
              </dd>
            </div>
          ))}
      </dl>
      {row.application && (
        <Link to={`/applications?detail=${row.applicationId}`}>
          {row.application.name}
        </Link>
      )}
      {row.release && (
        <Link to={`/releases?id=${row.releaseId}`}>{row.release.code}</Link>
      )}
      {row.testId && (
        <Link to={`/repository?id=${row.testId}`}>Linked test</Link>
      )}
      {row.executionId && (
        <Link to={`/executions?id=${row.executionId}`}>Linked execution</Link>
      )}
      {row.feedbackTestId && (
        <Link to={`/repository?id=${row.feedbackTestId}`}>
          Feedback test
        </Link>
      )}
      {kind === "deployments" && (
        <>
          <h3>Incidents, validation and signals</h3>
          {row.events?.map((x) => (
            <p key={x.id}>
              {x.code}: {x.kind} / {x.status} — {x.summary}
            </p>
          ))}
          <h3>Lessons and feedback</h3>
          {row.lessons?.map((x) => (
            <p key={x.id}>
              {x.code}: {x.summary}{" "}
              {x.feedbackTestId && (
                <Link to={`/repository?id=${x.feedbackTestId}`}>
                  Feedback test
                </Link>
              )}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
Details.propTypes = {
  row: PropTypes.object.isRequired,
  kind: PropTypes.string.isRequired,
};
/** Keep filters, selection and pagination in the URL and cancel stale reads. */
export default function ProductionPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const kind = ["deployments", "events", "lessons"].includes(params.get("tab"))
    ? params.get("tab")
    : "deployments";
  const [data, setData] = useState(null),
    [row, setRow] = useState(null),
    [editor, setEditor] = useState(null),
    [error, setError] = useState(null),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0),
    [notice, setNotice] = useState("");
  const [feedback, setFeedback] = useState(null);
  const filterKey = params.toString();
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setData(null);
    setRow(null);
    setError(null);
    const query = Object.fromEntries(
      [...params].filter(([k]) => !["tab", "detail"].includes(k)),
    );
    async function load() {
      try {
        const result = await client.list(kind, query, controller.signal);
        setData(result);
        if (params.get("detail"))
          setRow(
            await client.detail(kind, params.get("detail"), controller.signal),
          );
      } catch (e) {
        if (e.name !== "AbortError") setError(e);
      }
    }
    load();
    return () => controller.abort();
  }, [session, filterKey, reload]);
  /** Replace navigable filters without retaining stale selections. */
  function filter(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    next.delete("detail");
    setEditor(null);
    setFeedback(null);
    setParams(next);
  }
  /** Retain rejected values and expose stale-write recovery. */
  async function save(body) {
    setBusy(true);
    setError(null);
    try {
      const result = await client.save(kind, body, editor.id);
      setEditor(null);
      setNotice("Record saved.");
      const next = new URLSearchParams(params);
      next.set("detail", result.id);
      setParams(next);
      setReload((x) => x + 1);
      window.dispatchEvent(new Event("eqip:notifications-changed"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  /** Reuse the idempotency key after a failed feedback attempt. */
  async function submitFeedback(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await client.createTest(row.id, feedback);
      setFeedback(null);
      setRow(result.lesson);
      setNotice("Feedback test created.");
      setReload((x) => x + 1);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main">
        <p role="status">Restoring session…</p>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page stack">
        <header>
          <h1>Production quality</h1>
          <p>
            Connect release decisions to recorded production outcomes.
            Monitoring is simulated.
          </p>
        </header>
        <nav className="actions" aria-label="Production views">
          {["deployments", "events", "lessons"].map((x) => (
            <Button
              key={x}
              variant="secondary"
              aria-current={kind === x ? "page" : undefined}
              onClick={() => {
                setParams({ tab: x });
                setEditor(null);
                setFeedback(null);
              }}
            >
              {x}
            </Button>
          ))}
        </nav>
        <section
          className="card production-form"
          aria-label="Production filters"
        >
          {[
            "q",
            "applicationId",
            "segmentId",
            "releaseId",
            "deploymentId",
            "status",
            "startDate",
            "endDate",
          ].map((key) => (
            <FormField
              key={key}
              id={`filter-${key}`}
              label={`Filter ${labels[key] ?? key}`}
              value={params.get(key) ?? ""}
              onChange={(e) => filter(key, e.target.value)}
            />
          ))}
          <Button variant="secondary" onClick={() => setReload((x) => x + 1)}>
            Refresh
          </Button>
        </section>
        {notice && <p role="status">{notice}</p>}
        {error && (
          <section role="alert" className="error">
            <p>{error.message}</p>
            {error.status === 409 && (
              <p>
                Conflict: reload the record before retrying. Your entered values
                are retained.
              </p>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setEditor(null);
                setFeedback(null);
                setReload((x) => x + 1);
              }}
            >
              Reload record
            </Button>
          </section>
        )}
        {data?.metrics && (
          <section className="card">
            <h2>Production metrics</h2>
            <dl className="production-detail">
              {Object.entries(data.metrics)
                .filter(([key]) => key !== "context")
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value ?? "Unavailable"}</dd>
                  </div>
                ))}
            </dl>
            <p>{data.metrics.context}</p>
          </section>
        )}
        {allowed(session, "Create") && (
          <Button
            onClick={() => {
              setEditor({
                body: {
                  ...defaults[kind],
                  ...(kind !== "deployments" && params.get("deploymentId")
                    ? { deploymentId: params.get("deploymentId") }
                    : {}),
                },
              });
              setFeedback(null);
            }}
          >
            Create {kind}
          </Button>
        )}
        {editor && (
          <Editor
            key={`${kind}-${editor.id ?? "new"}`}
            kind={kind}
            initial={editor.body}
            busy={busy}
            errors={error?.fields ?? {}}
            onSave={save}
            onCancel={() => setEditor(null)}
          />
        )}
        {!data && !error && <p role="status">Loading observations…</p>}
        {data && (
          <section className="card">
            <h2>{kind} inventory</h2>
            {!data.items.length ? (
              <p>No observations match this scope.</p>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {["Code", "Status", "Outcome", "Updated", "Action"].map(
                        (x) => (
                          <th scope="col" key={x}>
                            {x}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((x) => (
                      <tr key={x.id}>
                        <td>{x.code}</td>
                        <td>{x.status ?? "Recorded"}</td>
                        <td>{x.productionHealth ?? x.summary}</td>
                        <td>{x.updatedAt}</td>
                        <td>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              const next = new URLSearchParams(params);
                              next.set("detail", x.id);
                              setParams(next);
                            }}
                          >
                            View {x.code}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="actions">
              <Button
                variant="secondary"
                disabled={data.page <= 1}
                onClick={() => filter("page", String(data.page - 1))}
              >
                Previous
              </Button>
              <span>
                Page {data.page} /{" "}
                {Math.max(1, Math.ceil(data.total / data.pageSize))} ·{" "}
                {data.total} records
              </span>
              <Button
                variant="secondary"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => filter("page", String(data.page + 1))}
              >
                Next
              </Button>
            </div>
          </section>
        )}
        {row && (
          <>
            <Details row={row} kind={kind} />
            {allowed(session, "Edit", row) && (
              <Button
                variant="secondary"
                onClick={() => {
                  const body = Object.fromEntries(
                    Object.keys(defaults[kind]).map((key) => [key, row[key]]),
                  );
                  for (const key of kind === "deployments"
                    ? ["code", "applicationId", "releaseId", "deployedAt"]
                    : kind === "events"
                      ? ["code", "deploymentId", "kind"]
                      : ["code", "deploymentId", "eventId"])
                    delete body[key];
                  body.version = row.version;
                  setEditor({ id: row.id, body });
                }}
              >
                Edit record
              </Button>
            )}
            {kind === "lessons" &&
              !row.feedbackTestId &&
              allowed(session, "Edit", row) &&
              allowed(session, "Create", row, "repository") && (
                <Button
                  onClick={() =>
                    setFeedback({
                      version: row.version,
                      idempotencyKey: crypto.randomUUID(),
                      code: "",
                      name: "",
                    })
                  }
                >
                  Create feedback test
                </Button>
              )}
            {feedback && (
              <form className="card stack" onSubmit={submitFeedback}>
                <h2>Feedback test</h2>
                <FormField
                  id="feedback-code"
                  label="Test code"
                  required
                  value={feedback.code}
                  onChange={(e) =>
                    setFeedback({ ...feedback, code: e.target.value })
                  }
                />
                <FormField
                  id="feedback-name"
                  label="Test name"
                  required
                  value={feedback.name}
                  onChange={(e) =>
                    setFeedback({ ...feedback, name: e.target.value })
                  }
                />
                <Button type="submit" disabled={busy}>
                  Create test
                </Button>
              </form>
            )}
          </>
        )}
      </main>
    </Shell>
  );
}
