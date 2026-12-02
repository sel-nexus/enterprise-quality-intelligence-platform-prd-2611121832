/** Preserve Vital Integrity in a full backend-driven demand planning workspace. */
import { useEffect, useState } from "react";
import { Navigate, Link, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { InventoryExport } from "../reporting/InventoryExport";
import { Button } from "../../components/Button";
import * as client from "./client";
import { CapacityMetrics } from "../capacity/CapacityPage";
const statuses = [
  "New",
  "In Review",
  "Queued",
  "Approved",
  "In Progress",
  "On Hold",
  "Delivered",
  "Closed",
];
const flow = {
  New: ["In Review"],
  "In Review": ["Queued", "On Hold"],
  Queued: ["On Hold"],
  Approved: ["In Progress", "On Hold"],
  "In Progress": ["Delivered", "On Hold"],
  "On Hold": ["In Review"],
  Delivered: ["Closed"],
  Closed: [],
};
/** Keep field identities stable with native accessible semantics. */
function Field({
  name,
  label,
  value,
  onChange,
  options,
  type = "text",
  required = false,
}) {
  return (
    <label className="field">
      {label}
      {options ? (
        <select
          aria-label={label}
          value={value ?? ""}
          onChange={(e) => onChange(name, e.target.value)}
          required={required}
        >
          <option value="">Select</option>
          {options.map((x) => (
            <option key={x.id ?? x} value={x.id ?? x}>
              {x.name ?? x}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-label={label}
          type={type}
          value={value ?? ""}
          onChange={(e) => onChange(name, e.target.value)}
          required={required}
          aria-required={required}
        />
      )}
    </label>
  );
}
Field.propTypes = {
  name: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.any,
  onChange: PropTypes.func.isRequired,
  options: PropTypes.array,
  type: PropTypes.string,
  required: PropTypes.bool,
};
/** Render real records consistently across queues, roadmap and intake feed. */
function Records({ rows, onSelect }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {[
              "Initiative",
              "Portfolio",
              "Type",
              "Status",
              "Go Live",
              "Risk",
              "FTE",
            ].map((x) => (
              <th key={x} scope="col">
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <button onClick={() => onSelect(row.id)}>
                  {row.initiativeName}
                </button>
              </td>
              <td>{row.portfolio.name}</td>
              <td>{row.requestType}</td>
              <td>{row.status}</td>
              <td>{row.targetGoLiveDate.slice(0, 10)}</td>
              <td>
                {row.riskLevel}: {row.riskReasons.join(", ")}
              </td>
              <td>{row.estimatedFte}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No demand matches this view.</p>}
    </div>
  );
}
Records.propTypes = {
  rows: PropTypes.array.isRequired,
  onSelect: PropTypes.func.isRequired,
};
/** Provide full intake and triage fields with safe attachment metadata only. */
function Intake({ row, choices, busy, onSave }) {
  const [data, setData] = useState(() =>
    row
      ? {
          ...row,
          requestedDate: row.requestedDate.slice(0, 10),
          targetGoLiveDate: row.targetGoLiveDate.slice(0, 10),
          attachments: JSON.stringify(row.attachments),
        }
      : {
          initiativeName: "",
          requestType: client.types[0],
          resourceSource: "Employee",
          segmentId: "",
          portfolioId: "",
          applicationId: "",
          businessPriority: "Medium",
          riskLevel: "Medium",
          estimatedFte: "1.00",
          expectedValue: "",
          requestedDate: new Date().toISOString().slice(0, 10),
          targetGoLiveDate: "",
          notes: "",
          attachments: "[]",
        },
  );
  const [error, setError] = useState("");
  const change = (name, value) =>
    setData((old) => ({
      ...old,
      [name]: value,
      ...(name === "segmentId" ? { portfolioId: "", applicationId: "" } : {}),
    }));
  async function submit(e) {
    e.preventDefault();
    try {
      const fields = [
        "initiativeName",
        "requestType",
        "resourceSource",
        "segmentId",
        "portfolioId",
        "businessPriority",
        "riskLevel",
        "estimatedFte",
        "expectedValue",
        "notes",
      ];
      const body = Object.fromEntries(fields.map((k) => [k, data[k] ?? ""]));
      body.applicationId = data.applicationId || null;
      body.requestedDate = new Date(data.requestedDate).toISOString();
      body.targetGoLiveDate = new Date(data.targetGoLiveDate).toISOString();
      for (const k of [
        "dependencies",
        "skillRequirements",
        "environmentRequirements",
        "testDataRequirements",
        "riskReasons",
      ])
        body[k] = Array.isArray(data[k])
          ? data[k]
          : (data[k] ?? "")
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean);
      body.attachments = JSON.parse(data.attachments);
      if (row) {
        body.version = row.version;
        body.reason = data.reason || "Explicit triage edit";
      }
      await onSave(body);
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <form className="card demand-form" onSubmit={submit}>
      <h2>{row ? "Triage / edit demand" : "Submit new intake"}</h2>
      <div className="form-grid">
        {[
          ["initiativeName", "Initiative Name"],
          ["estimatedFte", "Estimated FTE"],
          ["expectedValue", "Expected Value / Business Outcome"],
        ].map(([name, label]) => (
          <Field
            key={name}
            name={name}
            label={label}
            value={data[name]}
            onChange={change}
            required
          />
        ))}
        <Field
          name="requestType"
          label="Request Type"
          value={data.requestType}
          options={client.types}
          onChange={change}
          required
        />
        <Field
          name="resourceSource"
          label="Resource Source"
          value={data.resourceSource}
          options={["Employee", "Fieldglass"]}
          onChange={change}
        />
        <Field
          name="segmentId"
          label="Segment"
          value={data.segmentId}
          options={[
            ...new Map(
              choices.portfolios.map((p) => [
                p.segmentId,
                { id: p.segmentId, name: p.name },
              ]),
            ).values(),
          ]}
          onChange={change}
          required
        />
        <Field
          name="portfolioId"
          label="Portfolio"
          value={data.portfolioId}
          options={choices.portfolios.filter(
            (p) => p.segmentId === data.segmentId,
          )}
          onChange={change}
          required
        />
        <Field
          name="applicationId"
          label="Application"
          value={data.applicationId}
          options={choices.applications.filter(
            (a) => a.segmentId === data.segmentId,
          )}
          onChange={change}
        />
        {[
          ["businessPriority", "Business Priority"],
          ["riskLevel", "Risk Level"],
        ].map(([name, label]) => (
          <Field
            key={name}
            name={name}
            label={label}
            value={data[name]}
            options={["High", "Medium", "Low"]}
            onChange={change}
            required
          />
        ))}
        <Field
          name="requestedDate"
          label="Requested Date"
          type="date"
          value={data.requestedDate}
          onChange={change}
          required
        />
        <Field
          name="targetGoLiveDate"
          label="Target Go Live Date"
          type="date"
          value={data.targetGoLiveDate}
          onChange={change}
          required
        />
        {[
          ["dependencies", "Dependencies"],
          ["skillRequirements", "Skill Requirements"],
          ["environmentRequirements", "Environment Requirements"],
          ["testDataRequirements", "Test Data Requirements"],
          ["riskReasons", "Risk Reasons"],
        ].map(([name, label]) => (
          <Field
            key={name}
            name={name}
            label={label + " (comma separated)"}
            value={
              Array.isArray(data[name]) ? data[name].join(", ") : data[name]
            }
            onChange={change}
          />
        ))}
      </div>
      <label className="field">
        Notes
        <textarea
          value={data.notes ?? ""}
          onChange={(e) => change("notes", e.target.value)}
        />
      </label>
      <label className="field">
        Attachments (JSON metadata only)
        <textarea
          value={data.attachments}
          onChange={(e) => change("attachments", e.target.value)}
        />
      </label>
      <p>
        HTTPS links only. No file upload, sensitive identifiers or credentials.
        Risk reasons: Capacity shortage, Skilled resources, Multiple
        dependencies, Environment readiness, Manual testing bandwidth.
      </p>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>Save demand</Button>
    </form>
  );
}
Intake.propTypes = {
  row: PropTypes.object,
  choices: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
};
/** Operate lifecycle and routed review with explicit reasons and current versions. */
function Review({ row, choices, busy, onAction, userId }) {
  const [reason, setReason] = useState("");
  const [ownerId, setOwner] = useState("");
  const [teamId, setTeam] = useState("");
  const [fte, setFte] = useState("");
  const [funded, setFunded] = useState(false);
  const allowed = row.allowedTransitions ?? flow[row.status] ?? [];
  const [target, setTarget] = useState(allowed[0] ?? "");
  const approval = row.approvals.find(
    (a) => a.status === "Pending" && a.demandVersion === row.version,
  );
  return (
    <section className="card">
      <h2>Lifecycle / review</h2>
      <p>
        {row.status} · Approval: {row.approvalStatus} · Requestor:{" "}
        {row.requestor.name} · Version {row.version}
      </p>
      <p>
        Owner: {row.owner?.name ?? "Unassigned"} · Squad:{" "}
        {row.team?.name ?? "Unassigned"} · Committed FTE: {row.committedFte}
      </p>
      <label className="field">
        Action reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {allowed.length > 0 && (
        <>
          <label className="field">
            Next status
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {allowed.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {target === "In Progress" && (
            <>
              <label className="field">
                Assigned Owner
                <select
                  value={ownerId}
                  onChange={(e) => setOwner(e.target.value)}
                >
                  <option value="">Select</option>
                  {choices.owners
                    .filter(
                      (x) =>
                        !x.contexts ||
                        x.contexts.some(
                          (c) =>
                            c.segmentId === row.segmentId &&
                            (!c.applicationId ||
                              c.applicationId === row.applicationId),
                        ),
                    )
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                Assigned Team/Squad
                <select
                  value={teamId}
                  onChange={(e) => setTeam(e.target.value)}
                >
                  <option value="">Select</option>
                  {choices.portfolios
                    .find((p) => p.id === row.portfolioId)
                    ?.teams.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                Committed FTE
                <input value={fte} onChange={(e) => setFte(e.target.value)} />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={funded}
                  onChange={(e) => setFunded(e.target.checked)}
                />
                Funding confirmed
              </label>
            </>
          )}
          <Button
            disabled={
              busy ||
              !reason.trim() ||
              (target === "In Progress" &&
                (!ownerId ||
                  !teamId ||
                  !funded ||
                  !/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(fte) ||
                  Number(fte) <= 0 ||
                  Number(fte) > Number(row.estimatedFte)))
            }
            onClick={() =>
              onAction("transition", {
                version: row.version,
                status: target,
                reason,
                ...(target === "In Progress"
                  ? { ownerId, teamId, committedFte: fte, funded }
                  : {}),
              })
            }
          >
            Apply transition
          </Button>
        </>
      )}
      {row.canEdit !== false &&
        row.status === "Queued" &&
        row.approvalStatus !== "Pending" && (
          <Button
            disabled={busy || !reason}
            onClick={() =>
              onAction("requestApproval", { version: row.version, reason })
            }
          >
            Request approval
          </Button>
        )}
      {approval && <p>Routed reviewer: {approval.reviewer.name}</p>}
      {row.canReview !== false &&
        row.requestorId !== userId &&
        approval?.reviewerId === userId &&
        ["Approved", "Rejected"].map((decision) => (
          <Button
            key={decision}
            disabled={busy || !reason}
            onClick={() =>
              onAction(
                "decide",
                { version: approval.version, decision, reason },
                approval.id,
              )
            }
          >
            {decision === "Approved" ? "Approve demand" : "Reject demand"}
          </Button>
        ))}
      <h3>Audit History</h3>
      <ol>
        {row.history.map((h) => (
          <li key={h.id}>
            v{h.version} {h.action}: {h.reason} · {h.createdAt}
          </li>
        ))}
      </ol>
    </section>
  );
}
Review.propTypes = {
  row: PropTypes.object.isRequired,
  choices: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  onAction: PropTypes.func.isRequired,
  userId: PropTypes.string.isRequired,
};
/** Render an FTE-weighted donut with a complete non-color-dependent legend. */
export function Pipeline({ pipeline, totalFte }) {
  const colors = [
    "var(--primary)",
    "var(--living-green)",
    "var(--muted)",
    "var(--success)",
    "var(--nav-text)",
  ];
  const total = Number(totalFte);
  let offset = 0;
  return (
    <figure aria-label="Demand pipeline FTE distribution">
      <svg
        viewBox="0 0 120 120"
        width="200"
        height="200"
        role="img"
        aria-label={
          total > 0
            ? `${totalFte} FTE across pipeline stages; see legend`
            : "No demand FTE; percentages unavailable"
        }
      >
        <circle
          cx="60"
          cy="60"
          r="44"
          fill="none"
          stroke="var(--border)"
          strokeWidth="16"
        />
        {pipeline.map((x, i) => {
          const share = total > 0 ? (Number(x.fte) / total) * 100 : 0;
          const start = offset;
          offset += share;
          return (
            <circle
              key={x.name}
              cx="60"
              cy="60"
              r="44"
              fill="none"
              stroke={colors[i % colors.length]}
              strokeWidth="16"
              pathLength="100"
              strokeDasharray={`${share} ${100 - share}`}
              strokeDashoffset={-start}
              transform="rotate(-90 60 60)"
            />
          );
        })}
        <text
          x="60"
          y="60"
          textAnchor="middle"
          fill="currentColor"
          fontSize="12"
        >
          {totalFte} FTE
        </text>
      </svg>
      <figcaption>
        <ul aria-label="Pipeline legend">
          {pipeline.map((x, i) => (
            <li key={x.name}>
              <span
                aria-hidden="true"
                style={{
                  display: "inline-block",
                  width: 12,
                  height: 12,
                  background: colors[i % colors.length],
                  marginRight: 8,
                }}
              />
              {x.name}: {x.count} initiatives · {x.fte} FTE ·{" "}
              {x.percentage === null
                ? "Percentage unavailable (no demand FTE)"
                : `${x.percentage}%`}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
Pipeline.propTypes = {
  pipeline: PropTypes.array.isRequired,
  totalFte: PropTypes.string.isRequired,
};

/** Coordinate URL filters, persisted rereads and conflict recovery without browser records. */
export default function DemandPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [inventory, setInventory] = useState(null);
  const [summary, setSummary] = useState(null);
  const [row, setRow] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [tick, setTick] = useState(0);
  const view = params.get("view") ?? "home";
  const id = params.get("id");
  const key = params.toString();
  useEffect(() => {
    if (!session) return;
    if (!params.has("from")) {
      const next = new URLSearchParams(params);
      next.set("from", new Date(Date.now() - 30 * 86400000).toISOString());
      next.set("to", new Date().toISOString());
      setParams(next, { replace: true });
      return;
    }
    let active = true;
    async function load() {
      setBusy(true);
      try {
        const filters = Object.fromEntries(params);
        delete filters.id;
        filters.view = view;
        const [items, metrics, detail] = await Promise.all([
          client.list(filters),
          client.summary({ ...filters, view: "all" }),
          id ? client.detail(id) : null,
        ]);
        if (active) {
          setInventory(items);
          setSummary(metrics);
          setRow(detail);
          setError("");
        }
      } catch (e) {
        if (active) {
          setError(e.message);
          setInventory(null);
          setSummary(null);
          setRow(null);
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [session, key, tick]);
  if (loading) return <main id="main">Loading session…</main>;
  if (!session) return <Navigate to="/login" replace />;
  const update = (name, value) => {
    const next = new URLSearchParams(params);
    value ? next.set(name, value) : next.delete(name);
    if (name !== "id") next.delete("id");
    if (!["id", "page"].includes(name)) next.set("page", "1");
    if (name === "segmentId") {
      next.delete("portfolioId");
      next.delete("applicationId");
      next.delete("ownerId");
    }
    setParams(next);
  };
  async function mutate(action, body, approvalId) {
    setBusy(true);
    setError("");
    try {
      const saved =
        action === "create"
          ? await client.create(body)
          : action === "decide"
            ? await client.decide(approvalId, body)
            : await client[action](row.id, body);
      if (action === "create") update("id", saved.id);
      setNotice("Demand saved. Current persisted data reloaded.");
      setTick((x) => x + 1);
      window.dispatchEvent(new Event("eqip:notifications-changed"));
    } catch (e) {
      setError(e.status === 409 ? "Conflict: " + e.message : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell>
      <main id="main" className="page demand-page">
        <h1>{client.views[view] ?? "Demand Management"}</h1>
        <InventoryExport
          category="demand-capacity"
          inventoryKind="demand"
          params={params}
        />
        <nav
          aria-label="Demand views"
          className="demand-nav page-view-nav"
          tabIndex={0}
        >
          {Object.entries(client.views).map(([value, label]) => {
            const next = new URLSearchParams(params);
            next.set("view", value);
            next.delete("id");
            next.set("page", "1");
            return (
              <Link
                key={value}
                to={"/demand?" + next}
                aria-current={view === value ? "page" : undefined}
              >
                {label}
              </Link>
            );
          })}
        </nav>
        {summary && ["home", "insights"].includes(view) && (
          <section aria-label="Demand at a glance" className="page-scorecard">
            <h2>Next 90 days</h2>
            <div className="demand-metrics">
              <section className="card">
                <h3>Total Demand</h3>
                <strong>{summary.totalFte} FTE</strong>
                <p>Prior90 delta {summary.deltaFte} FTE</p>
              </section>
              <section className="card">
                <h3>Committed Demand</h3>
                <strong>{summary.committedFte} FTE</strong>
              </section>
              <section className="card">
                <h3>At Risk Initiatives</h3>
                <strong>{summary.atRisk.length}</strong>
              </section>
            </div>
          </section>
        )}
        <section className="page-filters" aria-label="Demand filters">
          <div className="page-primary-filters">
            <label>
              Global demand search
              <input
                value={params.get("q") ?? ""}
                onChange={(e) => update("q", e.target.value)}
              />
            </label>
            <label>
              Segment
              <select
                value={params.get("segmentId") ?? ""}
                onChange={(e) => update("segmentId", e.target.value)}
              >
                <option value="">All authorized</option>
                {inventory?.choices.portfolios.map((p) => (
                  <option key={p.id} value={p.segmentId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details className="page-advanced-filters">
            <summary>Advanced filters · Details</summary>
            <div className="page-filter-grid">
              <label>
                Portfolio
                <select
                  value={params.get("portfolioId") ?? ""}
                  onChange={(e) => update("portfolioId", e.target.value)}
                >
                  <option value="">All authorized</option>
                  {inventory?.choices.portfolios.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {[
                [
                  "applicationId",
                  "Application",
                  inventory?.choices.applications ?? [],
                ],
                ["ownerId", "Owner", inventory?.choices.owners ?? []],
                ["requestType", "Request type", client.types],
                ["riskLevel", "Risk level", ["High", "Medium", "Low"]],
                [
                  "resourceSource",
                  "Resource source",
                  ["Employee", "Fieldglass"],
                ],
                [
                  "sort",
                  "Sort by",
                  [
                    "createdAt",
                    "targetGoLiveDate",
                    "initiativeName",
                    "estimatedFte",
                  ],
                ],
                ["direction", "Sort direction", ["asc", "desc"]],
              ].map(([name, label, options]) => (
                <label key={name}>
                  {label}
                  <select
                    value={params.get(name) ?? ""}
                    onChange={(e) => update(name, e.target.value)}
                  >
                    <option value="">Default / all authorized</option>
                    {options.map((x) => (
                      <option key={x.id ?? x} value={x.id ?? x}>
                        {x.name ?? x}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                Status
                <select
                  value={params.get("status") ?? ""}
                  onChange={(e) => update("status", e.target.value)}
                >
                  <option value="">Context default</option>
                  {statuses.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Date range
                <select
                  defaultValue="30"
                  onChange={(e) => {
                    const next = new URLSearchParams(params);
                    if (e.target.value !== "custom") {
                      next.set(
                        "from",
                        new Date(
                          Date.now() - Number(e.target.value) * 86400000,
                        ).toISOString(),
                      );
                      next.set("to", new Date().toISOString());
                    }
                    setParams(next);
                  }}
                >
                  {[7, 30, 60, 90].map((x) => (
                    <option key={x} value={x}>
                      Last {x} Days
                    </option>
                  ))}
                  <option value="custom">Custom range</option>
                </select>
              </label>
              {["from", "to"].map((name) => (
                <label key={name}>
                  {name === "from" ? "From date" : "To date"}
                  <input
                    type="date"
                    value={params.get(name)?.slice(0, 10) ?? ""}
                    onChange={(e) =>
                      update(
                        name,
                        e.target.value
                          ? new Date(
                              e.target.value +
                                (name === "to"
                                  ? "T23:59:59.999Z"
                                  : "T00:00:00.000Z"),
                            ).toISOString()
                          : "",
                      )
                    }
                  />
                </label>
              ))}
            </div>
          </details>
          <Button
            variant="secondary"
            onClick={() => setTick((x) => x + 1)}
            disabled={busy}
          >
            Reload current data
          </Button>
        </section>
        {error && (
          <p role="alert">
            {error}{" "}
            <Button onClick={() => setTick((x) => x + 1)}>
              Reload after conflict / retry
            </Button>
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">Loading demand…</p>}
        {summary && ["home", "insights"].includes(view) && (
          <>
            <section className="card">
              <h2>Demand pipeline</h2>
              <Pipeline
                pipeline={summary.pipeline}
                totalFte={summary.totalFte}
              />
            </section>
            <section className="card">
              <h2>Portfolio demand ranking</h2>
              {summary.portfolios.map((x) => (
                <p key={x.id}>
                  {x.name}: {x.fte} FTE
                </p>
              ))}
            </section>
            <h2>Upcoming at-risk initiatives</h2>
            <Records
              rows={summary.atRisk}
              onSelect={(id) => update("id", id)}
            />
            <h2>Recent intake feed</h2>
            <Records
              rows={summary.recentIntake}
              onSelect={(id) => update("id", id)}
            />
            <p>
              Capacity-derived advisory recommendations are simulated and
              require human decisions.{" "}
              <Link to="/agents?view=review">View Recommendations</Link>
            </p>
          </>
        )}
        {summary && ["home", "capacity", "forecast"].includes(view) && (
          <section className="card">
            <h2>Capacity Overview / Demand versus Capacity</h2>
            <p>
              Capacity Utilization, Available / Over Capacity FTE, Demand
              Shortage and rolling 12-month forecast: {summary.capacity.status}.
            </p>
            <CapacityMetrics data={summary.capacity} />
            <Link to="/capacity">Open capacity forecast and scenarios</Link>
          </section>
        )}
        {inventory && (
          <>
            {view === "intake" && !row && inventory.canCreate !== false && (
              <Intake
                choices={inventory.choices}
                busy={busy}
                onSave={(body) => mutate("create", body)}
              />
            )}
            {!["home", "insights", "intake", "capacity"].includes(view) && (
              <p>
                {
                  {
                    all: "All authorized demand, with explicit filters.",
                    portfolio: "Demand grouped by its assigned portfolio.",
                    queue: "New and in-review intake awaiting triage.",
                    backlog: "Queued and on-hold work awaiting prioritization.",
                    approved:
                      "Approved and in-progress work, with funding tracked separately.",
                    roadmap:
                      "Recorded target-date roadmap, not a capacity commitment.",
                    forecast:
                      "Recorded initiative target dates, not a predictive capacity forecast.",
                    resource: "Employee and Fieldglass resource intake.",
                    fieldglass: "Fieldglass resource intake only.",
                  }[view]
                }
              </p>
            )}
            {!row && ["portfolio", "roadmap", "forecast"].includes(view) && (
              <section aria-label="Contextual demand groups">
                {[
                  ...new Set(
                    inventory.items.map((x) =>
                      view === "portfolio"
                        ? x.portfolio.name
                        : x.targetGoLiveDate.slice(0, 7),
                    ),
                  ),
                ]
                  .sort()
                  .map((group) => (
                    <section key={group}>
                      <h2>{group}</h2>
                      <Records
                        rows={inventory.items.filter(
                          (x) =>
                            (view === "portfolio"
                              ? x.portfolio.name
                              : x.targetGoLiveDate.slice(0, 7)) === group,
                        )}
                        onSelect={(id) => update("id", id)}
                      />
                    </section>
                  ))}
                <p>
                  Groups cover the current page; use pagination for the full
                  filtered inventory.
                </p>
              </section>
            )}
            <h2>{row ? row.initiativeName : "Demand inventory"}</h2>
            {row ? (
              <>
                <Review
                  key={row.id + row.version}
                  row={row}
                  choices={inventory.choices}
                  userId={session.user.id}
                  busy={busy}
                  onAction={(action, body, approvalId) =>
                    mutate(action, body, approvalId)
                  }
                />
                {row.canEdit !== false &&
                  !["Approved", "In Progress", "Delivered", "Closed"].includes(
                    row.status,
                  ) && (
                    <Intake
                      key={"intake-" + row.id + row.version}
                      row={row}
                      choices={inventory.choices}
                      busy={busy}
                      onSave={(body) => mutate("patch", body)}
                    />
                  )}
                <p>Expected outcome: {row.expectedValue}</p>
                <p>
                  Dependencies: {row.dependencies.join(", ")} · Skills:{" "}
                  {row.skillRequirements.join(", ")} · Environment:{" "}
                  {row.environmentRequirements.join(", ")} · Data:{" "}
                  {row.testDataRequirements.join(", ")}
                </p>
                <p>Notes: {row.notes}</p>
                <ul>
                  {row.attachments.map((x, i) => (
                    <li key={i}>
                      <a href={x.url} rel="noopener noreferrer" target="_blank">
                        {x.name}
                      </a>{" "}
                      — {x.description}
                    </li>
                  ))}
                </ul>
                <Button onClick={() => update("id", "")}>
                  Back to inventory
                </Button>
              </>
            ) : (
              <Records
                rows={inventory.items}
                onSelect={(id) => update("id", id)}
              />
            )}
            <p>
              {inventory.total} demand records · Page {inventory.page}
            </p>
            <Button
              disabled={inventory.page <= 1}
              onClick={() => update("page", String(inventory.page - 1))}
            >
              Previous
            </Button>
            <Button
              disabled={inventory.page * inventory.pageSize >= inventory.total}
              onClick={() => update("page", String(inventory.page + 1))}
            >
              Next
            </Button>
          </>
        )}
      </main>
    </Shell>
  );
}
