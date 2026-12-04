/** Present grounded application inventory and maintain complete application context. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { InventoryExport } from "../reporting/InventoryExport";
import { Button } from "../../components/Button";
import * as client from "./client";
const tabs = [
  "Applications",
  "Application Map",
  "Inventory Insights",
  "Lifecycle",
  "Quality Attributes",
];
const stages = ["Production", "UAT", "Pre-Prod", "Retiring"];
const assessments = ["NotAssessed", "Pass", "Warning", "Fail", "NotApplicable"];
const textFields = {
  code: "Application ID",
  name: "Application name",
  description: "Description",
  productArea: "Product area",
  businessCapability: "Business capability",
  businessOwnerId: "Business owner ID",
  technologyOwnerId: "Technology owner ID",
  qeOwnerId: "QE owner ID",
  technologyStack: "Technology stack",
  technologyRefs: "Technology reference IDs",
  dependencies: "Dependency application IDs",
  apiServiceRefs: "API/service reference IDs",
  ownershipContacts: "Contact reference IDs",
  testSuiteRefs: "Test suite reference IDs",
  environmentRefs: "Environment UUID references",
  repositoryLink: "Repository link",
  pipelineLink: "Pipeline link",
  azureDevOpsProject: "Azure DevOps project",
  qtestProject: "qTest project",
  jiraAlignMapping: "Jira Align mapping",
  productionMonitoringLink: "Production monitoring link",
};
const scoreFields = {
  qualityScore: "Quality score",
  applicationHealthScore: "Application health score",
  automationCoverage: "Automation coverage",
  unitTestCoverage: "Unit test coverage",
};
const selectFields = {
  criticality: ["High", "Medium", "Low"],
  tier: ["Tier 1", "Tier 2", "Tier 3"],
  lifecycleStage: stages,
  lifecycleStatus: ["Active", "Inactive", "Retired"],
  securityScanStatus: assessments,
  performanceTestStatus: assessments,
  accessibilityTestStatus: assessments,
};
const selectLabels = {
  criticality: "Criticality",
  tier: "Tier",
  lifecycleStage: "Lifecycle stage",
  lifecycleStatus: "Lifecycle status",
  securityScanStatus: "Security scan status",
  performanceTestStatus: "Performance test status",
  accessibilityTestStatus: "Accessibility test status",
};
/** Create empty context without fabricating scores or linked entities. */
function blank(segmentId) {
  return {
    code: "",
    name: "",
    description: "",
    segmentId,
    productArea: "",
    businessCapability: "",
    businessOwnerId: null,
    technologyOwnerId: null,
    qeOwnerId: null,
    criticality: "Medium",
    tier: "Tier 2",
    lifecycleStage: "UAT",
    lifecycleStatus: "Active",
    technologyStack: [],
    technologyRefs: [],
    dependencies: [],
    apiServiceRefs: [],
    ownershipContacts: [],
    environmentRefs: [],
    testSuiteRefs: [],
    repositoryLink: null,
    pipelineLink: null,
    azureDevOpsProject: null,
    qtestProject: null,
    jiraAlignMapping: null,
    productionMonitoringLink: null,
    qualityScore: null,
    applicationHealthScore: null,
    automationCoverage: null,
    unitTestCoverage: null,
    securityScanStatus: "NotAssessed",
    performanceTestStatus: "NotAssessed",
    accessibilityTestStatus: "NotAssessed",
  };
}
/** Check server-supplied grants only to present actions; the API remains authoritative. */
function allowed(session, permission, segmentId, applicationId) {
  const has = (grants) =>
    grants.some(
      (p) => p.resource === "applications" && p.permission === permission,
    );
  return (
    (session.user.role === "Platform Administrator" &&
      has(session.permissions)) ||
    session.scopes.some(
      (s) =>
        s.segmentId === segmentId &&
        (!s.applicationId || s.applicationId === applicationId) &&
        has(s.permissions),
    )
  );
}
/** Show an unknown measurement honestly instead of rendering zero. */
function value(input) {
  return input === null || input === undefined ? "Unavailable" : String(input);
}
/** Show date and elapsed time from the persisted timestamp. */
function updatedTime(input) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(input).getTime()) / 60000),
  );
  return `${new Date(input).toLocaleDateString()} · ${minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} hours ago`}`;
}
/** Render full-field editing with per-field server errors and native boundary validation. */
function ApplicationForm({
  initial,
  segments,
  busy,
  errors,
  onSave,
  onCancel,
}) {
  const [form, setForm] = useState(initial);
  /** Preserve field values during server rejection so users can correct them. */
  function change(key, input) {
    setForm((current) => ({ ...current, [key]: input }));
  }
  /** Normalize optional values and arrays at the input boundary before submission. */
  function submit(event) {
    event.preventDefault();
    const body = { ...form };
    for (const key of Object.keys(textFields)) {
      if (
        [
          "technologyStack",
          "technologyRefs",
          "dependencies",
          "apiServiceRefs",
          "ownershipContacts",
          "testSuiteRefs",
          "environmentRefs",
        ].includes(key)
      )
        body[key] =
          typeof body[key] === "string"
            ? body[key]
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean)
            : body[key];
      else if (
        ![
          "code",
          "name",
          "description",
          "productArea",
          "businessCapability",
        ].includes(key)
      )
        body[key] = body[key] || null;
    }
    for (const key of Object.keys(scoreFields))
      body[key] =
        body[key] === "" || body[key] === null ? null : Number(body[key]);
    onSave(body);
  }
  return (
    <section className="card stack" aria-labelledby="application-editor">
      <h2 id="application-editor">
        {initial.id ? "Edit application" : "Add application"}
      </h2>
      <p className="muted">
        Owners must be active users assigned to this segment. Dependency IDs
        must identify visible applications in the same segment. Separate
        technologies and dependency IDs with commas.
      </p>
      <form className="stack" onSubmit={submit}>
        <div className="application-form-grid">
          {Object.entries(textFields).map(([key, label]) => (
            <label className="field" htmlFor={`app-${key}`} key={key}>
              <span id={`label-${key}`}>{label}</span>
              <input
                id={`app-${key}`}
                aria-labelledby={`label-${key}`}
                value={
                  Array.isArray(form[key])
                    ? form[key].join(", ")
                    : (form[key] ?? "")
                }
                onChange={(e) => change(key, e.target.value)}
                required={["code", "name"].includes(key)}
                aria-required={["code", "name"].includes(key)}
                minLength={key === "name" ? 2 : undefined}
                maxLength={
                  key === "description"
                    ? 4000
                    : key.endsWith("Link")
                      ? 1000
                      : 200
                }
                type={key.endsWith("Link") ? "url" : "text"}
                aria-invalid={!!errors[key]}
                aria-describedby={errors[key] ? `error-${key}` : undefined}
              />
              {errors[key] && (
                <span role="alert" className="error" id={`error-${key}`}>
                  {errors[key].join(" ")}
                </span>
              )}
            </label>
          ))}
          <label className="field" htmlFor="app-segmentId">
            Segment
            <select
              id="app-segmentId"
              required
              aria-required="true"
              value={form.segmentId}
              onChange={(e) => change("segmentId", e.target.value)}
            >
              <option value="">Choose segment</option>
              {segments.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {Object.entries(selectFields).map(([key, options]) => (
            <label className="field" htmlFor={`app-${key}`} key={key}>
              <span id={`label-${key}`}>{selectLabels[key]}</span>
              <select
                id={`app-${key}`}
                aria-labelledby={`label-${key}`}
                value={form[key]}
                onChange={(e) => change(key, e.target.value)}
              >
                {options.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </label>
          ))}
          {Object.entries(scoreFields).map(([key, label]) => (
            <label className="field" htmlFor={`app-${key}`} key={key}>
              <span id={`label-${key}`}>{label}</span>
              <input
                id={`app-${key}`}
                type="number"
                min="0"
                max="100"
                step="1"
                value={form[key] ?? ""}
                onChange={(e) => change(key, e.target.value)}
                aria-invalid={!!errors[key]}
                aria-describedby={errors[key] ? `error-${key}` : undefined}
              />
              {errors[key] && (
                <span role="alert" className="error" id={`error-${key}`}>
                  {errors[key].join(" ")}
                </span>
              )}
            </label>
          ))}
        </div>
        <p className="muted">
          Environment UUIDs must identify accessible same-segment resources.
          Test suite IDs must identify accessible suites owned by this
          application; create suites after saving the application. External
          reference links are stored context, not evidence of a live
          integration.
        </p>
        <div className="application-actions">
          <Button type="submit" busy={busy}>
            {busy ? "Saving…" : "Save application"}
          </Button>
          <Button
            variant="secondary"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
ApplicationForm.propTypes = {
  initial: PropTypes.object.isRequired,
  segments: PropTypes.array.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Load current inventory from URL state with cancellation and conflict-safe edits. */
function Inventory({ session }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [segments, setSegments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [fields, setFields] = useState({});
  const [editor, setEditor] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const tab = tabs.includes(params.get("tab"))
    ? params.get("tab")
    : "Applications";
  const selectedId = params.get("detail");
  const segmentId = params.get("segmentId") ?? "";
  const queryKey = params.toString();
  /** Keep filters, page and tab shareable without sending UI-only parameters to the API. */
  function filter(key, input) {
    const next = new URLSearchParams(params);
    if (input) next.set(key, input);
    else next.delete(key);
    if (!["page", "tab", "detail"].includes(key)) next.set("page", "1");
    setParams(next);
  }
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    const query = Object.fromEntries(new URLSearchParams(queryKey));
    delete query.tab;
    delete query.detail;
    // Metric date windows are navigation context, not inventory API filters.
    delete query.startDate;
    delete query.endDate;
    Promise.all([
      client.listApplications(query, controller.signal),
      client.listSegments({ pageSize: 100 }, controller.signal),
    ])
      .then(([inventory, selector]) => {
        if (active) {
          setData(inventory);
          setSegments(selector.items);
        }
      })
      .catch((failure) => {
        if (active && failure.name !== "AbortError") setError(failure.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [queryKey, revision]);
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    client
      .getApplication(selectedId, controller.signal)
      .then((row) => {
        if (active) setDetail(row);
      })
      .catch((failure) => {
        if (active && failure.name !== "AbortError") setError(failure.message);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedId, revision]);
  /** Start editing from fresh server detail, not a stale table row. */
  async function edit() {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const current = await client.getApplication(selectedId);
      setEditor({
        ...Object.fromEntries(
          Object.keys(blank(current.segmentId)).map((k) => [k, current[k]]),
        ),
        id: current.id,
        version: current.version,
      });
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  /** Commit edits through the API and requery the inventory rather than faking a local row. */
  async function save(body) {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const { id, version, ...input } = body;
      const row = id
        ? await client.patchApplication(id, { ...input, version })
        : await client.createApplication(input);
      setEditor(null);
      setNotice(`Saved ${row.name}.`);
      filter("detail", row.id);
      setRevision((r) => r + 1);
    } catch (failure) {
      setError(
        failure.status === 409
          ? "Record conflict. Cancel and reload the current record before retrying."
          : failure.message,
      );
      setFields(failure.fields ?? {});
    } finally {
      setBusy(false);
    }
  }
  const canCreate = segments.some((s) => allowed(session, "Create", s.id));
  return (
    <main className="page stack applications-page" id="main">
      <header className="application-actions">
        <div>
          <p className="muted">APPLICATION MASTER</p>
          <h1>Applications</h1>
        <InventoryExport category="application" params={params} />
          <p>
            Ownership, lifecycle and quality in one authoritative inventory.
          </p>
        </div>
        {canCreate && (
          <Button
            onClick={() => {
              setEditor(
                blank(
                  segmentId ||
                    segments.find((s) => allowed(session, "Create", s.id))
                      ?.id ||
                    "",
                ),
              );
              setFields({});
            }}
          >
            Add application
          </Button>
        )}
      </header>
      <Link to="/application-assets">Connected application assets</Link>
      <div className="application-kpis" aria-label="Inventory metrics">
        {[
          ["Total applications", data?.kpis.totalApplications],
          ["Active integrations", data?.kpis.activeIntegrations],
          ["Technologies", data?.kpis.technologies],
          ["Environments", data?.kpis.environments],
          ["Application owners", data?.kpis.applicationOwners],
        ].map(([label, count]) => (
          <section className="card" key={label}>
            <h2>{label}</h2>
            <strong>{value(count)}</strong>
            <p className="muted">Change: unavailable</p>
          </section>
        ))}
      </div>
      <nav className="application-tabs" aria-label="Application views">
        {tabs.map((name) => (
          <Button
            key={name}
            variant="secondary"
            aria-current={name === tab ? "page" : undefined}
            onClick={() => filter("tab", name)}
          >
            {name}
          </Button>
        ))}
      </nav>
      <form
        className="application-filters"
        onSubmit={(e) => {
          e.preventDefault();
          filter("q", new FormData(e.currentTarget).get("q"));
        }}
      >
        <label className="field" htmlFor="inventory-search">
          Search applications, owners or exact technology
          <input
            id="inventory-search"
            name="q"
            key={params.get("q") ?? ""}
            defaultValue={params.get("q") ?? ""}
            maxLength="200"
          />
        </label>
        <Button type="submit" variant="secondary">
          Search
        </Button>
        <label className="field" htmlFor="inventory-segment">
          Segment
          <select
            id="inventory-segment"
            value={segmentId}
            onChange={(e) => filter("segmentId", e.target.value)}
          >
            <option value="">All authorized segments</option>
            {segments.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {[
          ["businessCapability", "Business capability"],
          ["maxQuality", "Maximum quality score"],
          ["ownerId", "Owner ID"],
        ].map(([key, label]) => (
          <label className="field" key={key} htmlFor={`filter-${key}`}>
            {label}
            <input
              id={`filter-${key}`}
              value={params.get(key) ?? ""}
              type={key === "maxQuality" ? "number" : "text"}
              min={key === "maxQuality" ? 0 : undefined}
              max={key === "maxQuality" ? 100 : undefined}
              onChange={(e) => filter(key, e.target.value)}
            />
          </label>
        ))}
        {[
          ["lifecycleStage", "Lifecycle stage", stages],
          ["criticality", "Criticality", ["High", "Medium", "Low"]],
        ].map(([key, label, options]) => (
          <label className="field" htmlFor={`filter-${key}`} key={key}>
            {label}
            <select
              id={`filter-${key}`}
              value={params.get(key) ?? ""}
              onChange={(e) => filter(key, e.target.value)}
            >
              <option value="">All</option>
              {options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
        ))}
        <Button
          type="button"
          variant="secondary"
          onClick={() => setParams({ tab })}
        >
          Clear filters
        </Button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <div role="alert" className="error">
          {error}
          <Button variant="secondary" onClick={() => setRevision((r) => r + 1)}>
            Reload inventory
          </Button>
        </div>
      )}
      {editor && (
        <ApplicationForm
          key={editor.id ?? "new"}
          initial={editor}
          segments={segments}
          busy={busy}
          errors={fields}
          onSave={save}
          onCancel={() => setEditor(null)}
        />
      )}
      {detail && !editor && (
        <section className="card stack">
          <div className="application-actions">
            <h2>{detail.name}</h2>
            {detail.production && (
              <section>
                <h3>Production observations</h3>
                <p>{detail.production.status} · simulated monitoring</p>
                {detail.production.items.map((x) => (
                  <p key={x.id}>
                    <Link to={`/production?detail=${x.id}`}>{x.code}</Link> ·{" "}
                    {x.status} · {x.productionHealth}
                  </p>
                ))}
              </section>
            )}
            {allowed(session, "Edit", detail.segmentId, detail.id) && (
              <Button busy={busy} variant="secondary" onClick={edit}>
                Edit application
              </Button>
            )}
            <Button variant="secondary" onClick={() => filter("detail", "")}>
              Close detail
            </Button>
          </div>
          <dl>
            {Object.entries({
              ...textFields,
              ...scoreFields,
              ...selectLabels,
              segmentId: "Segment ID",
            }).map(([key, label]) => (
              <div className="detail-pair" key={key}>
                <dt>{label}</dt>
                <dd>
                  {Array.isArray(detail[key])
                    ? detail[key].join(", ") || "None"
                    : value(detail[key])}
                </dd>
              </div>
            ))}
          </dl>
          <nav className="application-tabs" aria-label="Connected assets">
            {[
              ["apis", "APIs & Services"],
              ["technologies", "Technologies & Frameworks"],
              ["contacts", "Ownership & Contacts"],
              ["dependencies", "Dependencies"],
            ].map(([kind, label]) => (
              <Link
                key={kind}
                to={`/application-assets?kind=${kind}&applicationId=${detail.id}`}
              >
                {label}
              </Link>
            ))}
          </nav>
          <h3>Related demand</h3>
          {detail.demandAccess ? <>
            <Link to={`/demand?applicationId=${detail.id}&view=all`}>All application demand</Link>
            <ul>{(detail.demands ?? []).map(d => <li key={d.id}>
              <Link to={`/demand?applicationId=${detail.id}&view=all&id=${d.id}`}>{d.code} · {d.initiativeName}</Link>
              {" "}· {d.status} · {d.estimatedFte} FTE · Go live {d.targetGoLiveDate.slice(0,10)}
            </li>)}</ul>
            {!detail.demands?.length && <p>No related demand.</p>}
          </> : <p>Demand access unavailable in this application.</p>}
          <h3>Connected test suites</h3>
          <Link to={`/repository?tab=suites&applicationId=${detail.id}`}>
            Manage application suites
          </Link>
          <ul>
            {(detail.testSuites ?? []).map((suite) => (
              <li key={suite.id}>
                <Link to={`/repository?tab=suites&id=${suite.id}`}>
                  {suite.code} · {suite.name}
                </Link>
              </li>
            ))}
          </ul>
          {!(detail.testSuites ?? []).length && (
            <p>No connected test suites.</p>
          )}
          <ul>
            {(detail.apiServices ?? []).map((a) => (
              <li key={a.id}>
                {a.name} · {a.protocol} · simulation reference: {a.endpoint}
              </li>
            ))}
            {(detail.technologies ?? []).map((a) => (
              <li key={a.technology.id}>
                {a.technology.name} {a.technology.releaseVersion}
              </li>
            ))}
            {(detail.contacts ?? []).map((a) => (
              <li key={a.contact.id}>
                {a.contact.name} · {a.contact.role} · {a.contact.email}
              </li>
            ))}
          </ul>
          {(detail.environments ?? []).map((env) => (
            <p key={env.id}>
              <Link to={`/environments?id=${env.id}`}>{env.name}</Link> ·{" "}
              {env.healthStatus} ·{" "}
              {env.readiness?.[0]?.status ?? "Not validated"}
            </p>
          ))}
          <p>
            Version {detail.version} · {updatedTime(detail.updatedAt)}
          </p>
          <p>
            Connected assets, environments and test suites persisted. Releases
            unavailable. No simulated reference is a live-system destination.
          </p>
        </section>
      )}
      {loading ? (
        <p role="status">Loading inventory…</p>
      ) : (
        data && (
          <section className="stack" aria-label={tab}>
            {tab === "Inventory Insights" && (
              <div className="application-kpis">
                {[
                  ["highCriticality", "High criticality"],
                  ["production", "In production"],
                  ["below70", "Quality below 70"],
                  ["orphaned", "Orphaned applications"],
                ].map(([key, label]) => (
                  <section className="card" key={key}>
                    <h2>{label}</h2>
                    <p>
                      {data.insights[key].count} ·{" "}
                      {value(data.insights[key].percentage)}%
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const next = new URLSearchParams(params);
                        next.set("insight", key);
                        next.set("tab", "Applications");
                        next.set("page", "1");
                        setParams(next);
                      }}
                    >
                      Show {label.toLowerCase()}
                    </Button>
                  </section>
                ))}
              </div>
            )}
            {tab === "Application Map" && (
              <ul className="application-map">
                {data.items.map((row) => (
                  <li className="card" key={row.id}>
                    <Link to={`/demand?applicationId=${row.id}&view=all`}>Application demand</Link>
                    <Button
                      variant="secondary"
                      onClick={() => filter("detail", row.id)}
                    >
                      {row.name}
                    </Button>
                    <p>
                      {row.segment.name} ·{" "}
                      {row.businessOwner?.name ?? "No business owner"}
                    </p>
                    <p>
                      Dependency application IDs:{" "}
                      {row.dependencies.join(", ") || "None"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {tab !== "Application Map" && tab !== "Inventory Insights" && (
              <div className="application-table-wrap">
                <table>
                  <caption>
                    {tab} · {data.total} authorized matching applications
                  </caption>
                  <thead>
                    <tr>
                      {[
                        ["code", "Application ID"],
                        ["name", "Name"],
                        [null, "Business capability"],
                        [null, "Owner"],
                        ["lifecycleStage", "Lifecycle"],
                        ["criticality", "Criticality"],
                        ["qualityScore", "Quality score"],
                        [null, "Technologies"],
                        [null, "Environments"],
                        ["updatedAt", "Last updated"],
                      ].map(([key, label]) => (
                        <th
                          scope="col"
                          key={label}
                          aria-sort={
                            key && params.get("sort") === key
                              ? params.get("direction") === "desc"
                                ? "descending"
                                : "ascending"
                              : key
                                ? "none"
                                : undefined
                          }
                        >
                          {key ? (
                            <button
                              onClick={() => {
                                const next = new URLSearchParams(params);
                                next.set("sort", key);
                                next.set(
                                  "direction",
                                  params.get("sort") === key &&
                                    params.get("direction") !== "desc"
                                    ? "desc"
                                    : "asc",
                                );
                                setParams(next);
                              }}
                            >
                              {label}
                            </button>
                          ) : (
                            label
                          )}
                        </th>
                      ))}
                      {tab === "Quality Attributes" && (
                        <th scope="col">Coverage and assessments</th>
                      )}
                      {tab === "Lifecycle" && (
                        <th scope="col">Lifecycle status</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.code}</td>
                        <td>
                          <button
                            className="application-link"
                            onClick={() => filter("detail", row.id)}
                          >
                            {row.name}
                          </button>
                        </td>
                        <td>{row.businessCapability || "Not assigned"}</td>
                        <td>{row.businessOwner?.name ?? "Unassigned"}</td>
                        <td>{row.lifecycleStage}</td>
                        <td>{row.criticality}</td>
                        <td>{value(row.qualityScore)}</td>
                        <td>{row.technologyStack.join(", ") || "None"}</td>
                        <td>{row.environmentCount}</td>
                        <td>
                          <time dateTime={row.updatedAt}>
                            {updatedTime(row.updatedAt)}
                          </time>
                        </td>
                        {tab === "Quality Attributes" && (
                          <td>
                            Automation {value(row.automationCoverage)}%; Unit{" "}
                            {value(row.unitTestCoverage)}%; Security{" "}
                            {row.securityScanStatus}; Performance{" "}
                            {row.performanceTestStatus}; Accessibility{" "}
                            {row.accessibilityTestStatus}; Health{" "}
                            {value(row.applicationHealthScore)}
                          </td>
                        )}
                        {tab === "Lifecycle" && <td>{row.lifecycleStatus}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!data.items.length && (
              <p>No applications match this authorized scope and filters.</p>
            )}
            <div className="application-actions" aria-label="Pagination">
              <Button
                variant="secondary"
                disabled={data.page === 1}
                onClick={() => filter("page", String(data.page - 1))}
              >
                Previous page
              </Button>
              <span>
                Page {data.page} · {data.total} applications
              </span>
              <Button
                variant="secondary"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => filter("page", String(data.page + 1))}
              >
                Next page
              </Button>
              <label htmlFor="page-size">Rows per page</label>
              <select
                id="page-size"
                value={params.get("pageSize") ?? "20"}
                onChange={(e) => filter("pageSize", e.target.value)}
              >
                {[1, 10, 20, 50, 100].map((size) => (
                  <option key={size}>{size}</option>
                ))}
              </select>
            </div>
            <p className="muted">{data.calculationContext}</p>
            <p className="muted">
              Controlled export is unavailable until the reporting workspace is
              implemented.
            </p>
          </section>
        )
      )}
    </main>
  );
}
Inventory.propTypes = { session: PropTypes.object.isRequired };
/** Gate application context using the existing session provider. */
export default function ApplicationsPage() {
  const { session, loading, error, refresh } = useSession();
  if (loading)
    return (
      <main className="page" role="status">
        Restoring your session…
      </main>
    );
  if (error)
    return (
      <main className="page">
        <p role="alert">{error}</p>
        <Button onClick={refresh}>Retry session</Button>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <Inventory session={session} />
    </Shell>
  );
}
