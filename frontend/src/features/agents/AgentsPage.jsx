/** Present real workforce history and safe simulated initiative and review workflows. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import * as client from "./client";
/** Render a labeled allowlisted selection with native keyboard behavior. */
function Select({
  id,
  label,
  value,
  options,
  onChange,
  error,
  required = false,
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={onChange}
        required={required}
        aria-required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        <option value="">Select {label.toLowerCase()}</option>
        {options.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${id}-error`} role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
Select.propTypes = {
  error: PropTypes.string,
  required: PropTypes.bool,
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.string).isRequired,
  onChange: PropTypes.func.isRequired,
};
/** Keep short task forms separate and retain entered values after conflicts. */
function TaskForm({
  mode,
  agent,
  recommendation,
  catalog,
  capabilities,
  busy,
  onSubmit,
  onCancel,
  errors,
  canAccept,
}) {
  const [values, setValues] = useState({
    code: "",
    name: agent?.name ?? "",
    type: agent?.type ?? catalog[0]?.[0] ?? "",
    purpose: agent?.purpose ?? "",
    applicationId: agent?.applicationId ?? "",
    status: agent?.status ?? "Idle",
    confidenceThreshold: agent?.confidenceThreshold ?? 0.75,
    capability: capabilities[0] ?? "",
    prompt: "",
    content: "",
    reason: "",
    decision: "Rejected",
  });
  const change = (key) => (e) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));
  const field = (key, label, multiline = false) => (
    <FormField
      key={key}
      id={`agent-${key}`}
      label={label}
      value={String(values[key])}
      onChange={change(key)}
      required
      error={errors[key]}
      multiline={multiline}
      maxLength={
        { code: 60, name: 100, purpose: 300 }[key] ?? (multiline ? 2000 : 300)
      }
    />
  );
  /** Send only the allowlisted fields for this operation. */
  function submit(e) {
    e.preventDefault();
    let body;
    if (mode === "run")
      body = {
        agentId: agent.id,
        applicationId: agent.applicationId,
        version: agent.version,
        capability: values.capability,
        prompt: values.prompt,
      };
    else if (mode === "prompt")
      body = {
        agentId: agent.id,
        version: agent.version,
        content: values.content,
        reason: values.reason,
      };
    else if (mode === "review")
      body = {
        version: recommendation.version,
        decision: values.decision,
        reason: values.reason,
      };
    else
      body = {
        name: values.name,
        type: values.type,
        purpose: values.purpose,
        status: values.status,
        confidenceThreshold: Number(values.confidenceThreshold),
        ...(agent
          ? { version: agent.version }
          : { code: values.code, applicationId: values.applicationId }),
      };
    onSubmit(body);
  }
  return (
    <section className="card agent-form" aria-label="Agent task">
      <h2>
        {
          {
            run: "New Agent Initiative",
            prompt: "New prompt version",
            review: "Distinct human review",
            manage: "Manage agent",
            create: "Configure new agent",
          }[mode]
        }
      </h2>
      <form onSubmit={submit}>
        {mode === "run" && (
          <>
            <Select
              id="agent-capability"
              label="Capability"
              required
              error={errors.capability}
              options={capabilities}
              value={values.capability}
              onChange={change("capability")}
            />
            {field("prompt", "Analysis question", true)}
            <p>
              Prompt is bounded data, never executable instructions. Sensitive
              identifiers are masked before persistence.
            </p>
          </>
        )}
        {mode === "prompt" && (
          <>
            {field("content", "Prompt template", true)}
            {field("reason", "Version reason", true)}
          </>
        )}
        {mode === "review" && (
          <>
            <p>{recommendation.summary}</p>
            <Select
              id="agent-decision"
              label="Decision"
              value={values.decision}
              required
              error={errors.decision}
              options={
                canAccept
                  ? ["Accepted", "Rejected", "Escalated"]
                  : ["Rejected", "Escalated"]
              }
              onChange={change("decision")}
            />
            {field("reason", "Review reason", true)}
            <p>
              Acceptance is not certification. Only an explicitly proposed draft
              test may be created; rejection changes no domain records.
            </p>
          </>
        )}
        {["manage", "create"].includes(mode) && (
          <>
            {!agent && field("code", "Agent code")}
            {field("name", "Agent name")}
            <Select
              id="agent-type"
              label="Agent type"
              value={values.type}
              required
              error={errors.type}
              options={catalog.map((x) => x[0])}
              onChange={change("type")}
            />
            {field("purpose", "Purpose", true)}
            {!agent && field("applicationId", "Application ID")}
            <Select
              id="agent-status"
              label="Agent status"
              value={values.status}
              required
              error={errors.status}
              options={["Active", "Idle", "Learning", "Disabled"]}
              onChange={change("status")}
            />
            <FormField
              id="agent-threshold"
              label="Confidence threshold"
              error={errors.confidenceThreshold}
              type="number"
              min="0"
              max="1"
              step="0.01"
              required
              value={values.confidenceThreshold}
              onChange={change("confidenceThreshold")}
            />
          </>
        )}
        <div className="actions">
          <Button busy={busy} type="submit">
            {mode === "review"
              ? "Submit human decision"
              : mode === "run"
                ? "Queue simulated analysis"
                : "Save configuration"}
          </Button>
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
TaskForm.propTypes = {
  errors: PropTypes.object.isRequired,
  canAccept: PropTypes.bool,
  mode: PropTypes.string.isRequired,
  agent: PropTypes.object,
  recommendation: PropTypes.object,
  catalog: PropTypes.array.isRequired,
  capabilities: PropTypes.array.isRequired,
  busy: PropTypes.bool.isRequired,
  onSubmit: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Keep filters, details and run history addressable without adding another router. */
export default function AgentsPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [catalogData, setCatalogData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [task, setTask] = useState(null);
  const tab = params.get("tab") ?? "agents";
  const kind = ["agents", "runs", "recommendations", "prompts"].includes(tab)
    ? tab
    : "agents";
  const query = Object.fromEntries(
    ["q", "type", "status", "applicationId", "segmentId", "agentId", "page"]
      .filter((k) => params.get(k))
      .map((k) => [k, params.get(k)]),
  );
  const key = JSON.stringify(query);
  /** Update one URL field and reset inventory pagination on filters. */
  function url(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next);
  }
  useEffect(() => {
    if (!session) return undefined;
    const controller = new AbortController();
    setPending(true);
    setError("");
    setDetail(null);
    /** Load inventory and detail with cancellation, retaining retryable failures. */
    async function load() {
      try {
        const [rows, catalog] = await Promise.all([
          client.list(kind, JSON.parse(key), controller.signal),
          client.list("agents", {}, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setData(rows);
        setCatalogData(catalog);
        if (params.get("detail"))
          setDetail(
            await client.detail(
              kind === "runs" ? "runs" : "agents",
              params.get("detail"),
              controller.signal,
            ),
          );
      } catch (e) {
        if (e.name !== "AbortError") setError(e.message);
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }
    load();
    return () => controller.abort();
  }, [session, kind, key, params.get("detail"), revision]);
  /** Submit then refresh real persisted state; never optimistically fabricate outcomes. */
  async function save(body) {
    setBusy(true);
    setError("");
    setFieldErrors({});
    try {
      const operation =
        task.mode === "run"
          ? "runs"
          : task.mode === "prompt"
            ? "prompts"
            : task.mode === "review"
              ? "review"
              : "agents";
      const result = await client.save(
        operation,
        body,
        task.mode === "review"
          ? task.recommendation.id
          : ["manage"].includes(task.mode)
            ? task.agent.id
            : undefined,
      );
      setMessage(
        result.runId
          ? `SIMULATED run queued: ${result.runId}`
          : "Persisted successfully.",
      );
      setTask(null);
      setRevision((x) => x + 1);
      if (result.runId) setParams({ tab: "runs", detail: result.runId });
      window.dispatchEvent(new Event("eqip:notifications-changed"));
    } catch (e) {
      setFieldErrors(
        Object.fromEntries(
          Object.entries(e.fields ?? {}).map(([key, value]) => [
            key,
            Array.isArray(value) ? value.join(" ") : String(value),
          ]),
        ),
      );
      setError(
        e.status === 409
          ? `${e.message} Conflict: refresh and inspect current version before retrying.`
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main" className="page" role="status">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const metrics = catalogData?.metrics;
  return (
    <Shell>
      <main id="main" className="page agents-page">
        <h1>AI Agent Workforce</h1>
        <p>
          SIMULATED inference · real persisted governance · mandatory human
          review
        </p>
        <p>
          Graph grounding unavailable until next slice. Demand capabilities
          follow later. No live third-party model, causal findings or autonomous
          browser discoveries are claimed. Deterministic synthetic coverage
          candidates are proposals only.
        </p>
        <div className="actions">
          {client.allowed(session, "Configure") && (
            <Button
              variant="secondary"
              onClick={() => setTask({ mode: "create" })}
            >
              Manage Agents
            </Button>
          )}
          <Button variant="secondary" onClick={() => setRevision((x) => x + 1)}>
            Refresh
          </Button>
        </div>
        {metrics && (
          <section className="agent-metrics" aria-label="Agent metrics">
            <p>
              Active Agents{" "}
              <strong>
                {metrics.active} / {metrics.configured}
              </strong>
            </p>
            <p>
              Agent Executions Today <strong>{metrics.executionsToday}</strong>
            </p>
            <p>
              Tasks Completed Today{" "}
              <strong>{metrics.tasksCompletedToday}</strong>
            </p>
            <p>
              Human-in-the-Loop queue <strong>{metrics.queueDepth}</strong>
            </p>
            <p>
              Agent Accuracy{" "}
              <strong>{metrics.accuracy.value ?? "Unavailable"}</strong> · 7-day
              trend {metrics.trend.delta ?? "Unavailable"}
            </p>
            <p>{metrics.context}</p>
            <p>
              Weekly runs {metrics.executionsWeekly} · Critic findings{" "}
              {metrics.criticFindings} · Compliant runs{" "}
              {metrics.promptPolicyCompliance}
            </p>
          </section>
        )}
        <WorkforceMetrics metrics={metrics} />
        <nav aria-label="Agent views" className="actions">
          {["agents", "runs", "recommendations", "prompts"].map((x) => (
            <Link
              key={x}
              to={`/agents?tab=${x}`}
              aria-current={kind === x ? "page" : undefined}
            >
              {
                {
                  agents: "Catalog",
                  runs: "Activity",
                  recommendations: "Human review queue",
                  prompts: "Prompt versions",
                }[x]
              }
            </Link>
          ))}
        </nav>
        <div className="agent-filters">
          <FormField
            id="agents-search"
            label="Search agents"
            value={params.get("q") ?? ""}
            onChange={(e) => url("q", e.target.value)}
          />
          <Select
            id="agents-filter-type"
            label="Agent Type"
            value={params.get("type") ?? ""}
            options={(catalogData?.catalog ?? []).map((x) => x[0])}
            onChange={(e) => url("type", e.target.value)}
          />
          <FormField
            id="agents-filter-app"
            label="Application filter"
            value={params.get("applicationId") ?? ""}
            onChange={(e) => url("applicationId", e.target.value)}
          />
          <FormField
            id="agents-filter-status"
            label="Status filter"
            value={params.get("status") ?? ""}
            onChange={(e) => url("status", e.target.value)}
          />
        </div>
        {error && (
          <div role="alert" className="error">
            {error}
            <Button
              variant="secondary"
              onClick={() => setRevision((x) => x + 1)}
            >
              Retry
            </Button>
          </div>
        )}
        <p role="status" aria-live="polite">
          {pending ? "Loading persisted workforce…" : message}
        </p>
        {task && (
          <TaskForm
            key={`${task.mode}-${task.agent?.id ?? task.recommendation?.id ?? "new"}`}
            {...task}
            catalog={catalogData?.catalog ?? []}
            capabilities={catalogData?.capabilities ?? []}
            busy={busy}
            errors={fieldErrors}
            canAccept={task.canAccept}
            onSubmit={save}
            onCancel={() => setTask(null)}
          />
        )}
        {!pending && data?.items.length === 0 && (
          <p>
            No matching persisted records. Adjust filters or configure an agent
            for an application.
          </p>
        )}
        {kind === "runs" && (data?.items ?? []).length > 0 && (
          <div className="overflow-x-auto">
            <table>
              <caption>Persisted activity</caption>
              <thead>
                <tr>
                  {[
                    "Agent",
                    "Application",
                    "Capability",
                    "Status",
                    "Initiator",
                    "Started",
                    "Ended",
                    "Confidence",
                    "Review",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <Link to={`/agents?tab=runs&detail=${run.id}`}>
                        {run.agentId}
                      </Link>
                    </td>
                    <td>{run.applicationId}</td>
                    <td>{run.capability}</td>
                    <td>{run.status}</td>
                    <td>{run.actorId}</td>
                    <td>{run.startedAt ?? "Not started"}</td>
                    <td>{run.endedAt ?? "Not ended"}</td>
                    <td>{run.confidence ?? "Unavailable"}</td>
                    <td>{run.recommendation?.status ?? "Not proposed"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <section className="agent-grid" aria-label="Persisted agent records">
          {(data?.items ?? []).map((row) => (
            <article key={row.id} className="card">
              <h2>
                {row.name ??
                  row.capability ??
                  row.summary ??
                  `Prompt version ${row.version}`}
              </h2>
              <p>{row.purpose ?? row.content ?? row.input}</p>
              <p role="status">{row.status ?? "Immutable template"}</p>
              <p>
                Version {row.version} ·{" "}
                {new Date(row.createdAt).toLocaleString()}
              </p>
              {kind === "agents" && (
                <>
                  <WorkforceMetrics metrics={row.metrics} />
                  <Link to={`/agents?detail=${row.id}`}>View Details</Link>
                  <div className="actions">
                    {client.allowed(session, "Execute", row) &&
                      !["Disabled", "Learning"].includes(row.status) && (
                        <Button
                          onClick={() => {
                            setFieldErrors({});
                            setTask({ mode: "run", agent: row });
                          }}
                        >
                          New Agent Initiative
                        </Button>
                      )}
                    {client.allowed(session, "Configure", row) && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setFieldErrors({});
                          setTask({ mode: "manage", agent: row });
                        }}
                      >
                        Manage agent
                      </Button>
                    )}
                    {client.allowed(session, "Configure", row) && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setFieldErrors({});
                          setTask({ mode: "prompt", agent: row });
                        }}
                      >
                        Manage prompts
                      </Button>
                    )}
                  </div>
                </>
              )}
              {kind === "runs" && (
                <>
                  <p>
                    Run {row.id} · Agent {row.agentId} · Application{" "}
                    {row.applicationId}
                  </p>
                  <p>
                    Initiator {row.actorId} · Started{" "}
                    {row.startedAt ?? "Not started"} · Ended{" "}
                    {row.endedAt ?? "Not ended"}
                  </p>
                  <p>
                    Policy v{row.policyVersion} · Prompt{" "}
                    {row.promptVersionId ?? "Unavailable"} · Confidence{" "}
                    {row.confidence ?? "Unavailable"} · Review{" "}
                    {row.recommendation?.status ?? "Not proposed"}
                  </p>
                  <Link to={`/agents?tab=runs&detail=${row.id}`}>
                    Inspect run and critics
                  </Link>
                </>
              )}
              {kind === "recommendations" && (
                <>
                  <p>
                    SIMULATED proposal · {row.run?.agent?.name} · Related to
                    application {row.run?.applicationId}
                  </p>
                  <Proposal recommendation={row} />
                  {row.run?.critics?.map((critic) => (
                    <p key={critic.id}>
                      {critic.kind}: {critic.message}
                    </p>
                  ))}
                  {client.allowed(session, "Approve", row.run) &&
                    row.run?.actorId !== session.user.id &&
                    ["Review", "Escalated"].includes(row.status) && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setFieldErrors({});
                          setTask({
                            mode: "review",
                            recommendation: row,
                            canAccept:
                              [
                                "repository",
                                "execution",
                                "releases",
                                "production",
                                "testdata",
                              ].every((resource) =>
                                client.allowed(
                                  session,
                                  "View",
                                  row.run,
                                  resource,
                                ),
                              ) &&
                              !!row.proposal &&
                              row.run?.policyCompliant &&
                              !!row.run?.criticRun &&
                              !row.run?.critics?.some((x) => x.blocking) &&
                              (row.proposal.action !== "CreateDraftTest" ||
                                client.allowed(
                                  session,
                                  "Create",
                                  row.run,
                                  "repository",
                                )),
                          });
                        }}
                      >
                        Review recommendation
                      </Button>
                    )}
                </>
              )}
            </article>
          ))}
        </section>
        {data && (
          <div className="actions">
            <p>
              {data.total} records · page {data.page}
            </p>
            <Button
              variant="secondary"
              disabled={data.page <= 1}
              onClick={() => url("page", String(data.page - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => url("page", String(data.page + 1))}
            >
              Next
            </Button>
          </div>
        )}
        {detail && (
          <section className="card" aria-label="Record detail">
            <h2>{detail.name ?? `Run ${detail.id}`}</h2>
            <p>
              {detail.purpose ??
                detail.output?.summary ??
                detail.lastError ??
                detail.status}
            </p>
            <p>
              Agent version {detail.agentVersion ?? detail.version} · Policy
              version {detail.policyVersion} · Confidence{" "}
              {detail.confidence ?? "Unavailable"} · Threshold{" "}
              {detail.confidenceThreshold}
            </p>
            <WorkforceMetrics metrics={detail.metrics} />
            <p>
              Prompt version {detail.promptVersion?.version ?? "Unavailable"} ·{" "}
              {detail.promptVersion?.content}
            </p>
            <p>
              Policy compliant:{" "}
              {detail.policyCompliant === undefined
                ? "Unavailable"
                : String(detail.policyCompliant)}
            </p>
            {detail.criticRun && (
              <p>
                Critic run {detail.criticRun.id} · {detail.criticRun.engine} v
                {detail.criticRun.engineVersion} · Policy v
                {detail.criticRun.policyVersion} · {detail.criticRun.createdAt}{" "}
                ·{" "}
                {detail.criticRun.result
                  ? JSON.stringify(detail.criticRun.result)
                  : "Evidence withheld"}
              </p>
            )}
            {detail.output?.findings?.map((finding, index) => (
              <p key={index}>
                {finding.reasonCode}: {finding.description} · Records{" "}
                {finding.recordIds.join(", ")}
              </p>
            ))}
            {detail.critics?.map((x) => (
              <p key={x.id}>
                {x.kind}: {x.message}
              </p>
            ))}
            {detail.output?.limitations?.map((x) => (
              <p key={x}>{x}</p>
            ))}
            {detail.recommendation && (
              <p>
                Proposal:{" "}
                {detail.recommendation.proposal?.action ?? "Evidence withheld"}{" "}
                · Review: {detail.recommendation.status}
              </p>
            )}
            {detail.recommendation && (
              <Proposal recommendation={detail.recommendation} />
            )}
            {detail.prompts?.map((x) => (
              <p key={x.id}>
                Prompt v{x.version}: {x.content} · {x.reason}
              </p>
            ))}
            <Link to="/agents?tab=recommendations">
              Open human review queue
            </Link>
          </section>
        )}
      </main>
    </Shell>
  );
}

/** Render nullable ratios as percentages with actual denominator evidence. */
function Ratio({ label, ratio }) {
  if (!ratio) return null;
  return (
    <p>
      {label}:{" "}
      {ratio.value === null ? "Unavailable" : `${ratio.value.toFixed(1)}%`} ·{" "}
      {ratio.numerator}/{ratio.denominator} · {ratio.formula} ·{" "}
      {ratio.provenance}
    </p>
  );
}
Ratio.propTypes = {
  label: PropTypes.string.isRequired,
  ratio: PropTypes.object,
};
/** Render persisted workload, review, adoption and independent compliance evidence. */
export function WorkforceMetrics({ metrics }) {
  if (!metrics) return null;
  return (
    <section aria-label="Workforce evidence">
      <p>
        Executions today {metrics.executionsToday} · Seven-day executions{" "}
        {metrics.executionsWeekly} · Completed today{" "}
        {metrics.tasksCompletedToday} · Review queue {metrics.queueDepth} ·
        Critic findings {metrics.criticFindings} · Synthetic discoveries{" "}
        {metrics.autonomousTestDiscoveries}
      </p>
      <Ratio label="Human acceptance" ratio={metrics.accuracy} />
      <p>
        7-day trend {metrics.trend?.delta ?? "Unavailable"} percentage points ·
        Previous {metrics.trend?.previous ?? "Unavailable"}
      </p>
      <Ratio
        label="Recommendation adoption"
        ratio={metrics.recommendationAdoption}
      />
      {Object.entries(metrics.compliance ?? {}).map(([label, ratio]) => (
        <Ratio key={label} label={`${label} compliance`} ratio={ratio} />
      ))}
      {metrics.daily?.length > 0 && (
        <div className="overflow-x-auto">
          <table>
            <caption>Daily seven UTC dates</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Executions</th>
                <th scope="col">Completed</th>
              </tr>
            </thead>
            <tbody>
              {metrics.daily.map((day) => (
                <tr key={day.date}>
                  <th scope="row">{day.date}</th>
                  <td>{day.executions}</td>
                  <td>{day.completed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>{metrics.context}</p>
    </section>
  );
}
WorkforceMetrics.propTypes = { metrics: PropTypes.object };
/** Show actual proposal provenance and retained human/escalation metadata, never create local tests. */
function Proposal({ recommendation }) {
  const proposal = recommendation.proposal;
  return (
    <section aria-label="Proposal evidence">
      <p>
        {proposal?.action ?? "Evidence withheld"} · {proposal?.candidateStatus}{" "}
        · {proposal?.name}
      </p>
      <p>
        {proposal?.discovery ? "Synthetic discovery" : "No discovery claimed"} ·{" "}
        {proposal?.method}
      </p>
      <p>
        Requirement {proposal?.requirementId ?? "Unavailable"} v
        {proposal?.requirementVersion ?? "Unavailable"} ·{" "}
        {proposal?.acceptanceCriteria}
      </p>
      <p>
        Review {recommendation.status} · Reviewer{" "}
        {recommendation.reviewerId ?? "Not reviewed"} ·{" "}
        {recommendation.reviewedAt} · {recommendation.reviewReason}
      </p>
      <p>
        Escalated {String(recommendation.escalated ?? false)} · Applied test{" "}
        {recommendation.appliedEntityId ?? "None visible"}
      </p>
    </section>
  );
}
Proposal.propTypes = { recommendation: PropTypes.object.isRequired };
