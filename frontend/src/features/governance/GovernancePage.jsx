/** Present procedure configuration, routed human reviews and auditable scope drilldowns. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
const kinds = [
  "procedures",
  "approvals",
  "waivers",
  "risk-acceptances",
  "policy-exceptions",
];
/** Build complete draft fields without inventing approval or reviewer identities. */
function draft(kind, session, params) {
  const common = {
    code: "",
    name: "",
    segmentId: params.get("segmentId") || session.scopes?.[0]?.segmentId || "",
    applicationId: params.get("applicationId") || "",
    releaseId: params.get("releaseId") || "",
  };
  return kind === "procedures"
    ? {
        ...common,
        description: "",
        weight: 1,
        component: "Quality",
        provenance: "Inferred equal-weight governance baseline",
        ownerId: session.user.id,
        requiredApplicability: true,
        requiredEvidence: "",
        requiredApproval: true,
        applicableTestTypes: "",
        applicableReleaseTypes: "",
        complianceRule: "EvidenceAndApproval",
        frameworks: "",
        tools: "",
        status: "Active",
      }
    : {
        ...common,
        justification: "",
        procedureId: params.get("procedureId") || "",
        reviewerId: "",
        expiresAt: "",
        evidenceIds: "",
        ...(kind === "waivers" ? { gateId: "", gateVersion: 1 } : {}),
        ...(kind === "risk-acceptances"
          ? { riskRating: "Medium", mitigation: "" }
          : {}),
        ...(kind === "policy-exceptions"
          ? { policy: "", compensatingControls: "" }
          : {}),
      };
}
/** Keep failed input intact and expose field-level errors. */
function Editor({ initial, kind, busy, serverErrors, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [people, setPeople] = useState(null);
  const [lookupError, setLookupError] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (
      initial.version ||
      !client.isUuid(form.segmentId) ||
      (form.applicationId && !client.isUuid(form.applicationId))
    )
      return;
    const controller = new AbortController();
    setPeople(null);
    setLookupError("");
    client
      .read(
        "/governance/reviewers",
        {
          segmentId: form.segmentId,
          applicationId: form.applicationId,
          permission:
            kind === "procedures"
              ? "View"
              : kind === "waivers"
                ? "Waive"
                : "Approve",
          q: search,
          pageSize: 100,
        },
        controller.signal,
      )
      .then(setPeople)
      .catch((e) => {
        if (e.name !== "AbortError") setLookupError(e.message);
      });
    return () => controller.abort();
  }, [form.segmentId, form.applicationId, kind, search, initial.version]);
  const fieldErrors = {
    ...errors,
    ...Object.fromEntries(
      Object.entries(serverErrors ?? {}).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.join(" ") : v,
      ]),
    ),
  };
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const invalid = client.validate(form);
        setErrors(invalid);
        if (!Object.keys(invalid).length) onSave(client.body(form, kind));
      }}
    >
      <h2>{initial.version ? "Edit record" : "New " + kind}</h2>
      {!initial.version && (
        <FormField
          id="reviewer-search"
          label="Search responsible party"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      {lookupError && <p role="alert">{lookupError}</p>}
      {people && !people.items.length && (
        <p>No eligible responsible parties in this scope.</p>
      )}
      {people && people.total > people.items.length && (
        <p>Narrow the responsible-party search to see additional matches.</p>
      )}
      <div className="form-grid">
        {Object.entries(form)
          .filter(([key]) => key !== "version")
          .map(([key, v]) =>
            typeof v === "boolean" ? (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={v}
                  onChange={(e) =>
                    setForm({ ...form, [key]: e.target.checked })
                  }
                />
                {key}
              </label>
            ) : client.choices[key] ||
              (["ownerId", "reviewerId"].includes(key) && !initial.version) ? (
              <Choice
                key={key}
                id={"governance-" + key}
                label={key}
                value={v}
                error={fieldErrors[key]}
                options={client.choices[key] ?? people?.items ?? []}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            ) : (
              <FormField
                key={key}
                id={"governance-" + key}
                label={key}
                value={Array.isArray(v) ? v.join(",") : (v ?? "")}
                error={fieldErrors[key]}
                disabled={Boolean(
                  initial.version &&
                    [
                      "segmentId",
                      "applicationId",
                      "releaseId",
                      "procedureId",
                      "reviewerId",
                      "gateId",
                      "gateVersion",
                    ].includes(key),
                )}
                maxLength={
                  client.arrayFields.includes(key)
                    ? undefined
                    : client.narrativeFields.includes(key)
                      ? 4000
                      : 200
                }
                type={
                  ["weight", "gateVersion"].includes(key) ? "number" : "text"
                }
                multiline={[
                  "description",
                  "justification",
                  "mitigation",
                  "compensatingControls",
                ].includes(key)}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            ),
          )}
      </div>
      <p>
        Scope and routed reviewer are immutable. Evidence IDs refer to existing
        validated artifacts.
      </p>
      <div className="actions">
        <Button type="submit" busy={busy}>
          Save record
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
Editor.propTypes = {
  initial: PropTypes.object.isRequired,
  kind: PropTypes.string.isRequired,
  busy: PropTypes.bool,
  serverErrors: PropTypes.object,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Render an accessible allowlisted select using inherited control styling. */
function Choice({ id, label, value, options, error, onChange }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value ?? ""}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? id + "-error" : undefined}
        onChange={onChange}
      >
        <option value="">Choose…</option>
        {options.map((x) => (
          <option key={x.id ?? x} value={x.id ?? x}>
            {x.name ?? x}
          </option>
        ))}
      </select>
      {error && (
        <p id={id + "-error"} role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
Choice.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.any,
  options: PropTypes.array.isRequired,
  error: PropTypes.string,
  onChange: PropTypes.func.isRequired,
};
/** Keep bounded review reasons in place after failed or conflicting decisions. */
function Decision({ row, busy, onDecision, prefix = "decision" }) {
  const [reason, setReason] = useState("");
  const valid = reason.trim().length > 0 && reason.trim().length <= 4000;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid)
          onDecision({
            decision: "Approved",
            reason: reason.trim(),
            version: row.version,
          });
      }}
    >
      <FormField
        id={prefix + "-" + row.id}
        label="Decision reason"
        required
        multiline
        maxLength={4000}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="actions">
        <Button busy={busy} disabled={!valid}>
          Approve request
        </Button>
        <Button
          type="button"
          variant="secondary"
          busy={busy}
          disabled={!valid}
          onClick={() =>
            onDecision({
              decision: "Rejected",
              reason: reason.trim(),
              version: row.version,
            })
          }
        >
          Reject request
        </Button>
      </div>
    </form>
  );
}
Decision.propTypes = {
  row: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  onDecision: PropTypes.func.isRequired,
  prefix: PropTypes.string,
};
/** Require a human reason before associating existing validated evidence or withdrawing. */
function EvidenceAction({ row, busy, onAction, withdraw = false }) {
  const [form, setForm] = useState(
    withdraw ? { reason: "" } : { evidenceId: "", reason: "" },
  );
  const [errors, setErrors] = useState({});
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const invalid = client.validate(form);
        setErrors(invalid);
        if (!Object.keys(invalid).length)
          onAction({
            ...form,
            reason: form.reason.trim(),
            version: row.version,
          });
      }}
    >
      {!withdraw && (
        <FormField
          id={"association-" + row.id}
          label="Evidence UUID"
          required
          value={form.evidenceId}
          error={errors.evidenceId}
          onChange={(e) => setForm({ ...form, evidenceId: e.target.value })}
        />
      )}
      <FormField
        id={"reason-" + (withdraw ? "withdraw-" : "evidence-") + row.id}
        label={withdraw ? "Withdrawal reason" : "Evidence reason"}
        required
        multiline
        maxLength={4000}
        value={form.reason}
        error={errors.reason}
        onChange={(e) => setForm({ ...form, reason: e.target.value })}
      />
      <Button variant="secondary" busy={busy}>
        {withdraw ? "Withdraw request" : "Attach evidence"}
      </Button>
    </form>
  );
}
EvidenceAction.propTypes = {
  row: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  onAction: PropTypes.func.isRequired,
  withdraw: PropTypes.bool,
};
/** Review current evidence and immutable URL-addressed historical snapshots. */
function Review({
  row,
  kind,
  busy,
  canReview,
  canEvidence,
  onAction,
  historyId,
  onHistory,
}) {
  return (
    <section className="card stack">
      <h2>{row.name}</h2>
      <p role="status">
        {row.effectiveStatus || row.status} · version {row.version}
      </p>
      <dl className="governance-details">
        {Object.entries(row)
          .filter(([, v]) => v == null || typeof v !== "object")
          .map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{v == null ? "Unavailable" : String(v)}</dd>
            </div>
          ))}
      </dl>
      {row.releaseId && (
        <Link to={"/releases?id=" + row.releaseId}>
          Reevaluate release readiness
        </Link>
      )}
      {kind !== "procedures" &&
        canReview &&
        row.effectiveStatus === "Pending" && (
          <Decision
            row={row}
            busy={busy}
            onDecision={(body) => onAction("decision", body)}
          />
        )}
      {canEvidence && (
        <EvidenceAction
          row={row}
          busy={busy}
          onAction={(body) => onAction("evidence", body)}
        />
      )}
      <h3>Evidence associations</h3>
      {!row.evidence?.length ? (
        <p>No evidence attached.</p>
      ) : (
        row.evidence.map((link) => (
          <p key={link.id}>
            {link.evidence.title} · {link.evidence.requirement} ·{" "}
            {link.evidence.validated ? "Validated" : "Unvalidated"}
          </p>
        ))
      )}
      <h3>Immutable history</h3>
      {!row.history?.length ? (
        <p>No history available.</p>
      ) : (
        row.history.map((h) => (
          <article key={h.id}>
            <h4>
              {h.action} · version {h.version}
            </h4>
            <p>
              {h.reason} · {h.createdAt} · actor {h.actorId}
            </p>
            <Button
              variant="secondary"
              aria-expanded={historyId === h.id}
              onClick={() => onHistory(historyId === h.id ? "" : h.id)}
            >
              Saved snapshot · version {h.version}
            </Button>
            {historyId === h.id && (
              <pre>{JSON.stringify(h.snapshot, null, 2)}</pre>
            )}
          </article>
        ))
      )}
    </section>
  );
}
Review.propTypes = {
  row: PropTypes.object.isRequired,
  kind: PropTypes.string.isRequired,
  busy: PropTypes.bool,
  canReview: PropTypes.bool,
  canEvidence: PropTypes.bool,
  onAction: PropTypes.func.isRequired,
  historyId: PropTypes.string,
  onHistory: PropTypes.func.isRequired,
};
/** Keep filters, queue and selected detail shareable and expose conflict recovery. */
export default function GovernancePage() {
  const { session, loading, error: sessionError } = useSession();
  const [params, setParams] = useSearchParams();
  const kind = kinds.includes(params.get("kind"))
    ? params.get("kind")
    : "procedures";
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [row, setRow] = useState(null);
  const [editor, setEditor] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const filters = Object.fromEntries(
    [
      "q",
      "segmentId",
      "applicationId",
      "releaseId",
      "procedureId",
      "ownerId",
      "status",
      "page",
      "pageSize",
      "sort",
      "direction",
    ]
      .filter((k) => params.get(k))
      .map((k) => [k, params.get(k)]),
  );
  /** Update URL and clear stale detail when the inventory context changes. */
  function filter(key, v) {
    const next = new URLSearchParams(params);
    if (v) next.set(key, v);
    else next.delete(key);
    next.delete("id");
    next.delete("history");
    if (key !== "page") next.delete("page");
    setParams(next);
    setEditor(null);
    setRow(null);
    setData(null);
  }
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    if (row && row.id !== params.get("id")) setRow(null);
    setError(null);

    Promise.all([
      client.read("/" + kind, filters, controller.signal),
      client.read("/governance/summary", filters, controller.signal),
      params.get("id")
        ? client.read(
            "/" + kind + "/" + params.get("id"),
            {},
            controller.signal,
          )
        : null,
    ])
      .then(([list, metrics, detail]) => {
        setData(list);
        setSummary(metrics);
        setRow(detail);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e);
      });
    return () => controller.abort();
  }, [session, params.toString(), revision]);
  /** Await saved state and detail reread; retain editor on conflicts. */
  async function mutate(path, body, method = "POST") {
    setBusy(true);
    setError(null);
    try {
      const saved = await client.write(path, body, method);
      setEditor(null);
      if (method === "DELETE") {
        const next = new URLSearchParams(params);
        next.delete("id");
        next.delete("history");
        setParams(next);
      }
      if (saved?.id) {
        const next = new URLSearchParams(params);
        next.set("id", saved.id);
        setParams(next);
      }
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main className="page" role="status">
        Restoring session…
      </main>
    );
  if (sessionError)
    return (
      <main className="page" role="alert">
        {sessionError}
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const grant = (permission, target = row) =>
    [
      ...(session.permissions ?? []),
      ...(session.scopes ?? [])
        .filter(
          (s) =>
            !target ||
            (s.segmentId === target.segmentId &&
              (!s.applicationId || s.applicationId === target.applicationId)),
        )
        .flatMap((s) => s.permissions),
    ].some((p) => p.resource === "governance" && p.permission === permission);
  const canReviewRow = (target) =>
    grant("View", target) &&
    grant(kind === "waivers" ? "Waive" : "Approve", target) &&
    target.reviewerId === session.user.id &&
    target.requesterId !== session.user.id &&
    target.effectiveStatus === "Pending";
  const canEdit =
    row &&
    grant("View") &&
    grant("Edit") &&
    (kind === "procedures"
      ? grant("Configure")
      : row.requesterId === session.user.id && row.status === "Pending");
  return (
    <Shell>
      <main className="page stack" id="main">
        <header>
          <h1>Governance</h1>
          <p>
            Procedure adherence, scoped evidence and accountable human
            decisions.
          </p>
        </header>
        <nav className="actions" aria-label="Governance workflows">
          {kinds.map((k) => (
            <Button
              key={k}
              variant="secondary"
              aria-current={kind === k ? "page" : undefined}
              onClick={() => filter("kind", k)}
            >
              {k}
            </Button>
          ))}
        </nav>
        <div className="form-grid">
          {[
            "q",
            "segmentId",
            "applicationId",
            "releaseId",
            "procedureId",
            "ownerId",
            "status",
            "sort",
            "direction",
            "pageSize",
          ].map((key) =>
            ["status", "sort", "direction", "pageSize"].includes(key) ? (
              <Choice
                key={key}
                id={"filter-" + key}
                label={"Filter " + key}
                value={params.get(key) || ""}
                options={
                  {
                    status:
                      kind === "procedures"
                        ? ["Active", "Retired"]
                        : [
                            "Pending",
                            "Approved",
                            "Rejected",
                            "Withdrawn",
                            "Expired",
                          ],
                    sort: ["name", "createdAt", "updatedAt"],
                    direction: ["asc", "desc"],
                    pageSize: ["10", "20", "50", "100"],
                  }[key]
                }
                onChange={(e) => filter(key, e.target.value)}
              />
            ) : (
              <FormField
                key={key}
                id={"filter-" + key}
                label={"Filter " + key}
                value={params.get(key) || ""}
                onChange={(e) => filter(key, e.target.value)}
              />
            ),
          )}
        </div>
        {error && (
          <div role="alert" className="error">
            <p>
              {error.status === 409
                ? "Conflict: reload current state; your unsaved input is retained. "
                : ""}
              {error.message}
            </p>
            <Button
              variant="secondary"
              onClick={() => setRevision((v) => v + 1)}
            >
              Reload current state
            </Button>
          </div>
        )}
        {summary && (
          <section
            className="governance-metrics"
            aria-label="Compliance metrics"
          >
            {Object.entries(summary)
              .filter(
                ([key]) =>
                  ![
                    "nonCompliance",
                    "records",
                    "agingGovernanceItems",
                    "asOf",
                    "gateMeasurements",
                    "gateNonCompliance",
                    "applicabilityCohort",
                  ].includes(key),
              )
              .map(([key, v]) => (
                <article className="card" key={key}>
                  <h2>{key}</h2>
                  <p>
                    {typeof v === "object"
                      ? v.value == null
                        ? "Unavailable"
                        : Number(v.value.toFixed(1)) + "%"
                      : String(v)}
                  </p>
                  {v?.source && <small>{v.source}</small>}
                </article>
              ))}
          </section>
        )}
        {summary?.nonCompliance?.length > 0 && (
          <section>
            <h2>Non-compliance drilldowns</h2>
            {summary.nonCompliance.map((x) => (
              <Link
                key={x.id}
                to={
                  "/governance?kind=procedures&id=" +
                  x.id +
                  "&segmentId=" +
                  x.segmentId
                }
              >
                {x.id} · {x.applicationId || "Segment scope"}
              </Link>
            ))}
          </section>
        )}
        {grant(
          "Create",
          editor ?? {
            segmentId:
              params.get("segmentId") || session.scopes?.[0]?.segmentId,
            applicationId: params.get("applicationId"),
          },
        ) &&
          (kind !== "procedures" ||
            grant(
              "Configure",
              editor ?? {
                segmentId:
                  params.get("segmentId") || session.scopes?.[0]?.segmentId,
                applicationId: params.get("applicationId"),
              },
            )) && (
            <Button onClick={() => setEditor(draft(kind, session, params))}>
              New record
            </Button>
          )}
        {editor && (
          <Editor
            key={kind + String(editor.version)}
            initial={editor}
            kind={kind}
            busy={busy}
            serverErrors={error?.fields}
            onCancel={() => setEditor(null)}
            onSave={(body) =>
              mutate(
                "/" + kind + (row && editor.version ? "/" + row.id : ""),
                body,
                editor.version ? "PATCH" : "POST",
              )
            }
          />
        )}
        {!data && !error ? (
          <p role="status">Loading governance…</p>
        ) : data?.items.length === 0 ? (
          <p>No governance records match this scope.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Record</th>
                  <th scope="col">Status</th>
                  <th scope="col">Scope</th>
                  {kind !== "procedures" && <th scope="col">Review</th>}
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link
                        to={
                          "?" +
                          new URLSearchParams({
                            ...Object.fromEntries(params),
                            id: item.id,
                          })
                        }
                      >
                        {item.name}
                      </Link>
                    </td>
                    <td>{item.effectiveStatus}</td>
                    <td>
                      {item.releaseId || item.applicationId || item.segmentId}
                    </td>
                    {kind !== "procedures" && (
                      <td>
                        {canReviewRow(item) && item.id !== row?.id ? (
                          <Decision
                            prefix="queue"
                            row={item}
                            busy={busy}
                            onDecision={(body) =>
                              mutate(
                                "/" + kind + "/" + item.id + "/decision",
                                body,
                              )
                            }
                          />
                        ) : (
                          <span>
                            {item.id === row?.id
                              ? "Review in detail below"
                              : "No routed decision available"}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <div className="actions">
            <p>
              {data.total} records · page {data.page}
            </p>
            <Button
              variant="secondary"
              disabled={data.page === 1}
              onClick={() => filter("page", String(data.page - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => filter("page", String(data.page + 1))}
            >
              Next
            </Button>
          </div>
        )}
        {row && (
          <>
            <Button
              variant="secondary"
              disabled={!canEdit}
              onClick={() => {
                const keys = Object.keys(draft(kind, session, params));
                setEditor({
                  ...Object.fromEntries(keys.map((k) => [k, row[k] ?? ""])),
                  version: row.version,
                });
              }}
            >
              Edit record
            </Button>
            <Review
              key={row.id}
              row={row}
              kind={kind}
              busy={busy}
              canReview={canReviewRow(row)}
              canEvidence={Boolean(canEdit)}
              historyId={params.get("history") || ""}
              onHistory={(id) => {
                const next = new URLSearchParams(params);
                if (id) next.set("history", id);
                else next.delete("history");
                setParams(next);
              }}
              onAction={(action, body) =>
                mutate("/" + kind + "/" + row.id + "/" + action, body)
              }
            />
            {["risk-acceptances", "policy-exceptions"].includes(kind) &&
              canEdit && (
                <EvidenceAction
                  key={"withdraw-" + row.id}
                  withdraw
                  row={row}
                  busy={busy}
                  onAction={(body) =>
                    mutate("/" + kind + "/" + row.id, body, "DELETE")
                  }
                />
              )}
          </>
        )}
        {summary && (
          <section>
            <h2>Aging review queue</h2>
            {summary.agingGovernanceItems.length ? (
              summary.agingGovernanceItems.map((x) => (
                <p key={x.id}>
                  {x.name} · {x.ageDays} days
                </p>
              ))
            ) : (
              <p>No aging review items.</p>
            )}
          </section>
        )}
      </main>
    </Shell>
  );
}
