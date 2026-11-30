/** Maintain sprint traceability and expose server-derived quality in Vital Integrity. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { listApplications } from "../applications/client";
import * as client from "./client";
const labels = {
  code: "Code",
  name: "Name",
  description: "Description",
  applicationId: "Application ID",
  ownerId: "Owner ID",
  portfolio: "Portfolio (CTO)",
  project: "Project",
  squad: "Squad",
  sprint: "Sprint",
  pi: "PI",
  status: "Status",
  acceptanceCriteria: "Acceptance criteria",
  requirementId: "Requirement ID",
  jiraKey: "Jira key",
  storyPoints: "Story points",
  automationBacklog: "Automation backlog",
  storyId: "Story ID",
  testId: "Test ID",
  acherId: "Acher ID",
  severity: "Severity",
  resolution: "Resolution",
  synthetic: "Synthetic input",
};
/** Format missing denominators honestly. */
function percent(value) {
  return value == null ? "Unavailable" : `${Number(value.toFixed(1))}%`;
}
/** Render a fully editable traceability form without dropping nullable fields. */
function Editor({ initial, kind, busy, errors, onSave, onCancel }) {
  const [data, setData] = useState(initial);
  const options = {
    status:
      kind === "defects"
        ? ["Open", "InProgress", "Closed"]
        : ["New", "InProgress", "Completed", "Closed"],
    severity: ["Critical", "High", "Medium", "Low"],
  };
  return (
    <form
      className="card repository-editor"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(data);
      }}
    >
      <h2>
        {initial.id ? "Edit" : "Create"}{" "}
        {kind === "stories" ? "story" : kind.slice(0, -1)}
      </h2>
      <div className="repository-fields">
        {Object.entries(data)
          .filter(([key]) => labels[key])
          .map(([key, value]) =>
            options[key] ? (
              <label key={key} htmlFor={`sprint-${key}`}>
                {labels[key]}
                <select
                  id={`sprint-${key}`}
                  value={value}
                  aria-invalid={Boolean(errors[key])}
                  aria-describedby={
                    errors[key] ? `sprint-${key}-error` : undefined
                  }
                  onChange={(event) =>
                    setData({ ...data, [key]: event.target.value })
                  }
                >
                  {options[key].map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
                {errors[key] && (
                  <span id={`sprint-${key}-error`} role="alert">
                    {errors[key].join("; ")}
                  </span>
                )}
              </label>
            ) : typeof value === "boolean" ? (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={value}
                  onChange={(event) =>
                    setData({ ...data, [key]: event.target.checked })
                  }
                />
                {labels[key]}
              </label>
            ) : (
              <FormField
                key={key}
                id={`sprint-${key}`}
                label={labels[key]}
                value={value ?? ""}
                type={["pi", "storyPoints"].includes(key) ? "number" : "text"}
                required={
                  ![
                    "description",
                    "resolution",
                    "requirementId",
                    "storyId",
                    "testId",
                    "acherId",
                    "jiraKey",
                  ].includes(key)
                }
                error={errors[key]?.join("; ")}
                onChange={(event) =>
                  setData({
                    ...data,
                    [key]: ["pi", "storyPoints"].includes(key)
                      ? Number(event.target.value)
                      : [
                            "requirementId",
                            "storyId",
                            "testId",
                            "acherId",
                            "jiraKey",
                          ].includes(key)
                        ? event.target.value || null
                        : event.target.value,
                  })
                }
              />
            ),
          )}
      </div>
      <Button busy={busy} type="submit">
        Save {kind === "stories" ? "story" : kind.slice(0, -1)}
      </Button>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
Editor.propTypes = {
  initial: PropTypes.object.isRequired,
  kind: PropTypes.string.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Display scoped quality, CRUD controls, URL filters and recoverable async states. */
export default function SprintPage() {
  const { session, loading: restoring } = useSession();
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState(null),
    [page, setPage] = useState(null),
    [apps, setApps] = useState([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(null),
    [busy, setBusy] = useState(false),
    [editor, setEditor] = useState(null),
    [notice, setNotice] = useState(""),
    [revision, setRevision] = useState(0);
  const kind = ["requirements", "defects"].includes(params.get("tab"))
    ? params.get("tab")
    : "stories";
  const mode = params.get("metrics") ?? "Tests In Sprint";
  const query = Object.fromEntries(
    [...params].filter(([key]) => !["tab", "metrics", "id"].includes(key)),
  );
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      client.quality(query, controller.signal),
      client.list(kind, query, controller.signal),
      listApplications({ pageSize: "100" }, controller.signal),
      params.get("id")
        ? client.detail(kind, params.get("id"), controller.signal)
        : Promise.resolve(null),
    ])
      .then(([quality, inventory, applications, detail]) => {
        if (controller.signal.aborted) return;
        setResult(quality);
        setPage(inventory);
        setApps(applications.items);
        if (detail) edit(detail);
      })
      .catch((failure) => {
        if (failure.name !== "AbortError") setError(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [session, params.toString(), revision]);
  /** Retain shareable state and reset the relevant page. */
  function filter(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    next.delete("id");
    setParams(next);
    setEditor(null);
  }
  /** Prepare only the complete writable DTO fields. */
  function edit(row) {
    setEditor(
      Object.fromEntries(
        Object.entries(row).filter(
          ([key]) => labels[key] || ["id", "version"].includes(key),
        ),
      ),
    );
  }
  /** Persist a versioned record, preserving entered values after conflict. */
  async function save(data) {
    setBusy(true);
    setError(null);
    try {
      const { id, ...body } = data;
      await client.save(kind, body, id);
      setEditor(null);
      setNotice("Sprint change saved.");
      const next = new URLSearchParams(params);
      next.delete("id");
      setParams(next);
      setRevision((v) => v + 1);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  /** Initialize coherent editable inputs from selected scope. */
  function create() {
    const common = {
      code: "",
      name: "",
      description: "",
      applicationId: params.get("applicationId") ?? apps[0]?.id ?? "",
      ownerId: session.user.id,
      portfolio: params.get("portfolio") ?? "",
      project: params.get("project") ?? "",
      squad: params.get("squad") ?? "",
      sprint: params.get("sprint") ?? "",
      pi: Number(params.get("pi") ?? 1),
      status: kind === "defects" ? "Open" : "New",
      synthetic: false,
    };
    setEditor(
      kind === "defects"
        ? {
            ...common,
            storyId: null,
            requirementId: null,
            testId: null,
            acherId: null,
            severity: "Medium",
            resolution: "",
          }
        : kind === "stories"
          ? {
              ...common,
              acceptanceCriteria: "",
              requirementId: null,
              jiraKey: null,
              storyPoints: 0,
              automationBacklog: false,
            }
          : { ...common, acceptanceCriteria: "" },
    );
  }
  const granted = (permission) =>
    session &&
    (session.permissions.some(
      (p) => p.resource === "repository" && p.permission === permission,
    ) ||
      session.scopes.some((s) =>
        s.permissions.some(
          (p) => p.resource === "repository" && p.permission === permission,
        ),
      ));
  if (restoring)
    return (
      <main id="main" role="status">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page repository-page">
        <p className="eyebrow">HUMANA TEST HARNESS</p>
        <h1>In-sprint quality</h1>
        <p>
          Trace stories to tests, inspect PI cohorts and triage squad defects.
          Jira references are not live integrations.
        </p>
        <div className="repository-toolbar">
          <label htmlFor="sprint-app">
            Application
            <select
              id="sprint-app"
              value={params.get("applicationId") ?? ""}
              onChange={(e) => filter("applicationId", e.target.value)}
            >
              <option value="">All accessible applications</option>
              {apps.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
          </label>
          {["portfolio", "project", "squad", "sprint", "pi"].map((key) => (
            <FormField
              key={key}
              id={`filter-${key}`}
              label={`Filter ${labels[key]}`}
              value={params.get(key) ?? ""}
              onChange={(e) => filter(key, e.target.value)}
            />
          ))}
        </div>
        <fieldset>
          <legend>Story scope</legend>
          {["Stories", "Jira"].map((view) => (
            <label key={view}>
              <input
                type="radio"
                name="view"
                checked={(params.get("view") ?? "Stories") === view}
                onChange={() => filter("view", view)}
              />
              {view === "Jira" ? "Jira Tickets" : view}
            </label>
          ))}
        </fieldset>
        <p role="status">{notice}</p>
        {loading && <p role="status">Loading sprint…</p>}
        {error && (
          <div role="alert" className="error">
            <p>
              {error.status === 409
                ? "Conflict: reload latest before retrying. "
                : ""}
              {error.message}
            </p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditor(null);
                setRevision((v) => v + 1);
              }}
            >
              Reload latest
            </Button>
          </div>
        )}
        {!loading && result && (
          <>
            <section className="card" aria-label="Sprint health">
              <h2>Total Stories: {result.totalStories}</h2>
              <div className="sprint-health" aria-hidden="true">
                {Object.entries(result.categories).map(([key, count]) => (
                  <span
                    key={key}
                    className={`health-${key}`}
                    style={{
                      width: `${result.totalStories ? (100 * count) / result.totalStories : 0}%`,
                    }}
                  />
                ))}
              </div>
              <ul>
                {Object.entries({
                  automatedOnly: "Stories with Only Automated Tests",
                  noTests: "Stories without a Test",
                  manual: "Stories with Manual Tests",
                  other: "Other linked test dispositions",
                }).map(([key, label]) => (
                  <li key={key}>
                    <span
                      className={`sprint-legend health-${key}`}
                      aria-hidden="true"
                    />
                    {label}: {result.categories[key]}
                  </li>
                ))}
              </ul>
              <p>{result.context}</p>
              <p>
                {result.synthetic
                  ? "Includes synthetic inputs"
                  : "Persisted measured inputs"}{" "}
                · Measured {result.measuredAt}
              </p>
            </section>
            <fieldset>
              <legend>Test metrics</legend>
              {["Tests In Sprint", "Automation", "Jira Trends"].map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="metrics"
                    checked={mode === value}
                    onChange={() => filter("metrics", value)}
                  />
                  {value}
                </label>
              ))}
            </fieldset>
            <section className="card">
              <h2>{mode}</h2>
              <p>Unique Linked Tests: {result.uniqueLinkedTests}</p>
              <dl className="repository-fields">
                {Object.entries(result.dispositions).map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>
                      {value.count} · {percent(value.percentage)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p>
                In-Sprint Automation Rate:{" "}
                {percent(result.inSprintAutomationRate)}
              </p>
              <p>Jira Trend delta: {result.jiraDelta ?? "Unavailable"}</p>
              {mode === "Jira Trends" && (
                <div className="repository-table">
                  <svg
                    viewBox="0 0 600 140"
                    role="img"
                    aria-label="Automation backlog and automation in-sprint lines; values in PI table"
                  >
                    {["automationBacklog", "automationInSprint"].map(
                      (key, index) => (
                        <polyline
                          key={key}
                          className="sprint-trend-line"
                          stroke={index ? "var(--primary)" : "var(--muted)"}
                          strokeDasharray={index ? undefined : "5 4"}
                          points={result.trends
                            .map(
                              (row, i) =>
                                `${20 + i * 100},${120 - (100 * row[key]) / Math.max(1, ...result.trends.flatMap((r) => [r.automationBacklog, r.automationInSprint]))}`,
                            )
                            .join(" ")}
                        />
                      ),
                    )}
                  </svg>
                  <p>
                    Solid: Automation In-Sprint · Dashed: Automation Backlog
                  </p>
                  <table>
                    <caption>
                      Last six PI current persisted cohorts, not historical
                      snapshots
                    </caption>
                    <thead>
                      <tr>
                        {[
                          "PI",
                          "In-Sprint Automation",
                          "Jira Tickets",
                          "Test Cases",
                          "Stories",
                          "Completed Stories",
                          "Automation Backlog",
                          "Automation In-Sprint",
                          "Source",
                        ].map((label) => (
                          <th scope="col" key={label}>
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.trends.map((row) => (
                        <tr key={row.pi}>
                          {[
                            row.pi,
                            percent(row.inSprintAutomation),
                            row.jiraTickets,
                            row.testCases,
                            row.stories,
                            row.completedStories,
                            row.automationBacklog,
                            row.automationInSprint,
                            row.availability +
                              (row.synthetic ? " (synthetic)" : ""),
                          ].map((value, i) => (
                            <td key={i}>{value}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {result.trends.length === 0 && <p>No PI inputs available.</p>}
                </div>
              )}
            </section>
            <section className="card repository-table">
              <h2>Squad defects</h2>
              <table>
                <thead>
                  <tr>
                    {[
                      "Squad",
                      "Total Defects",
                      "Open",
                      "Closed",
                      "Without Acher ID",
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.defects.items.map((row) => (
                    <tr key={row.squad}>
                      <th scope="row">{row.squad}</th>
                      <td>{row.total}</td>
                      <td>{row.open}</td>
                      <td>{row.closed}</td>
                      <td>{row.missingAcher}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">All filtered totals</th>
                    <td>{result.defects.totals.total}</td>
                    <td>{result.defects.totals.open}</td>
                    <td>{result.defects.totals.closed}</td>
                    <td>{result.defects.totals.missingAcher}</td>
                  </tr>
                </tfoot>
              </table>
              <Button
                variant="secondary"
                disabled={result.defects.page === 1}
                onClick={() => filter("page", String(result.defects.page - 1))}
              >
                Previous squads
              </Button>
              <Button
                variant="secondary"
                disabled={
                  result.defects.page * result.defects.pageSize >=
                  result.defects.total
                }
                onClick={() => filter("page", String(result.defects.page + 1))}
              >
                Next squads
              </Button>
            </section>
          </>
        )}
        <nav className="application-tabs" aria-label="Traceability records">
          {["stories", "requirements", "defects"].map((value) => (
            <Button
              key={value}
              variant="secondary"
              onClick={() => filter("tab", value)}
              aria-pressed={kind === value}
            >
              {value}
            </Button>
          ))}
          <Link to="/repository">Create or link tests in repository</Link>
          <p>
            Use the story ID below as the repository Linked story ID; links are
            validated in the same application, portfolio and project.
          </p>
        </nav>
        {granted("Create") && (
          <Button onClick={create}>
            Create {kind === "stories" ? "story" : kind.slice(0, -1)}
          </Button>
        )}
        {editor && (
          <Editor
            key={editor.id ?? kind}
            initial={editor}
            kind={kind}
            busy={busy}
            errors={error?.fields ?? {}}
            onSave={save}
            onCancel={() => setEditor(null)}
          />
        )}
        {!loading && page && (
          <section className="card">
            <h2>
              {page.total} accessible {kind}
            </h2>
            {!page.items.length && <p>No {kind} match these filters.</p>}
            <ul>
              {page.items.map((row) => (
                <li key={row.id}>
                  <span>
                    {row.code} · {row.name} · {row.status} · ID {row.id}
                  </span>
                  {granted("Edit") && (
                    <Button variant="secondary" onClick={() => edit(row)}>
                      Edit {row.name}
                    </Button>
                  )}
                  {kind === "stories" && (
                    <Link to={`/repository?applicationId=${row.applicationId}`}>
                      Link tests for {row.name}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            <Button
              variant="secondary"
              disabled={page.page === 1}
              onClick={() => filter("page", String(page.page - 1))}
            >
              Previous records
            </Button>
            <Button
              variant="secondary"
              disabled={page.page * page.pageSize >= page.total}
              onClick={() => filter("page", String(page.page + 1))}
            >
              Next records
            </Button>
          </section>
        )}
      </main>
    </Shell>
  );
}
