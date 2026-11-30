/** Present evidence-led release decisions in the inherited Vital Integrity workspace. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
const labels = {
  code: "Release code",
  name: "Release name",
  applicationId: "Application UUID",
  segmentId: "Segment UUID",
  ownerId: "Release owner UUID",
  qeOwnerId: "QE owner UUID",
  releaseDate: "Release date (ISO UTC)",
  description: "Description",
  suiteIds: "Suite UUIDs (comma-separated)",
  requiredApprovals: "Required approvals",
};
const summaryLabels = {
  overallReadinessScore: "Overall readiness",
  businessReadinessScore: "Business readiness",
  technicalReadinessScore: "Technical readiness",
  qualityReadinessScore: "Quality readiness",
  operationalReadinessScore: "Operational readiness",
  deploymentConfidence: "Deployment confidence",
  riskRating: "Risk rating",
  qualityGateStatus: "Quality gate status",
  openDefects: "Open defects",
  criticalDefects: "Critical defects",
  testCompletion: "Test completion %",
  automationExecution: "Automation execution %",
  regressionStatus: "Regression status",
  securityStatus: "Security status",
  performanceStatus: "Performance status",
  accessibilityStatus: "Accessibility status",
  requiredApprovals: "Required approvals",
};
/** Keep absent values visibly unavailable. */
function value(v) {
  return v == null
    ? "Unavailable"
    : typeof v === "number"
      ? Number(v.toFixed(1))
      : String(v);
}
/** Preserve complete form values and field-associated validation on failed writes. */
function Editor({ initial, busy, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const invalid = client.validate(form);
        setErrors(invalid);
        if (Object.keys(invalid).length) return;
        onSave({
          ...form,
          requiredApprovals: Number(form.requiredApprovals),
          suiteIds: String(form.suiteIds ?? "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        });
      }}
    >
      <h2>{initial.version ? "Edit release" : "New release"}</h2>
      <div className="form-grid">
        {Object.entries(labels).map(([key, label]) => (
          <FormField
            key={key}
            id={`release-${key}`}
            label={label}
            value={form[key] ?? ""}
            required={!["description", "suiteIds"].includes(key)}
            error={errors[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        ))}
        <label className="field">
          Release type
          <select
            value={form.releaseType}
            onChange={(e) => setForm({ ...form, releaseType: e.target.value })}
          >
            {["Standard", "Emergency", "Major", "Minor"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="actions">
        <Button type="submit" busy={busy}>
          Save release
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
  busy: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Configure each gate's fixed registry rule, thresholds and component provenance. */
function GateEditor({ gate, busy, onSave, onCancel }) {
  const [form, setForm] = useState(gate);
  const [errors, setErrors] = useState({});
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const invalid = client.validateGate(form);
        setErrors(invalid);
        if (Object.keys(invalid).length) return;
        onSave(gate.id, {
          ...(gate.id
            ? { version: gate.version }
            : {
                releaseId: form.releaseId,
                name: form.name,
                rule: client.gateRules[client.gateNames.indexOf(form.name)],
              }),
          component: form.component,
          weight: Number(form.weight),
          passThreshold: Number(form.passThreshold),
          warningThreshold: Number(form.warningThreshold),
          mandatory: form.mandatory,
          applicable: form.applicable,
          waiverEligible: form.waiverEligible,
          provenance: form.provenance,
        });
      }}
    >
      <h3>{gate.id ? gate.name : "New quality gate"}</h3>
      {!gate.id && (
        <>
          <p>
            Releases normally have all sixteen baseline gates. Create only a
            missing fixed gate; duplicates return a conflict, never replace
            history.
          </p>
          <FormField
            id="gate-releaseId"
            label="Gate release UUID"
            value={form.releaseId}
            required
            error={errors.releaseId}
            onChange={(e) => setForm({ ...form, releaseId: e.target.value })}
          />
          <label>
            Gate name
            <select
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            >
              {client.gateNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        </>
      )}
      <p>
        Fixed measured rule: {gate.rule} · version {gate.version}
      </p>
      <div className="form-grid">
        {["weight", "passThreshold", "warningThreshold"].map((key) => (
          <FormField
            key={key}
            id={`${gate.id}-${key}`}
            label={`${gate.name} ${key}`}
            type="number"
            min={key === "weight" ? 0.01 : 0}
            max="100"
            step="0.01"
            required
            value={form[key]}
            error={errors[key]}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        ))}
        <FormField
          id={`${gate.id}-provenance`}
          label={`${gate.name} provenance`}
          required
          maxLength="200"
          value={form.provenance}
          error={errors.provenance}
          onChange={(e) => setForm({ ...form, provenance: e.target.value })}
        />
        <label>
          Component
          <select
            value={form.component}
            onChange={(e) => setForm({ ...form, component: e.target.value })}
          >
            {["Business", "Technical", "Quality", "Operational"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {["mandatory", "applicable", "waiverEligible"].map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
            />
            {key}
          </label>
        ))}
      </div>
      <Button variant="secondary" busy={busy}>
        {gate.id ? `Save ${gate.name}` : "Save gate"}
      </Button>
      {onCancel && (
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel gate
        </Button>
      )}
    </form>
  );
}
GateEditor.propTypes = {
  onCancel: PropTypes.func,
  gate: PropTypes.object.isRequired,
  busy: PropTypes.bool,
  onSave: PropTypes.func.isRequired,
};
/** Inspect every nested captured field, including unavailable links and empty histories. */
function Drilldown({ name, data }) {
  const [params, setParams] = useSearchParams();
  const expanded = (params.get("expanded") ?? "").split("|");
  const object = data !== null && typeof data === "object";
  return object ? (
    <details
      className="card"
      open={expanded.includes(name)}
      onToggle={(e) => {
        if (e.currentTarget.open === expanded.includes(name)) return;
        const next = new URLSearchParams(params);
        const entries = expanded.filter((x) => x && x !== name);
        if (e.currentTarget.open) entries.push(name);
        if (entries.length) next.set("expanded", entries.join("|"));
        else next.delete("expanded");
        setParams(next, { replace: true });
      }}
    >
      <summary>{name}</summary>
      {Array.isArray(data) ? (
        data.length ? (
          data.map((row, i) => (
            <Drilldown
              key={row?.id ?? i}
              name={`${name} / ${row?.name ?? row?.title ?? row?.id ?? i + 1}`}
              data={row}
            />
          ))
        ) : (
          <p>
            No records captured for {name}. This is not proof of completion.
          </p>
        )
      ) : (
        <dl>
          {Object.entries(data).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>
                <Drilldown name={`${name} / ${key}`} data={v} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </details>
  ) : (
    <span>{value(data)}</span>
  );
}
Drilldown.propTypes = {
  name: PropTypes.string.isRequired,
  data: PropTypes.any,
};
/** Submit URL-backed inventory filters without leaking presentation keys to the API. */
function InventoryFilters({ gates = false }) {
  const [params, setParams] = useSearchParams();
  const fields = gates
    ? ["q", "releaseId", "applicationId", "segmentId"]
    : ["q", "applicationId", "segmentId", "releaseId"];
  const selects = gates
    ? {
        name: client.gateNames,
        rule: client.gateRules,
        component: ["Business", "Technical", "Quality", "Operational"],
        mandatory: ["true", "false"],
        applicable: ["true", "false"],
        waiverEligible: ["true", "false"],
      }
    : {
        recommendation: [
          "Ready",
          "Ready with Risk",
          "Not Ready",
          "Blocked",
          "Waiver Required",
        ],
      };
  return (
    <form
      key={params.toString()}
      className="form-grid card"
      onSubmit={(e) => {
        e.preventDefault();
        setParams({
          ...(gates ? { tab: "gate-inventory" } : {}),
          ...Object.fromEntries(
            [...new FormData(e.currentTarget)].filter(([, v]) => v !== ""),
          ),
          page: "1",
        });
      }}
    >
      {fields.map((key) => (
        <FormField
          key={key}
          id={`filter-${key}`}
          name={key}
          label={
            key === "q"
              ? gates
                ? "Search gates"
                : "Search releases"
              : `${key} filter`
          }
          defaultValue={params.get(key) ?? ""}
        />
      ))}
      {Object.entries(selects).map(([key, options]) => (
        <label key={key}>
          {key} filter
          <select name={key} defaultValue={params.get(key) ?? ""}>
            <option value="">All</option>
            {options.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      ))}
      <label>
        Sort by
        <select
          name="sort"
          defaultValue={params.get("sort") ?? (gates ? "name" : "updatedAt")}
        >
          {(gates
            ? ["name", "updatedAt", "weight"]
            : ["name", "releaseDate", "updatedAt"]
          ).map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <label>
        Sort direction
        <select
          name="direction"
          defaultValue={params.get("direction") ?? (gates ? "asc" : "desc")}
        >
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </label>
      <label>
        Page size
        <select name="pageSize" defaultValue={params.get("pageSize") ?? "20"}>
          {[10, 20, 50, 100].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
      <Button variant="secondary">Apply filters</Button>
    </form>
  );
}
InventoryFilters.propTypes = { gates: PropTypes.bool };
/** Keep inventory, filters, gate configuration and historical detail URL-addressable. */
export default function ReleasesPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const tab = params.get("tab") ?? "readiness";
  const [data, setData] = useState(null);
  const [pending, setPending] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);
  const [editor, setEditor] = useState(null);
  const [gateCreator, setGateCreator] = useState(null);
  const gateInventory = !id && tab === "gate-inventory";
  const requestKey = id
    ? id
    : JSON.stringify(
        [...params].filter(
          ([key]) => !["id", "tab", "history", "expanded"].includes(key),
        ),
      );
  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    setPending(true);
    setError(null);
    const filters = Object.fromEntries(
      [...params].filter(
        ([key]) => !["id", "tab", "history", "expanded"].includes(key),
      ),
    );
    client
      .read(
        id ? `/releases/${id}` : gateInventory ? "/gates" : "/releases",
        id ? {} : filters,
        abort.signal,
      )
      .then((result) => {
        if (!abort.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setPending(false);
      });
    return () => abort.abort();
  }, [session, requestKey, nonce, id, gateInventory]);
  const allowed = (permission) =>
    session?.permissions?.some(
      (p) => p.resource === "releases" && p.permission === permission,
    ) ||
    session?.scopes?.some(
      (x) =>
        (!data?.applicationId ||
          !x.applicationId ||
          x.applicationId === data.applicationId) &&
        x.permissions.some(
          (p) => p.resource === "releases" && p.permission === permission,
        ),
    );
  /** Keep failed actions visible and preserve edits on conflicts. */
  async function mutate(path, body, method = "POST") {
    setBusy(true);
    setError(null);
    try {
      const result = await client.write(path, body, method);
      if (id) {
        setPending(true);
        setData(null);
        const current = await client.read(`/releases/${id}`);
        setData(current);
        setPending(false);
      } else if (path.startsWith("/gates")) setNonce((n) => n + 1);
      setEditor(null);
      setGateCreator(null);
      if (path === "/releases") setParams({ id: result.id });
    } catch (e) {
      setError(
        e.status === 409
          ? `${e.message} Reload before retrying; your edits are retained.`
          : e.message,
      );
    } finally {
      setPending(false);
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
  const latest = data?.evaluations?.[0];
  const current = latest && latest.sourceVersion + 1 === data.version;
  const historical = tab === "drilldowns";
  const evaluation = historical
    ? (data?.evaluations?.find((x) => x.id === params.get("history")) ??
      (params.has("history")
        ? data?.evaluations?.[Number(params.get("history"))]
        : latest))
    : latest;
  const snapshot = historical || current ? evaluation?.snapshot : null;
  return (
    <Shell>
      <main id="main" className="page stack">
        <Link
          to={
            id && data
              ? `/governance?kind=approvals&releaseId=${id}&applicationId=${data.applicationId}&segmentId=${data.segmentId}`
              : "/governance?kind=approvals"
          }
        >
          Governance approvals and waivers
        </Link>
        <header>
          <p>Release decision workspace</p>
          <h1>
            {id
              ? (data?.name ?? "Release detail")
              : "Release readiness inventory"}
          </h1>
          <p>
            Measured evidence, not deployment authorization. Missing mandatory
            inputs block readiness.
          </p>
        </header>
        {id && data?.production && (
          <section className="card">
            <h2>Production outcomes</h2>
            <p>{data.production.status} · simulated observations</p>
            {data.production.items.map((x) => (
              <p key={x.id}>
                <Link to={`/production?detail=${x.id}`}>{x.code}</Link> ·{" "}
                {x.status} · {x.productionHealth} · validation{" "}
                {x.validationStatus}
              </p>
            ))}
          </section>
        )}
        <div className="actions">
          <Link to="/releases">Inventory</Link>
          <Link to="/releases?tab=gate-inventory">Gate inventory</Link>
          {allowed("Configure") && (
            <Button
              variant="secondary"
              disabled={busy || pending}
              onClick={() =>
                setGateCreator({
                  releaseId: id ?? "",
                  name: client.gateNames[0],
                  rule: client.gateRules[0],
                  component: "Business",
                  weight: 1,
                  passThreshold: 100,
                  warningThreshold: 80,
                  mandatory: true,
                  applicable: true,
                  waiverEligible: false,
                  provenance: "Inferred measured registry configuration",
                })
              }
            >
              Create gate
            </Button>
          )}
          <Button variant="secondary" onClick={() => setNonce((n) => n + 1)}>
            Reload
          </Button>
          {!id && allowed("Create") && (
            <Button
              onClick={() =>
                setEditor({
                  code: "",
                  name: "",
                  applicationId: "",
                  segmentId: "",
                  ownerId: session.user.id,
                  qeOwnerId: session.user.id,
                  releaseDate: "",
                  releaseType: "Standard",
                  description: "",
                  suiteIds: "",
                  requiredApprovals: 1,
                })
              }
            >
              Create release
            </Button>
          )}
          {id && data && allowed("Edit") && (
            <Button
              variant="secondary"
              onClick={() =>
                setEditor({
                  ...Object.fromEntries(
                    Object.keys(labels).map((key) => [key, data[key]]),
                  ),
                  releaseType: data.releaseType,
                  suiteIds: data.suites.map((x) => x.suiteId).join(","),
                  version: data.version,
                })
              }
            >
              Edit release
            </Button>
          )}
          {id && data && allowed("Execute") && (
            <Button
              busy={busy}
              disabled={pending || Boolean(editor) || Boolean(gateCreator)}
              onClick={() =>
                mutate(`/releases/${id}/evaluate`, { version: data.version })
              }
            >
              Evaluate release
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {gateCreator && (
          <GateEditor
            gate={gateCreator}
            busy={busy}
            onCancel={() => setGateCreator(null)}
            onSave={(_, body) => mutate("/gates", body)}
          />
        )}
        {editor && (
          <Editor
            key={editor.version ?? "new"}
            initial={editor}
            busy={busy}
            onCancel={() => setEditor(null)}
            onSave={(body) =>
              mutate(
                id ? `/releases/${id}` : "/releases",
                body,
                id ? "PATCH" : "POST",
              )
            }
          />
        )}
        {pending ? (
          <p role="status">Loading release evidence…</p>
        ) : !id ? (
          <>
            <InventoryFilters gates={gateInventory} />
            {gateInventory && <h2>Configured gate inventory</h2>}
            {!data?.items?.length ? (
              <p>
                {gateInventory
                  ? "No gates match these configured filters."
                  : "No releases match these filters."}
              </p>
            ) : gateInventory ? (
              <div className="stack">
                {data.items.map((gate) => (
                  <section key={gate.id}>
                    <Link to={`/releases?id=${gate.releaseId}&tab=gates`}>
                      Release {gate.releaseId}
                    </Link>
                    <Drilldown
                      name={`${gate.name} configuration history`}
                      data={gate.configHistory ?? []}
                    />
                    {allowed("Configure") ? (
                      <GateEditor
                        key={`${gate.id}-${gate.version}`}
                        gate={gate}
                        busy={busy}
                        onSave={(gateId, body) =>
                          mutate(`/gates/${gateId}`, body, "PATCH")
                        }
                      />
                    ) : (
                      <Drilldown name={gate.name} data={gate} />
                    )}
                  </section>
                ))}
              </div>
            ) : (
              <div className="table-scroll">
                <table>
                  <caption>Release inventory · {data.total} releases</caption>
                  <thead>
                    <tr>
                      {[
                        "Release",
                        "Application",
                        "Date",
                        "Readiness",
                        "Risk",
                        "Recommendation",
                      ].map((x) => (
                        <th key={x} scope="col">
                          {x}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link to={`/releases?id=${row.id}`}>{row.name}</Link>
                        </td>
                        <td>{row.application.name}</td>
                        <td>{row.releaseDate}</td>
                        <td>{value(row.overallReadinessScore)}</td>
                        <td>{row.riskRating}</td>
                        <td>{row.recommendation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="actions">
              <Button
                variant="secondary"
                disabled={!data || data.page <= 1}
                onClick={() =>
                  setParams({
                    ...Object.fromEntries(params),
                    page: String(data.page - 1),
                  })
                }
              >
                Previous
              </Button>
              <span>Page {data?.page ?? 1}</span>
              <Button
                variant="secondary"
                disabled={!data || data.page * data.pageSize >= data.total}
                onClick={() =>
                  setParams({
                    ...Object.fromEntries(params),
                    page: String(data.page + 1),
                  })
                }
              >
                Next
              </Button>
            </div>
          </>
        ) : data ? (
          <>
            <p>
              Release {data.code} · {data.releaseDate} · Owner{" "}
              {data.owner?.name} · QE {data.qeOwner?.name} · version{" "}
              {data.version}
            </p>
            <nav className="actions" aria-label="Release views">
              {["readiness", "gates", "history", "drilldowns"].map((x) => (
                <Link
                  key={x}
                  aria-current={tab === x ? "page" : undefined}
                  to={`/releases?id=${id}&tab=${x}`}
                >
                  {x}
                </Link>
              ))}
            </nav>
            <h2>
              {historical
                ? `Historical recommendation: ${evaluation?.recommendation ?? "Unavailable"}`
                : `Recommendation: ${data.recommendation}`}
            </h2>
            {historical ? (
              <p>
                Historical evaluation {evaluation?.id} · source version{" "}
                {evaluation?.sourceVersion} · captured {evaluation?.createdAt}.
                Not the current release summary.
              </p>
            ) : (
              <p role="status">
                {current
                  ? "Current cached evaluation; inputs are rechecked only at reevaluation, not live monitoring."
                  : latest
                    ? "Current summary invalidated by configuration or link changes. Reevaluate; historical evaluations remain available in History."
                    : "No current evaluation. Evaluate to capture evidence."}
              </p>
            )}
            <p>
              Coverage scope: all application stories and requirements,
              conservatively; release backlog mapping is unavailable.
            </p>
            {tab === "readiness" && (
              <>
                <dl className="repository-fields">
                  {Object.entries(summaryLabels).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{value(data[key])}</dd>
                    </div>
                  ))}
                </dl>
                {!snapshot ? (
                  <p>
                    {latest
                      ? "Historical components are available in History; reevaluate for current measurements."
                      : "No evaluation yet. Evaluate to capture evidence."}
                  </p>
                ) : (
                  <>
                    <h2>Measured components and provenance</h2>
                    {Object.entries(snapshot.components).map(([key, v]) => (
                      <p key={key}>
                        {key}: {value(v.value)} · {v.source} ·{" "}
                        {value(v.numerator)}/{value(v.denominator)}
                      </p>
                    ))}
                    <p>{snapshot.formula}</p>
                    <h2>Risks and blockers</h2>
                    <ul>
                      {snapshot.risks.map((risk, i) => (
                        <li key={i}>
                          {risk.gate}: {risk.reason}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
            {tab === "gates" && (
              <>
                <h2>Quality gates</h2>
                <p>
                  Waived requires approved governance; no waiver is fabricated
                  here.
                </p>
                {data.gates.map((gate) => (
                  <section key={gate.id}>
                    <p>
                      {gate.name}:{" "}
                      {current
                        ? (evaluation?.results.find((x) => x.gateId === gate.id)
                            ?.status ?? "Unavailable")
                        : "Current result unavailable; reevaluation required"}
                    </p>
                    <Drilldown
                      name={`${gate.name} configuration history`}
                      data={gate.configHistory ?? []}
                    />
                    {allowed("Configure") ? (
                      <GateEditor
                        key={`${gate.id}-${gate.version}`}
                        gate={gate}
                        busy={busy}
                        onSave={(gateId, body) =>
                          mutate(`/gates/${gateId}`, body, "PATCH")
                        }
                      />
                    ) : (
                      <p>
                        {gate.rule} · weight {gate.weight} · pass{" "}
                        {gate.passThreshold} · warning {gate.warningThreshold} ·{" "}
                        {gate.provenance}
                      </p>
                    )}
                  </section>
                ))}
              </>
            )}
            {tab === "history" && (
              <section>
                <h2>Immutable evaluation history</h2>
                {!data.evaluations.length ? (
                  <p>No evaluations yet.</p>
                ) : (
                  data.evaluations.map((entry) => (
                    <article className="card" key={entry.id}>
                      <h3>
                        {entry.recommendation} · {entry.createdAt}
                      </h3>
                      <p>
                        Source version {entry.sourceVersion} · actor{" "}
                        {entry.actorId}
                      </p>
                      <Link
                        to={`/releases?id=${id}&tab=drilldowns&history=${entry.id}`}
                      >
                        Inspect captured evidence
                      </Link>
                    </article>
                  ))
                )}
              </section>
            )}
            {tab === "drilldowns" &&
              (!snapshot ? (
                <p>No captured evidence yet.</p>
              ) : (
                <section className="stack">
                  <h2>Captured evidence drilldowns</h2>
                  <Drilldown name="Captured summary" data={snapshot.summary} />
                  <Drilldown
                    name="Captured gate definitions and results"
                    data={evaluation.results}
                  />
                  {Object.entries(snapshot.drilldowns).map(([name, v]) => (
                    <Drilldown key={name} name={name} data={v} />
                  ))}
                </section>
              ))}
          </>
        ) : null}
      </main>
    </Shell>
  );
}
