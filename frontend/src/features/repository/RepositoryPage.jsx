/** Maintain scoped test inventory and suites in the inherited Vital Integrity workspace. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { InventoryExport } from "../reporting/InventoryExport";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import * as client from "./client";
import { listApplications } from "../applications/client";
const types = [
  "ManualTestCase",
  "AutomatedTestCase",
  "RegressionSuite",
  "SmokeSuite",
  "SanitySuite",
  "ApiTest",
  "PerformanceTest",
  "SecurityTest",
  "AccessibilityTest",
  "EndToEndTest",
  "ComponentTest",
  "SyntheticMonitoringTest",
  "AiGeneratedTest",
];
const testingTypes = [
  "Functional",
  "EndToEnd",
  "Negative",
  "Performance",
  "Regression",
  "Security",
  "Smoke",
  "Other",
  "NotTagged",
  "Accessibility",
  "API",
  "Component",
  "Sanity",
];
const testDefaults = {
  code: "",
  name: "",
  type: "ManualTestCase",
  testingType: "Functional",
  applicationId: "",
  ownerId: "",
  priority: "Medium",
  status: "Draft",
  automationStatus: "Manual",
  framework: "",
  coverageArea: "",
  portfolio: "",
  project: "",
  tags: [],
  evidenceRequirements: [],
  linkedRequirementId: null,
  linkedStoryId: null,
  linkedReleaseId: null,
};
const suiteDefaults = {
  code: "",
  name: "",
  type: "RegressionSuite",
  applicationId: "",
  ownerId: "",
  testIds: [],
  executionFrequency: "OnDemand",
  environmentRequirements: [],
  testDataRequirements: [],
  linkedReleaseIds: [],
};
const labels = {
  code: "Code",
  name: "Name",
  ownerId: "Owner ID",
  coverageArea: "Coverage area",
  portfolio: "Portfolio (CTO)",
  project: "Project",
  framework: "Framework",
  linkedRequirementId: "Linked requirement ID",
  linkedStoryId: "Linked story ID",
  linkedReleaseId: "Linked release ID",
  linkedReleaseIds: "Linked release IDs",
  tags: "Tags",
  evidenceRequirements: "Evidence requirements",
  testIds: "Included test IDs",
  environmentRequirements: "Environment requirements",
  testDataRequirements: "Test data requirements",
};
/** Format a grounded percentage without implying a missing denominator is zero. */
function percentage(value) {
  return value == null ? "Unavailable" : `${Number(value.toFixed(1))}%`;
}
/** Display server metrics with quiet bars and complete textual/table alternatives. */
function Breakdown({ metrics, mode, setMode }) {
  const entries =
    mode === "automation"
      ? ["Manual", "Automated"].map((key) => [
          key,
          metrics.dispositions[key].count,
        ])
      : ["Smoke", "Regression"].map((key) => [key, metrics.testingTypes[key]]);
  return (
    <section className="card" aria-label="Repository breakdowns">
      <h3>Active test inventory: {metrics.active}</h3>
      <p>{metrics.context}</p>
      <p>
        Test Bed Automation: {percentage(metrics.testBedAutomation)} · Eligible
        Automation: {percentage(metrics.eligibleAutomation)}
      </p>
      <dl className="repository-fields">
        {Object.entries(metrics.dispositions).map(([key, value]) => (
          <div key={key}>
            <dt>
              {key === "NotRequired"
                ? "Not Required"
                : key === "NotFeasible"
                  ? "Not Feasible"
                  : key}
            </dt>
            <dd>
              {value.count} · {percentage(value.percentage)}
            </dd>
          </div>
        ))}
      </dl>
      <fieldset>
        <legend>Visualization</legend>
        <label>
          <input
            type="radio"
            name="breakdown"
            checked={mode === "automation"}
            onChange={() => setMode("automation")}
          />
          Manual / Automation
        </label>
        <label>
          <input
            type="radio"
            name="breakdown"
            checked={mode === "testing"}
            onChange={() => setMode("testing")}
          />
          Smoke / Regression
        </label>
      </fieldset>
      <p>
        Visualization toggles change the comparison only, not inventory filters.
        Each bar uses all filtered Active tests as its denominator.
      </p>
      {entries.map(([label, count]) => (
        <div key={label}>
          <p>
            {label}: {count} ·{" "}
            {percentage(metrics.active ? (100 * count) / metrics.active : null)}
          </p>
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 100 3"
            width="100%"
            height="12"
          >
            <rect width="100" height="3" fill="var(--border)" />
            <rect
              width={metrics.active ? (100 * count) / metrics.active : 0}
              height="3"
              fill="currentColor"
            />
          </svg>
        </div>
      ))}
      <h3>Top testing types</h3>
      <ul>
        {["Functional", "Regression", "Other", "Performance", "Smoke"].map(
          (type) => (
            <li key={type}>
              {type}: {metrics.testingTypes[type]}
            </li>
          ),
        )}
      </ul>
      <h3>Highest manual test percentage</h3>
      <ol>
        {metrics.topManualApplications.map((app) => (
          <li key={app.applicationId}>
            <Link to={`/applications?detail=${app.applicationId}`}>
              {app.name}
            </Link>
            : {percentage(app.manualPercentage)}
          </li>
        ))}
      </ol>
      <div className="repository-table">
        <table>
          <caption>Testing type counts by application</caption>
          <thead>
            <tr>
              <th scope="col">Application</th>
              <th scope="col">Total</th>
              {testingTypes.map((type) => (
                <th scope="col" key={type}>
                  {type}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.byApplication.map((app) => (
              <tr key={app.applicationId}>
                <th scope="row">
                  <Link to={`/applications?detail=${app.applicationId}`}>
                    {app.name}
                  </Link>
                </th>
                <td>{app.total}</td>
                {testingTypes.map((type) => (
                  <td key={type}>{app.testingTypes[type]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Tests by application</h3>
      {metrics.byApplication.length === 0 && (
        <p>No Active tests contribute to this breakdown.</p>
      )}
      {metrics.byApplication.map((app) => (
        <div key={app.applicationId}>
          <p>
            {app.name}: {app.total} · {percentage(app.share)} of filtered Active
            tests
          </p>
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 100 3"
            width="100%"
            height="12"
          >
            <rect width={app.share} height="3" fill="currentColor" />
          </svg>
        </div>
      ))}
    </section>
  );
}
Breakdown.propTypes = {
  metrics: PropTypes.object.isRequired,
  mode: PropTypes.string.isRequired,
  setMode: PropTypes.func.isRequired,
};
/** Edit a complete explicit contract with native labels and server field errors. */
function Editor({ kind, initial, onSave, onCancel, busy, errors, apps }) {
  const defaults = kind === "tests" ? testDefaults : suiteDefaults;
  const [data, setData] = useState(
    Object.fromEntries(
      Object.keys(defaults).map((key) => [key, initial[key] ?? defaults[key]]),
    ),
  );
  const selects =
    kind === "tests"
      ? {
          type: types,
          testingType: testingTypes,
          priority: ["High", "Medium", "Low"],
          status: ["Draft", "Active"],
          automationStatus: [
            "Automated",
            "Manual",
            "NotRequired",
            "NotFeasible",
          ],
        }
      : {
          type: ["RegressionSuite", "SmokeSuite", "SanitySuite"],
          executionFrequency: [
            "OnDemand",
            "Daily",
            "Weekly",
            "PerBuild",
            "PerRelease",
          ],
        };
  /** Commit native form values, retaining the expected version on edits. */
  function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(
      Object.entries(data).map(([key, value]) => [
        key,
        Array.isArray(defaults[key]) && typeof value === "string"
          ? value
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean)
          : value,
      ]),
    );
    onSave({ ...body, ...(initial.id ? { version: initial.version } : {}) });
  }
  return (
    <form className="card repository-editor" onSubmit={submit}>
      <h2>
        {initial.id ? "Edit" : "Create"} {kind === "tests" ? "test" : "suite"}
      </h2>
      <div className="repository-fields">
        {Object.entries(labels)
          .filter(([key]) => key in defaults)
          .map(([key, label]) => (
            <FormField
              key={key}
              id={`repo-${key}`}
              label={label}
              required={
                !Array.isArray(defaults[key]) &&
                ![
                  "framework",
                  "linkedRequirementId",
                  "linkedStoryId",
                  "linkedReleaseId",
                ].includes(key)
              }
              error={
                Array.isArray(errors[key])
                  ? errors[key].join("; ")
                  : errors[key]
              }
              value={
                Array.isArray(data[key])
                  ? data[key].join(", ")
                  : (data[key] ?? "")
              }
              onChange={(e) =>
                setData({
                  ...data,
                  [key]: [
                    "linkedRequirementId",
                    "linkedStoryId",
                    "linkedReleaseId",
                  ].includes(key)
                    ? e.target.value || null
                    : e.target.value,
                })
              }
            />
          ))}
        <label htmlFor="repo-application">
          Application
          <select
            id="repo-application"
            required
            value={data.applicationId}
            onChange={(e) =>
              setData({ ...data, applicationId: e.target.value })
            }
            disabled={Boolean(initial.id)}
          >
            <option value="">Select application</option>
            {apps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.name}
              </option>
            ))}
          </select>
        </label>
        {Object.entries(selects).map(([key, values]) => (
          <label key={key} htmlFor={`repo-${key}`}>
            {key}
            <select
              id={`repo-${key}`}
              value={data[key]}
              onChange={(e) => setData({ ...data, [key]: e.target.value })}
            >
              {values.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p>
        Requirement and story IDs link real records in the same application,
        portfolio and project. Release and execution evidence remain
        unavailable.
      </p>
      <Button busy={busy} type="submit">
        Save {kind === "tests" ? "test" : "suite"}
      </Button>
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
Editor.propTypes = {
  kind: PropTypes.string.isRequired,
  initial: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  apps: PropTypes.array.isRequired,
};
/** Render inventory, complete detail, version history and mutation states. */
export default function RepositoryPage() {
  const { session, loading: sessionLoading } = useSession();
  const [params, setParams] = useSearchParams();
  const kind = params.get("tab") === "suites" ? "suites" : "tests";
  const id = params.get("id");
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  // URL changes render before effects run; never reuse a different detail DTO.
  const selected =
    selection &&
    selection.kind === kind &&
    selection.id === id &&
    selection.detail.id === id
      ? selection.detail
      : null;
  const [apps, setApps] = useState([]);
  const [editor, setEditor] = useState(null);
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState("");
  const [cloneCode, setCloneCode] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [mode, setMode] = useState("automation");
  const [density, setDensity] = useState("comfortable");
  const [columns, setColumns] = useState([
    "type",
    "status",
    "approvalStatus",
    "automationStatus",
  ]);
  const query = Object.fromEntries(
    [...params].filter(([key]) => !["tab", "id"].includes(key)),
  );
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setResult(null);
    setSelection(null);
    setHistory(null);
    Promise.all([
      client.list(kind, query, controller.signal),
      listApplications({ pageSize: "100" }, controller.signal),
      id ? client.detail(kind, id, controller.signal) : Promise.resolve(null),
    ])
      .then(([page, applications, detail]) => {
        if (controller.signal.aborted) return;
        setResult(page);
        setApps(applications.items);
        setSelection(detail ? { kind, id, detail } : null);
      })
      .catch((failure) => {
        if (!controller.signal.aborted && failure.name !== "AbortError")
          setError(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [session, params.toString(), refresh]);
  /** Retain navigable filters in the URL and reset pagination. */
  function filter(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    next.delete("id");
    next.delete("page");
    setParams(next);
  }
  /** Surface every mutation failure and preserve input during conflicts. */
  async function mutate(work) {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await work();
      setNotice("Repository change saved.");
      setEditor(null);
      setAction(null);
      setShowImport(false);
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(failure);
      setErrors(failure.fields ?? {});
    } finally {
      setBusy(false);
    }
  }
  /** Read immutable history on explicit user request. */
  async function readHistory() {
    setBusy(true);
    try {
      setHistory((await client.versions(id)).items);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  const granted = (permission) =>
    session &&
    (session.permissions.some(
      (p) => p.resource === "repository" && p.permission === permission,
    ) ||
      session.scopes.some((scope) =>
        scope.permissions.some(
          (p) => p.resource === "repository" && p.permission === permission,
        ),
      ));
  if (sessionLoading)
    return (
      <main id="main" className="page" role="status">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page repository-page">
        <p className="eyebrow">HUMANA TEST HARNESS</p>
        <h1>Test repository</h1>
        <p>Governed assets, traceable versions and connected suites.</p>
        <nav className="application-tabs" aria-label="Repository views">
          <Link
            to="/repository"
            aria-current={kind === "tests" ? "page" : undefined}
          >
            Tests
          </Link>
          <Link
            to="/repository?tab=suites"
            aria-current={kind === "suites" ? "page" : undefined}
          >
            Suites
          </Link>
        </nav>
        <Link to="/sprint">Maintain stories, requirements and defects</Link>
        <p role="status">{notice}</p>
        {error && (
          <div role="alert" className="error">
            <p>
              {error.status === 409
                ? "Conflict: reload the latest version before retrying. "
                : ""}
              {error.message}
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                setEditor(null);
                setRefresh((v) => v + 1);
              }}
            >
              Reload latest
            </Button>
          </div>
        )}
        <div className="repository-toolbar">
          <FormField
            id="repo-search"
            label="Search"
            value={params.get("q") ?? ""}
            onChange={(e) => filter("q", e.target.value)}
          />
          <label htmlFor="filter-app">
            Application
            <select
              id="filter-app"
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
          {kind === "tests" && (
            <>
              <label htmlFor="filter-disposition">
                Disposition
                <select
                  id="filter-disposition"
                  value={params.get("automationStatus") ?? ""}
                  onChange={(e) => filter("automationStatus", e.target.value)}
                >
                  <option value="">All dispositions</option>
                  {["Automated", "Manual", "NotRequired", "NotFeasible"].map(
                    (value) => (
                      <option key={value}>{value}</option>
                    ),
                  )}
                </select>
              </label>
              <label htmlFor="filter-type">
                Testing type
                <select
                  id="filter-type"
                  value={params.get("testingType") ?? ""}
                  onChange={(e) => filter("testingType", e.target.value)}
                >
                  <option value="">All types</option>
                  {testingTypes.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label htmlFor="filter-status">
                Status
                <select
                  id="filter-status"
                  value={params.get("status") ?? ""}
                  onChange={(e) => filter("status", e.target.value)}
                >
                  <option value="">All statuses</option>
                  {["Draft", "Active", "Retired"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              {["portfolio", "project", "ownerId", "segmentId"].map((key) => (
                <FormField
                  key={key}
                  id={`filter-${key}`}
                  label={`Filter ${key}`}
                  value={params.get(key) ?? ""}
                  onChange={(e) => filter(key, e.target.value)}
                />
              ))}
              {["startDate", "endDate"].map((key) => (
                <FormField
                  key={key}
                  id={`filter-${key}`}
                  label={key}
                  type="date"
                  value={(params.get(key) ?? "").slice(0, 10)}
                  onChange={(e) =>
                    filter(
                      key,
                      e.target.value
                        ? `${e.target.value}T${key === "endDate" ? "23:59:59" : "00:00:00"}.000Z`
                        : "",
                    )
                  }
                />
              ))}
            </>
          )}
          <label htmlFor="density">
            Density
            <select
              id="density"
              value={density}
              onChange={(e) => setDensity(e.target.value)}
            >
              <option>comfortable</option>
              <option>compact</option>
            </select>
          </label>
          {granted("Create") && (
            <Button
              onClick={() =>
                setEditor({
                  ...(kind === "tests" ? testDefaults : suiteDefaults),
                  applicationId: params.get("applicationId") ?? "",
                  ownerId: session.user.id,
                })
              }
            >
              Create {kind === "tests" ? "test" : "suite"}
            </Button>
          )}
          {kind === "tests" && granted("Create") && (
            <Button
              variant="secondary"
              onClick={() => setShowImport(!showImport)}
            >
              Import tests
            </Button>
          )}
          <InventoryExport
            category="test-repository"
            inventoryKind={kind}
            params={params}
          />
        </div>
        {editor && (
          <Editor
            key={editor.id ?? kind}
            kind={kind}
            initial={editor}
            apps={apps}
            busy={busy}
            errors={errors}
            onCancel={() => setEditor(null)}
            onSave={(body) => mutate(() => client.save(kind, body, editor.id))}
          />
        )}
        {showImport && (
          <form
            className="card"
            onSubmit={(e) => {
              e.preventDefault();
              mutate(() => client.importTests(JSON.parse(importText)));
            }}
          >
            <h2>Atomic JSON import</h2>
            <p>
              Paste an array of complete test contracts. Any invalid row rolls
              back the entire import. See API documentation for fields.
            </p>
            <FormField
              id="import-json"
              label="Test JSON"
              multiline
              required
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <Button busy={busy} type="submit">
              Validate and import
            </Button>
          </form>
        )}
        {loading && <p role="status">Loading repository…</p>}
        {!loading && selected && (
          <section className="card">
            <h2>{selected.name}</h2>
            <p>
              {selected.code} · Version {selected.version} ·{" "}
              {selected.approvalStatus}
            </p>
            <Link to={`/applications?detail=${selected.applicationId}`}>
              {selected.application.name}
            </Link>
            <dl className="repository-fields">
              {Object.entries(selected)
                .filter(
                  ([key, value]) =>
                    ![
                      "name",
                      "code",
                      "application",
                      "owner",
                      "includedTests",
                      "memberships",
                    ].includes(key) &&
                    !(
                      kind === "suites" &&
                      [
                        "executions",
                        "executionHistory",
                        "passRate",
                        "failureRate",
                        "averageDuration",
                        "lastExecutionResult",
                        "executionAvailability",
                      ].includes(key)
                    ) &&
                    (value === null ||
                      typeof value !== "object" ||
                      Array.isArray(value)),
                )
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>
                      {value === null
                        ? "Unavailable"
                        : Array.isArray(value)
                          ? value.join(", ") || "None"
                          : String(value)}
                    </dd>
                  </div>
                ))}
            </dl>
            {kind === "suites" && (
              <>
                <h3>Included tests</h3>
                <ul>
                  {selected.includedTests.map((test) => (
                    <li key={test.id}>
                      <Link to={`/repository?id=${test.id}`}>
                        {test.code} · {test.name}
                      </Link>{" "}
                      · {test.status}
                    </li>
                  ))}
                </ul>
                <p>
                  Suite approval is derived from all non-retired included tests;
                  it is not a separate approval snapshot.
                </p>
                <section aria-label="Suite execution metrics">
                  <h3>Suite execution metrics</h3>
                  <p>{selected.executionAvailability}</p>
                  <dl className="repository-fields">
                    <div>
                      <dt>Pass rate</dt>
                      <dd>{percentage(selected.passRate)}</dd>
                    </div>
                    <div>
                      <dt>Failure rate</dt>
                      <dd>{percentage(selected.failureRate)}</dd>
                    </div>
                    <div>
                      <dt>Average duration</dt>
                      <dd>
                        {selected.averageDuration == null
                          ? "Unavailable: no recorded durations"
                          : `${selected.averageDuration} ms`}
                      </dd>
                    </div>
                    <div>
                      <dt>Last execution result</dt>
                      <dd>
                        {selected.lastExecutionResult ?? "No executions yet"}
                      </dd>
                    </div>
                  </dl>
                  <h3>Execution history</h3>
                  <p>
                    Metrics summarize the latest 25 persisted suite executions.
                  </p>
                  {!selected.executionHistory?.length ? (
                    <p>
                      No execution history for this suite. Queue a run in HTH
                      executions.
                    </p>
                  ) : (
                    <div className="repository-table">
                      <table>
                        <caption>Suite execution history</caption>
                        <thead>
                          <tr>
                            <th scope="col">Execution</th>
                            <th scope="col">Build</th>
                            <th scope="col">Status</th>
                            <th scope="col">Started</th>
                            <th scope="col">Ended</th>
                            <th scope="col">Duration</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selected.executionHistory.map((run) => (
                            <tr key={run.id}>
                              <th scope="row">
                                <Link to={`/executions?id=${run.id}`}>
                                  {run.code}
                                </Link>
                              </th>
                              <td>{run.buildNumber}</td>
                              <td>{run.status}</td>
                              <td>{run.startTime ?? "Not started"}</td>
                              <td>{run.endTime ?? "Not ended"}</td>
                              <td>
                                {run.duration == null
                                  ? "Unavailable"
                                  : `${run.duration} ms`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
            {granted("Edit") && selected.status !== "Retired" && (
              <Button variant="secondary" onClick={() => setEditor(selected)}>
                Edit {kind === "tests" ? "test" : "suite"}
              </Button>
            )}
            {kind === "tests" && (
              <>
                <Button variant="secondary" busy={busy} onClick={readHistory}>
                  Version history
                </Button>
                {["clone", "approve", "retire"]
                  .filter(
                    (operation) =>
                      granted(
                        operation === "approve"
                          ? "Approve"
                          : operation === "clone"
                            ? "Create"
                            : "Edit",
                      ) &&
                      (operation === "clone" || selected.status !== "Retired"),
                  )
                  .map((operation) => (
                    <Button
                      key={operation}
                      variant="secondary"
                      onClick={() => {
                        setAction(operation);
                        setReason("");
                      }}
                    >
                      {operation}
                    </Button>
                  ))}
              </>
            )}
            {action && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  mutate(() =>
                    client.action(id, action, {
                      version: selected.version,
                      reason,
                      ...(action === "clone"
                        ? { code: cloneCode, name: cloneName }
                        : {}),
                    }),
                  );
                }}
              >
                <h3>Confirm {action}</h3>
                <FormField
                  id="action-reason"
                  label="Reason"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                {action === "clone" && (
                  <>
                    <FormField
                      id="clone-code"
                      label="Clone code"
                      required
                      value={cloneCode}
                      onChange={(e) => setCloneCode(e.target.value)}
                    />
                    <FormField
                      id="clone-name"
                      label="Clone name"
                      required
                      value={cloneName}
                      onChange={(e) => setCloneName(e.target.value)}
                    />
                  </>
                )}
                <Button type="submit" busy={busy}>
                  Confirm {action}
                </Button>
                <Button variant="secondary" onClick={() => setAction(null)}>
                  Cancel action
                </Button>
              </form>
            )}
            {history && (
              <section>
                <h3>Version history</h3>
                {history.map((version) => (
                  <details key={version.id}>
                    <summary>
                      Version {version.version} · {version.action} ·{" "}
                      {version.reason}
                    </summary>
                    <pre>{JSON.stringify(version.snapshot, null, 2)}</pre>
                  </details>
                ))}
              </section>
            )}
          </section>
        )}
        {!loading && result && (
          <section>
            <h2>
              {result.total} accessible {kind}
            </h2>
            {result.metrics && (
              <Breakdown
                metrics={result.metrics}
                mode={mode}
                setMode={setMode}
              />
            )}
            <fieldset>
              <legend>Columns</legend>
              {["type", "status", "approvalStatus", "automationStatus"].map(
                (column) => (
                  <label key={column}>
                    <input
                      type="checkbox"
                      checked={columns.includes(column)}
                      onChange={(e) =>
                        setColumns(
                          e.target.checked
                            ? [...columns, column]
                            : columns.filter((c) => c !== column),
                        )
                      }
                    />
                    {column}
                  </label>
                ),
              )}
            </fieldset>
            {!result.items.length ? (
              <p>No {kind} match these filters.</p>
            ) : (
              <div className={`repository-table ${density}`}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Code</th>
                      <th
                        scope="col"
                        aria-sort={
                          params.get("direction") === "desc"
                            ? "descending"
                            : "ascending"
                        }
                      >
                        <button
                          onClick={() =>
                            filter(
                              "direction",
                              params.get("direction") === "desc"
                                ? "asc"
                                : "desc",
                            )
                          }
                        >
                          Name
                        </button>
                      </th>
                      {columns.map((column) => (
                        <th scope="col" key={column}>
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.code}</td>
                        <td>
                          <Link
                            to={`/repository?${new URLSearchParams({ ...Object.fromEntries(params), id: row.id })}`}
                          >
                            {row.name}
                          </Link>
                        </td>
                        {columns.map((column) => (
                          <td key={column}>
                            {row[column] ?? "Not applicable"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Button
              variant="secondary"
              disabled={result.page === 1}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(result.page - 1));
                setParams(next);
              }}
            >
              Previous
            </Button>
            <span> Page {result.page} </span>
            <Button
              variant="secondary"
              disabled={result.page * result.pageSize >= result.total}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(result.page + 1));
                setParams(next);
              }}
            >
              Next
            </Button>
          </section>
        )}
      </main>
    </Shell>
  );
}
