/** Extend Vital Integrity with a keyboard-accessible persisted relationship explorer. */
import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import * as client from "./client";
/** Render real graph topology and native selectable nodes with a list equivalent. */
function Topology({ nodes, edges, selected, onSelect }) {
  const positions = new Map(
    nodes.map((n, i) => [
      n.id,
      { x: 50 + (i % 5) * 180, y: 40 + Math.floor(i / 5) * 80 },
    ]),
  );
  return (
    <section aria-label="Interactive graph" className="graph-topology">
      <svg
        aria-hidden="true"
        viewBox={`0 0 900 ${Math.max(120, Math.ceil(nodes.length / 5) * 80)}`}
      >
        {edges.map((e) => {
          const a = positions.get(e.sourceId),
            b = positions.get(e.targetId);
          return a && b ? (
            <line key={e.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
          ) : null;
        })}
      </svg>
      <div className="graph-node-grid">
        {nodes.map((n) => (
          <button
            key={n.id}
            data-node-id={n.id}
            aria-pressed={selected === n.id}
            onClick={() => onSelect(n.id)}
          >
            <small>{n.kind}</small>
            <span>{n.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
Topology.propTypes = {
  nodes: PropTypes.array.isRequired,
  edges: PropTypes.array.isRequired,
  selected: PropTypes.string,
  onSelect: PropTypes.func.isRequired,
};
/** Keep a short review form independent from exploration state. */
function RelationForm({ nodes, selected, busy, onSave }) {
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState("Impact");
  const [reason, setReason] = useState("");
  const source = nodes.find((n) => n.id === selected);
  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        const to = nodes.find((n) => n.id === target);
        if (source && to)
          onSave({
            sourceId: source.id,
            targetId: to.id,
            sourceVersion: source.version,
            targetVersion: to.version,
            kind,
            reason,
          });
      }}
    >
      <h2>Add reviewed relationship</h2>
      <p>Source: {source?.label ?? "Select a node"}</p>
      <label htmlFor="graph-target">Target node</label>
      <select
        id="graph-target"
        required
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Select target</option>
        {nodes
          .filter((n) => n.id !== selected)
          .map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
      </select>
      <label htmlFor="graph-relation">Relationship</label>
      <select
        id="graph-relation"
        value={kind}
        onChange={(e) => setKind(e.target.value)}
      >
        {client.relationships.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <label htmlFor="graph-reason">Review rationale</label>
      <textarea
        id="graph-reason"
        required
        minLength={8}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button busy={busy} disabled={!source}>
        Save relationship
      </Button>
    </form>
  );
}
RelationForm.propTypes = {
  nodes: PropTypes.array.isRequired,
  selected: PropTypes.string,
  busy: PropTypes.bool.isRequired,
  onSave: PropTypes.func.isRequired,
};
/** Create contextual metadata without implying an upstream Team, Vendor or live Pipeline. */
function NodeForm({ applicationId, busy, onSave }) {
  const [kind, setKind] = useState("Team");
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState("");
  return (
    <form
      className="card"
      aria-label="Create contextual node"
      onSubmit={async (event) => {
        event.preventDefault();
        setFeedback("");
        const created = await onSave({
          applicationId,
          kind,
          key,
          name,
          reason,
        });
        if (created) {
          setFeedback(`${created.kind} context created: ${created.label}`);
          setKey("");
          setName("");
          setReason("");
        }
      }}
    >
      <h2>Create contextual node</h2>
      <p>
        Application:{" "}
        {applicationId ||
          "Select an application node or set the application filter"}
        . Metadata only; not a live upstream entity.
      </p>
      <label htmlFor="graph-context-kind">Context type</label>
      <select
        id="graph-context-kind"
        value={kind}
        onChange={(e) => setKind(e.target.value)}
      >
        {["Team", "Vendor", "Pipeline"].map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
      <label htmlFor="graph-context-key">Context key</label>
      <input
        id="graph-context-key"
        required
        aria-required="true"
        maxLength={200}
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <label htmlFor="graph-context-name">Context name</label>
      <input
        id="graph-context-name"
        required
        aria-required="true"
        maxLength={160}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <label htmlFor="graph-context-reason">Context rationale</label>
      <textarea
        id="graph-context-reason"
        required
        aria-required="true"
        minLength={8}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button
        busy={busy}
        disabled={
          !applicationId ||
          !key.trim() ||
          !name.trim() ||
          reason.trim().length < 8
        }
      >
        Create context
      </Button>
      {feedback && <p role="status">{feedback}</p>}
    </form>
  );
}
NodeForm.propTypes = {
  applicationId: PropTypes.string,
  busy: PropTypes.bool.isRequired,
  onSave: PropTypes.func.isRequired,
};
/** Preserve filters and selection in the URL, cancel obsolete requests and requery edits. */
export default function GraphPage() {
  const { session, loading, error: sessionError } = useSession();
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [text, setText] = useState(params.get("query") ?? "");
  const selected = params.get("nodeId") ?? "";
  const mode = params.get("mode") ?? "search";
  /** Update shareable state without discarding other filters. */
  function update(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  }
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setBusy(true);
    setError("");
    setResult(null);
    const body = Object.fromEntries(params);
    body.mode = mode;
    if (!body.nodeId && body.mode !== "search") body.mode = "search";
    client
      .query(body, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [session, params, refresh]);
  /** Expose failures without discarding form data, and fetch actual post-edit state. */
  async function save(body) {
    setBusy(true);
    setError("");
    try {
      await client.createEdge(body);
      setRefresh((x) => x + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  /** Preserve failed input and select the returned persisted identity after creation. */
  async function saveNode(body) {
    setBusy(true);
    setError("");
    try {
      const created = await client.createNode(body);
      const next = new URLSearchParams(params);
      next.set("applicationId", created.applicationId);
      next.set("nodeId", created.id);
      next.set("mode", "search");
      next.delete("query");
      next.delete("kind");
      setParams(next);
      setRefresh((x) => x + 1);
      return created;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  /** Retire only after explicit confirmation and server version check. */
  async function remove(edge) {
    if (!window.confirm("Retire this reviewed relationship?")) return;
    setBusy(true);
    try {
      await client.deleteEdge(edge.id, edge.version);
      setRefresh((x) => x + 1);
    } catch (e) {
      setError(e.message);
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
  if (sessionError)
    return (
      <main id="main" className="page" role="alert">
        {sessionError}
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const nodes = result?.nodes ?? [],
    edges = result?.edges ?? [];
  const node = nodes.find((n) => n.id === selected);
  const mutationApplication =
    params.get("applicationId") || node?.applicationId;
  const grants = [
    ...(session.user?.role === "Platform Administrator"
      ? (session.permissions ?? [])
      : []),
    ...(session.scopes ?? [])
      .filter(
        (scope) =>
          scope.applicationId === mutationApplication ||
          (!scope.applicationId &&
            nodes.some(
              (n) =>
                n.applicationId === mutationApplication &&
                n.segmentId === scope.segmentId,
            )),
      )
      .flatMap((scope) => scope.permissions ?? []),
  ];
  const canCreate = grants.some(
      (g) => g.resource === "graph" && g.permission === "Create",
    ),
    canDelete = grants.some(
      (g) => g.resource === "graph" && g.permission === "Delete",
    );
  return (
    <Shell>
      <main id="main" className="page graph-page">
        <h1>Enterprise Knowledge Graph</h1>
        <p>
          Trace visible quality relationships. Context records are not live
          upstream systems. Every recommendation requires human review.
        </p>
        <form
          className="filter-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams(params);
            next.set("query", text);
            next.set("mode", "search");
            next.delete("nodeId");
            setParams(next);
          }}
        >
          <label htmlFor="graph-search">Ask EQIP / search</label>
          <input
            id="graph-search"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Find claims coverage or release impact"
          />
          <Button busy={busy}>Search graph</Button>
          <label htmlFor="graph-type">Node type</label>
          <select
            id="graph-type"
            value={params.get("kind") ?? ""}
            onChange={(e) => update("kind", e.target.value)}
          >
            <option value="">All types</option>
            {client.kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label htmlFor="graph-depth">Traversal depth</label>
          <input
            id="graph-depth"
            type="number"
            min="0"
            max="6"
            value={params.get("depth") ?? 3}
            onChange={(e) => update("depth", e.target.value)}
          />
          <label htmlFor="graph-app">Application ID filter</label>
          <input
            id="graph-app"
            value={params.get("applicationId") ?? ""}
            onChange={(e) => update("applicationId", e.target.value)}
          />
        </form>
        {canCreate && (
          <NodeForm
            applicationId={
              params.get("applicationId") || node?.applicationId || ""
            }
            busy={busy}
            onSave={saveNode}
          />
        )}
        {error && (
          <div role="alert" className="error">
            <p>{error}</p>
            <Button
              variant="secondary"
              onClick={() => setRefresh((x) => x + 1)}
            >
              Retry graph
            </Button>
          </div>
        )}
        {busy && <p role="status">Loading persisted graph…</p>}
        {result && (
          <>
            <p role="status">
              {nodes.length} visible nodes · {edges.length} relationships
            </p>
            {result.truncated && (
              <p role="status">
                Partial results: {result.truncationReasons.join(", ")}. Narrow
                filters or increase depth.
              </p>
            )}
            {!nodes.length ? (
              <p>No visible relationships match. Try another search.</p>
            ) : (
              <Topology
                nodes={nodes}
                edges={edges}
                selected={selected}
                onSelect={(id) => update("nodeId", id)}
              />
            )}
            {node && (
              <section
                className="card"
                aria-label="Node detail"
                data-node-id={node.id}
              >
                <h2>{node.label}</h2>
                <dl>
                  <dt>Type</dt>
                  <dd>{node.kind}</dd>
                  <dt>Source</dt>
                  <dd>
                    {node.sourceResource} · {node.sourceId}
                  </dd>
                  <dt>Version</dt>
                  <dd>{node.sourceVersion}</dd>
                </dl>
                {node.contextOnly && (
                  <p>Typed context only · not a live upstream entity</p>
                )}
                <div className="actions">
                  {["impact", "coverage", "root-cause"].map((m) => (
                    <Button
                      key={m}
                      variant="secondary"
                      onClick={() => update("mode", m)}
                    >
                      {m === "impact"
                        ? "Analyze impact"
                        : m === "coverage"
                          ? "Find coverage gaps"
                          : "Correlate root cause"}
                    </Button>
                  ))}
                </div>
              </section>
            )}
            <section aria-label="Accessible relationship list">
              <h2>Relationships</h2>
              <ul>
                {edges.map((e) => (
                  <li key={e.id}>
                    <button onClick={() => update("nodeId", e.sourceId)}>
                      {nodes.find((n) => n.id === e.sourceId)?.label}
                    </button>{" "}
                    → {e.kind} →{" "}
                    <button onClick={() => update("nodeId", e.targetId)}>
                      {nodes.find((n) => n.id === e.targetId)?.label}
                    </button>
                    <p>
                      {e.provenance} · {e.reason}
                    </p>
                    {canDelete && e.provenance === "human-reviewed" && (
                      <Button variant="secondary" onClick={() => remove(e)}>
                        Retire relationship
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            {mode === "coverage" && (
              <section>
                <h2>Coverage gaps</h2>
                {result.gaps.length ? (
                  result.gaps.map((g) => (
                    <p key={g.nodeId}>
                      {g.label}: {g.status}
                    </p>
                  ))
                ) : (
                  <p>
                    No gaps found in visible bounded context; not a coverage
                    certification.
                  </p>
                )}
              </section>
            )}
            <p>{result.interpretation}</p>
            {canCreate && (
              <RelationForm
                nodes={nodes}
                selected={selected}
                busy={busy}
                onSave={save}
              />
            )}
          </>
        )}
      </main>
    </Shell>
  );
}
