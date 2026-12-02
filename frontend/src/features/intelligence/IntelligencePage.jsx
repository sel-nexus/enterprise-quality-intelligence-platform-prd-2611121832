import { useWorkspace } from "../../context/WorkspaceContext";
import { WorkforceMetrics } from "../agents/AgentsPage";
/** Render role-oriented evidence scorecards and attributable configuration workflows. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import * as client from "./client";
const views = [
  "executive",
  "segment",
  "application",
  "quality",
  "adoption",
  "automation",
];
const filterNames = {
  segmentId: "Segment",
  applicationId: "Application",
  releaseId: "Release",
  environmentId: "Environment",
  productArea: "Product area",
  riskLevel: "Risk level",
  qualityStatus: "Quality status",
  startDate: "Start date",
  endDate: "End date (exclusive)",
};
/** Format measured decimals without turning unavailable values into zero. */
function valueLabel(value) {
  return value == null
    ? "Unavailable"
    : Number(value).toLocaleString(undefined, { maximumFractionDigits: 6 });
}
/** Render provider-specific evidence recursively as readable, inert text. */
function Evidence({ value }) {
  if (value == null) return <span>Not supplied</span>;
  if (Array.isArray(value))
    return (
      <ul>
        {value.map((item, index) => (
          <li key={index}>
            <Evidence value={item} />
          </li>
        ))}
      </ul>
    );
  if (typeof value === "object")
    return (
      <dl>
        {Object.entries(value).map(([key, item]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>
              <Evidence value={item} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <span>{String(value)}</span>;
}
Evidence.propTypes = { value: PropTypes.any };
/** Preserve actual calculation inputs, source limitations and observation identity. */
function Provenance({ items }) {
  return (
    <ul className="stack">
      {items.map((item, index) => (
        <li key={item.id ?? index}>
          <p>
            {item.reference ?? item.context ?? "Calculation evidence"} · source:{" "}
            {item.source ?? "Unavailable"} · config v{item.configVersion ?? "—"}
          </p>
          <p>
            Numerator: {item.numerator ?? "Unavailable"} · Denominator:{" "}
            {item.denominator ?? "Unavailable"} · {item.inputUnit} inputs →{" "}
            {item.unit}
          </p>
          {item.provenance && <p>{item.provenance}</p>}
          {item.observedAt && <p>Observed at: {item.observedAt}</p>}
          {typeof item.synthetic === "boolean" && (
            <p>
              {item.synthetic
                ? "Synthetic input — not realized benefit"
                : "Non-synthetic input"}
            </p>
          )}
          {item.startDate && (
            <p>
              {item.startDate} to {item.endDate} (exclusive)
            </p>
          )}
          {(item.unsupportedFilterReasons ?? []).map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
          {item.details != null && (
            <details>
              <summary>Source and obligation details</summary>
              <Evidence value={item.details} />
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
Provenance.propTypes = { items: PropTypes.array.isRequired };
/** Show discrete effective buckets, never interpolate incomparable configurations. */
function Partitions({ title, parts, unit }) {
  if (!parts?.length) return null;
  return (
    <section className="stack" aria-label={title}>
      <h4>{title}</h4>
      <p className="muted">
        Separately evaluated half-open buckets; no pooled value or
        interpolation.
      </p>
      <div className="overflow-x-auto">
        <table>
          <caption>
            {title} values ({unit})
          </caption>
          <thead>
            <tr>
              {[
                "Start",
                "End (exclusive)",
                "Value",
                "Config",
                "Source / freshness",
              ].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parts.map((part) => (
              <tr key={part.startDate}>
                <td>{part.startDate}</td>
                <td>{part.endDate}</td>
                <td>{valueLabel(part.value)}</td>
                <td>v{part.configVersion ?? "—"}</td>
                <td>
                  {part.source ?? "Unavailable"} / {part.freshness}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {parts.map((part) => (
        <details key={part.startDate}>
          <summary>Bucket inputs: {part.startDate}</summary>
          <Provenance items={part.provenance ?? []} />
        </details>
      ))}
    </section>
  );
}
Partitions.propTypes = {
  title: PropTypes.string.isRequired,
  parts: PropTypes.array,
  unit: PropTypes.string.isRequired,
};
/** Show available discrete windows and explicit historical limitations. */
function Trend({ metric }) {
  const trend = metric.trend ?? {};
  const values = [trend.previous, metric.value];
  const available = values.filter((value) => value != null).map(Number);
  const scale = Math.max(1, ...available.map(Math.abs));
  return (
    <section className="stack" aria-label={`${metric.name} trend`}>
      <p>
        {trend.delta == null
          ? "Trend unavailable"
          : `Change: ${valueLabel(trend.delta)} ${metric.unit}`}
      </p>
      {trend.reason && <p className="muted">{trend.reason}</p>}
      {!metric.scopePartitions?.length &&
        !metric.partitions?.length &&
        !trend.partitions?.length &&
        trend.previous != null &&
        metric.value != null && (
          <figure>
            <svg
              role="img"
              aria-label={`${metric.name}: previous ${trend.previous}, current ${metric.value}; discrete windows, no interpolation`}
              viewBox="0 0 240 100"
              height="100"
            >
              {values.map((value, index) => (
                <rect
                  key={index}
                  x={30 + index * 110}
                  y={85 - Math.max(1, (Math.abs(Number(value)) / scale) * 65)}
                  width="60"
                  height={Math.max(1, (Math.abs(Number(value)) / scale) * 65)}
                  fill="currentColor"
                />
              ))}
            </svg>
            <figcaption>
              Previous: {valueLabel(trend.previous)} {metric.unit} (v
              {trend.previousConfigVersion ?? "—"}); current:{" "}
              {valueLabel(metric.value)} {metric.unit} (v
              {metric.configVersion ?? "—"}).
            </figcaption>
          </figure>
        )}
      <Partitions
        title="Current effective partitions"
        parts={metric.partitions}
        unit={metric.unit}
      />
      <Partitions
        title="Previous effective partitions"
        parts={trend.partitions}
        unit={metric.unit}
      />
    </section>
  );
}
Trend.propTypes = { metric: PropTypes.object.isRequired };
/** Present each scoped variant without a fabricated aggregate. */
function Metric({ metric, selected, onSelect, applications }) {
  return (
    <article className="card stack">
      <h3>{metric.name}</h3>
      <p>
        <strong>
          {metric.pooling === "NotPooled"
            ? "Not pooled"
            : valueLabel(metric.value)}
        </strong>{" "}
        {metric.unit}
      </p>
      <p className="muted">
        {metric.source ?? "No eligible source"} · {metric.freshness} · config v
        {metric.configVersion ?? "—"}
      </p>
      {metric.reason && <p>{metric.reason}</p>}
      <p>
        Threshold advisory: {metric.thresholdRisk ?? "Unavailable"} — not
        certification.
      </p>
      <Trend metric={metric} />
      {(metric.scopePartitions ?? []).map(
        (part) =>
          part.metric && (
            <section
              className="stack"
              key={part.applicationId}
              aria-label={`Application partition ${part.applicationId}`}
            >
              <h4>
                {applications.find((app) => app.id === part.applicationId)
                  ?.name ?? "Application label unavailable"}
              </h4>
              <p>
                Definition {part.metric.id} · scope {part.metric.scopeKey} ·{" "}
                {valueLabel(part.metric.value)} {part.metric.unit}
              </p>
              {part.metric.reason && <p>{part.metric.reason}</p>}
              <p>Threshold advisory: {part.metric.thresholdRisk}</p>
              <Trend metric={part.metric} />
              <details>
                <summary>Application calculation evidence</summary>
                <Provenance items={part.metric.provenance ?? []} />
              </details>
              <Button
                variant="secondary"
                onClick={() => onSelect(metric.key, part.metric.id)}
              >
                Definition and inputs for this application
              </Button>
            </section>
          ),
      )}
      <Button
        variant="secondary"
        aria-expanded={selected}
        onClick={() => onSelect(metric.key, metric.id)}
      >
        Definition and inputs
      </Button>
      <Link to={metric.drilldown}>Drill into {metric.name}</Link>
    </article>
  );
}
Metric.propTypes = {
  metric: PropTypes.object.isRequired,
  selected: PropTypes.bool.isRequired,
  onSelect: PropTypes.func.isRequired,
  applications: PropTypes.array.isRequired,
};
/** Associate API validation feedback with its actual form control. */
function Field({ name, label, fields, children }) {
  const error = fields[name];
  return (
    <div>
      <label>
        {label}
        {children({
          "aria-invalid": !!error,
          "aria-describedby": error ? `field-${name}-error` : undefined,
        })}
      </label>
      {error && (
        <span id={`field-${name}-error`} role="alert">
          {Array.isArray(error) ? error.join(" ") : error}
        </span>
      )}
    </div>
  );
}
Field.propTypes = {
  name: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  fields: PropTypes.object.isRequired,
  children: PropTypes.func.isRequired,
};
/** Edit an explicit scoped definition while retaining rejected drafts. */
function Definition({
  metric,
  applications,
  definitions,
  canConfigure,
  reload,
}) {
  const [error, setError] = useState("");
  const [fields, setFields] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState(
    metric.applicationId
      ? `app:${metric.applicationId}`
      : metric.segmentId
        ? `segment:${metric.segmentId}`
        : "global",
  );
  const base = metric.baseKey ?? metric.key;
  const target =
    definitions.find(
      (item) =>
        (item.baseKey ?? item.key) === base &&
        item.scopeKey === (scope.split(":")[1] ?? "global"),
    ) ?? metric;
  const apps = applications.filter(
    (app) =>
      (!metric.applicationId || app.id === metric.applicationId) &&
      (!metric.segmentId || app.segmentId === metric.segmentId),
  );
  const histories = target.histories?.length
    ? target.histories
    : [{ version: target.version, effectiveFrom: target.effectiveFrom }];
  const noScalar =
    target.formulaId === "weighted" ||
    /^(ai_|ai_utilization)/.test(base) ||
    [
      "automation_growth",
      "automation_roi",
      "reduction_in_manual_effort",
      "manual_effort_reduction",
      "productivity_gain",
      "defect_reduction",
      "production_incident_reduction",
      "testing_cycle_time_improvement",
      "cycle_time_reduction",
    ].includes(base);
  /** Persist a strictly typed request and keep conflict/field feedback local. */
  async function submit(event, operation) {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    setFields({});
    setMessage("");
    try {
      if (operation === "observation")
        await client.observe({
          definitionId: metric.id,
          applicationId: data.applicationId,
          version: Number(data.version),
          source: "measured",
          unit: metric.unit,
          inputUnit: metric.inputUnit,
          observedAt: new Date(data.observedAt).toISOString(),
          numerator: data.numerator,
          ...(data.denominator ? { denominator: data.denominator } : {}),
          sourceReference: data.sourceReference,
          provenance: data.provenance,
          synthetic: data.synthetic === "true",
        });
      else {
        const weights =
          target.formulaId === "weighted"
            ? Object.fromEntries(
                client.allowedComponents
                  .filter((name) => data[`weight_${name}`])
                  .map((name) => [name, data[`weight_${name}`]]),
              )
            : {};
        if (
          target.formulaId === "weighted" &&
          (!Object.keys(weights).length ||
            Object.values(weights).some((value) => Number(value) <= 0) ||
            Math.abs(
              Object.values(weights).reduce(
                (sum, value) => sum + Number(value),
                0,
              ) - 1,
            ) > 0.0000001)
        ) {
          setFields({ weights: ["Positive component weights must sum to 1."] });
          return;
        }
        const scopeId = scope.split(":")[1];
        const app = applications.find((item) => item.id === scopeId);
        await client.configure(target.id, {
          version: target.version,
          effectiveFrom: new Date(data.effectiveFrom).toISOString(),
          ...(scope.startsWith("app:")
            ? { applicationId: scopeId, segmentId: app.segmentId }
            : scope.startsWith("segment:")
              ? { segmentId: scopeId }
              : {}),
          threshold: data.threshold || null,
          weights,
          freshnessHours: Number(data.freshnessHours),
          sourcePrecedence: data.sourcePrecedence.split(","),
          reason: data.reason,
        });
      }
      setMessage("Saved to PostgreSQL with audit history.");
      reload();
    } catch (failure) {
      setFields(failure.fields ?? {});
      setError(
        failure.status === 409
          ? `Conflict: ${failure.message} Reload before retrying. Your draft is retained.`
          : failure.message,
      );
    } finally {
      setBusy(false);
    }
  }
  /** Render a labeled native control with associated API field errors. */
  function input(name, label, props = {}) {
    return (
      <Field key={name} name={name} label={label} fields={fields}>
        {(accessibility) => (
          <input
            name={name}
            {...props}
            {...accessibility}
            aria-required={props.required || undefined}
          />
        )}
      </Field>
    );
  }
  return (
    <section className="card stack" aria-label={`${metric.name} definition`}>
      <h2>{metric.name}: calculation context</h2>
      <p>{metric.description}</p>
      <p>
        Definition {metric.id} · {metric.scopeKey ?? "global"} · current stored
        v{metric.version}; evaluated v{metric.configVersion ?? "—"}
      </p>
      <dl>
        <dt>Formula</dt>
        <dd>{metric.formulaId}</dd>
        <dt>Units</dt>
        <dd>
          {metric.inputUnit} inputs → {metric.unit}
        </dd>
        <dt>Source precedence</dt>
        <dd>{metric.sourcePrecedence.join(" → ")}</dd>
        <dt>Effective from</dt>
        <dd>{metric.effectiveFrom}</dd>
        <dt>Freshness limit</dt>
        <dd>{metric.freshnessHours} hours</dd>
      </dl>
      <h3>Configuration history</h3>
      <ul>
        {histories.map((history) => (
          <li key={history.version}>
            v{history.version} · {history.effectiveFrom} · {history.reason}
          </li>
        ))}
      </ul>
      <Provenance items={metric.provenance ?? []} />
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <Button variant="secondary" onClick={reload}>
        Reload metrics
      </Button>
      {canConfigure && (
        <>
          {noScalar ? (
            <p>
              Scalar observation unavailable: this metric requires attributable
              baseline/cost or governed component sources. Use the source
              workflow, not an invented score or benefit.
            </p>
          ) : (
            <form
              className="stack"
              onSubmit={(event) => submit(event, "observation")}
            >
              <h3>Record measured input</h3>
              <Field
                name="applicationId"
                label="Observation application"
                fields={fields}
              >
                {(accessibility) => (
                  <select name="applicationId" required {...accessibility}>
                    {apps.map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.name ?? "Label unavailable"}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {input("observedAt", "Observed at (local time)", {
                type: "datetime-local",
                required: true,
              })}
              <Field
                name="version"
                label="Effective configuration version"
                fields={fields}
              >
                {(accessibility) => (
                  <select
                    name="version"
                    defaultValue={metric.configVersion ?? metric.version}
                    {...accessibility}
                  >
                    {(metric.histories?.length
                      ? metric.histories
                      : histories
                    ).map((history) => (
                      <option key={history.version} value={history.version}>
                        v{history.version} — from {history.effectiveFrom}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <p>
                Choose the version effective at the observation instant. Times
                are converted to UTC; the server checks the effective range.
              </p>
              {input("numerator", `Numerator (${metric.inputUnit})`, {
                inputMode: "decimal",
                pattern: "(0|[1-9][0-9]{0,11})(\\.[0-9]{1,6})?",
                required: true,
              })}
              {metric.formulaId === "ratio" &&
                input("denominator", `Denominator (${metric.inputUnit})`, {
                  inputMode: "decimal",
                  required: true,
                })}
              {input("sourceReference", "Source reference", {
                minLength: 5,
                maxLength: 300,
                required: true,
              })}
              <Field
                name="provenance"
                label="Provenance and measurement method"
                fields={fields}
              >
                {(accessibility) => (
                  <textarea
                    name="provenance"
                    minLength={10}
                    maxLength={1000}
                    required
                    {...accessibility}
                  />
                )}
              </Field>
              <Field
                name="synthetic"
                label="Observation classification"
                fields={fields}
              >
                {(accessibility) => (
                  <select
                    name="synthetic"
                    required
                    defaultValue=""
                    {...accessibility}
                  >
                    <option value="" disabled>
                      Choose explicitly
                    </option>
                    <option value="false">Non-synthetic measured input</option>
                    <option value="true">
                      Synthetic test input — not realized benefit
                    </option>
                  </select>
                )}
              </Field>
              <Button busy={busy} disabled={!apps.length}>
                Save observation
              </Button>
            </form>
          )}
          <form className="stack" onSubmit={(event) => submit(event, "config")}>
            <h3>Configure definition v{target.version}</h3>
            <label>
              Configuration scope
              <select
                value={scope}
                onChange={(event) => setScope(event.target.value)}
              >
                {!metric.segmentId && (
                  <option value="global">
                    Global — platform authority required
                  </option>
                )}
                {[
                  ...new Map(
                    apps
                      .filter((app) => app.segmentId)
                      .map((app) => [app.segmentId, app]),
                  ).values(),
                ].map((app) => (
                  <option
                    key={app.segmentId}
                    value={`segment:${app.segmentId}`}
                  >
                    {app.segment?.name ?? "Segment label unavailable"} (segment
                    variant)
                  </option>
                ))}
                {apps.map((app) => (
                  <option key={app.id} value={`app:${app.id}`}>
                    {app.name ?? "Application label unavailable"} (application
                    variant)
                  </option>
                ))}
              </select>
            </label>
            <p>
              Editing {target.id}, v{target.version}. Scoped writes create/reuse
              a variant; they do not change the global definition.
            </p>
            {target.formulaId === "weighted" && (
              <fieldset>
                <legend>Allowlisted weights (blank excludes component)</legend>
                {client.allowedComponents.map((name) =>
                  input(`weight_${name}`, `${name} weight`, {
                    defaultValue: target.weights?.[name] ?? "",
                    inputMode: "decimal",
                  }),
                )}
                {fields.weights && (
                  <p role="alert">{fields.weights.join(" ")}</p>
                )}
              </fieldset>
            )}
            {input("effectiveFrom", "Effective from (local time)", {
              type: "datetime-local",
              required: true,
            })}
            <Field
              name="sourcePrecedence"
              label="Source precedence"
              fields={fields}
            >
              {(accessibility) => (
                <select
                  name="sourcePrecedence"
                  defaultValue={target.sourcePrecedence.join(",")}
                  {...accessibility}
                >
                  {[
                    "internal,measured",
                    "measured,internal",
                    "internal",
                    "measured",
                  ].map((value) => (
                    <option key={value} value={value}>
                      {value.replace(",", " → ")}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {input("freshnessHours", "Freshness hours", {
              type: "number",
              min: 1,
              max: 8760,
              defaultValue: target.freshnessHours,
              required: true,
            })}
            {input("threshold", `Threshold (${target.unit})`, {
              defaultValue: target.threshold ?? "",
              inputMode: "decimal",
            })}
            <Field name="reason" label="Reason" fields={fields}>
              {(accessibility) => (
                <textarea
                  name="reason"
                  minLength={10}
                  maxLength={500}
                  required
                  {...accessibility}
                />
              )}
            </Field>
            <Button busy={busy}>Save definition</Button>
          </form>
        </>
      )}
    </section>
  );
}
Definition.propTypes = {
  metric: PropTypes.object.isRequired,
  applications: PropTypes.array.isRequired,
  definitions: PropTypes.array.isRequired,
  canConfigure: PropTypes.bool.isRequired,
  reload: PropTypes.func.isRequired,
};
/** Gate the role dashboard and cancel stale scoped requests. */
export default function IntelligencePage({ defaultView }) {
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    refresh,
  } = useSession();
  const workspace = useWorkspace();
  const [params, setParams] = useSearchParams();
  const roleView =
    session?.user.role === "Executive Leadership"
      ? "executive"
      : session?.user.role === "Segment Leader"
        ? "segment"
        : /Automation|SDET/.test(session?.user.role ?? "")
          ? "automation"
          : "quality";
  const requestedView =
    params.get("view") ??
    defaultView ??
    workspace?.preferences?.dashboard.view ??
    roleView;
  const view = views.includes(requestedView) ? requestedView : roleView;
  const [data, setData] = useState(null);
  const [registry, setRegistry] = useState([]);
  const [choices, setChoices] = useState({
    applications: [],
    segments: [],
    releases: [],
    environments: [],
    errors: [],
  });
  const [draft, setDraft] = useState(Object.fromEntries(params));
  const [filterError, setFilterError] = useState("");
  useEffect(() => setDraft(Object.fromEntries(params)), [params]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const query = params.toString();
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    client
      .definitions(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRegistry(result.items);
      })
      .catch((failure) => {
        if (failure.name !== "AbortError")
          setChoices((current) => ({
            ...current,
            errors: [...current.errors, `Definitions: ${failure.message}`],
          }));
      });
    client
      .selectors(
        {
          segmentId: params.get("segmentId"),
          applicationId: params.get("applicationId"),
        },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setChoices(result);
      })
      .catch((failure) => {
        if (failure.name !== "AbortError")
          setChoices((current) => ({ ...current, errors: [failure.message] }));
      });
    return () => controller.abort();
  }, [session, params.get("segmentId"), params.get("applicationId"), revision]);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const filters = Object.fromEntries(
      [...new URLSearchParams(query)].filter(([name]) => name in filterNames),
    );
    client
      .dashboard(view, filters, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((failure) => {
        if (failure.name !== "AbortError") {
          setError(failure.message);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [session, view, query, revision]);
  const reload = () => setRevision((value) => value + 1);
  if (sessionLoading)
    return (
      <main className="page" role="status">
        Restoring session…
      </main>
    );
  if (sessionError)
    return (
      <main className="page">
        <p role="alert">{sessionError}</p>
        <Button onClick={refresh}>Retry session</Button>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const canConfigure = [
    ...session.permissions,
    ...session.scopes.flatMap((scope) => scope.permissions ?? []),
  ].some((p) => p?.resource === "intelligence" && p.permission === "Configure");
  const selectedRoot = data?.metrics.find(
    (metric) => metric.key === params.get("metric"),
  );
  const selected =
    selectedRoot?.scopePartitions?.find(
      (part) => part.metric?.id === params.get("definition"),
    )?.metric ?? selectedRoot;
  const priorities = {
    executive: ["Executive", "Release", "Production"],
    segment: ["Context", "Executive", "Governance"],
    application: ["Context", "Executive", "Testing"],
    quality: ["Testing", "Release", "Governance"],
    adoption: ["Adoption"],
    automation: ["Automation", "Testing"],
  };
  const categories = [
    ...new Set([
      ...priorities[view],
      ...(data?.metrics ?? []).map((metric) => metric.category),
    ]),
  ];
  const selectionApps = choices.applications.length
    ? choices.applications
    : (data?.applications ?? []);
  const options = {
    applicationId: selectionApps
      .filter((app) => !draft.segmentId || app.segmentId === draft.segmentId)
      .map((app) => [app.id, app.name ?? "Application label unavailable"]),
    segmentId: choices.segments.length
      ? choices.segments.map((segment) => [segment.id, segment.name])
      : [
          ...new Map(
            selectionApps
              .filter((app) => app.segmentId)
              .map((app) => [
                app.segmentId,
                [
                  app.segmentId,
                  app.segment?.name ?? "Segment label unavailable",
                ],
              ]),
          ).values(),
        ],
    releaseId: choices.releases.map((release) => [release.id, release.name]),
    environmentId: choices.environments.map((environment) => [
      environment.id,
      environment.name,
    ]),
    productArea: [
      ...new Set(selectionApps.map((app) => app.productArea).filter(Boolean)),
    ].map((area) => [area, area]),
    riskLevel: ["Low", "Medium", "High", "Critical", "Unavailable"].map(
      (value) => [value, value],
    ),
    qualityStatus: ["Pass", "Warning", "Fail", "Waived", "Unavailable"].map(
      (value) => [value, value],
    ),
  };
  return (
    <Shell>
      <main className="page stack intelligence-page" id="main">
        <header>
          <p className="muted">QUALITY INTELLIGENCE · {session.user.role}</p>
          <h1>{view[0].toUpperCase() + view.slice(1)} intelligence</h1>
          <p>
            Evidence first. No inferred business benefits or AI predictions.
          </p>
        </header>
        <nav
          aria-label="Intelligence views"
          className="page-view-nav"
          tabIndex={0}
        >
          {views.map((item) => (
            <Link
              key={item}
              to={`?${new URLSearchParams({ ...Object.fromEntries(params), view: item })}`}
              aria-current={view === item ? "page" : undefined}
            >
              {item}{" "}
            </Link>
          ))}
        </nav>
        {!loading && !error && data && (
          <section
            className="page-scorecard"
            aria-label="Intelligence at a glance"
          >
            <h2>Scope scorecard</h2>
            <dl className="intelligence-scorecard">
              {data.metrics
                .filter(
                  (metric) =>
                    metric.category ===
                    categories.find((category) =>
                      data.metrics.some((item) => item.category === category),
                    ),
                )
                .slice(0, 3)
                .map((metric) => (
                  <div key={metric.id}>
                    <dt>{metric.name}</dt>
                    <dd>
                      <strong>
                        {metric.pooling === "NotPooled"
                          ? "Not pooled"
                          : valueLabel(metric.value)}
                      </strong>{" "}
                      {metric.unit}
                    </dd>
                    <dd className="muted">
                      {metric.freshness} · threshold advisory:{" "}
                      {metric.thresholdRisk ?? "Unavailable"}
                    </dd>
                  </div>
                ))}
            </dl>
          </section>
        )}
        <form
          className="page-filters"
          onSubmit={(event) => {
            event.preventDefault();
            setFilterError("");
            const values = Object.fromEntries(
              new FormData(event.currentTarget),
            );
            for (const name of ["startDate", "endDate"])
              if (values[name])
                values[name] = new Date(`${values[name]}:00Z`).toISOString();
            if (
              values.startDate &&
              values.endDate &&
              values.startDate >= values.endDate
            ) {
              setFilterError("Start must precede exclusive end.");
              return;
            }
            if (values.endDate && new Date(values.endDate) > new Date()) {
              setFilterError("End date cannot be in the future.");
              return;
            }
            setParams({
              view,
              ...Object.fromEntries(
                Object.entries(values).filter(([, value]) => value),
              ),
            });
          }}
        >
          <div className="page-primary-filters">
            {Object.entries(filterNames)
              .filter(([name]) => ["segmentId", "applicationId"].includes(name))
              .map(([name, label]) => (
                <label key={name}>
                  {name.endsWith("Date") ? `${label} (UTC)` : label}
                  {name.endsWith("Date") ? (
                    <input
                      name={name}
                      type="datetime-local"
                      value={draft[name]?.slice(0, 16) ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, [name]: event.target.value })
                      }
                      aria-invalid={!!filterError}
                      aria-describedby={
                        filterError ? "filter-error" : undefined
                      }
                    />
                  ) : (
                    <select
                      name={name}
                      value={draft[name] ?? ""}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          [name]: event.target.value,
                          ...(name === "segmentId"
                            ? {
                                applicationId: "",
                                releaseId: "",
                                environmentId: "",
                              }
                            : name === "applicationId"
                              ? { releaseId: "", environmentId: "" }
                              : {}),
                        })
                      }
                    >
                      <option value="">
                        All authorized {label.toLowerCase()}s
                      </option>
                      {draft[name] &&
                        !options[name].some(([id]) => id === draft[name]) && (
                          <option value={draft[name]}>
                            Selected reference — label unavailable
                          </option>
                        )}
                      {options[name].map(([id, text]) => (
                        <option key={id} value={id}>
                          {text}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              ))}
          </div>
          <details className="page-advanced-filters">
            <summary>Advanced filters · Details</summary>
            <div className="page-filter-grid">
              {Object.entries(filterNames)
                .filter(
                  ([name]) => !["segmentId", "applicationId"].includes(name),
                )
                .map(([name, label]) => (
                  <label key={name}>
                    {name.endsWith("Date") ? `${label} (UTC)` : label}
                    {name.endsWith("Date") ? (
                      <input
                        name={name}
                        type="datetime-local"
                        value={draft[name]?.slice(0, 16) ?? ""}
                        onChange={(event) =>
                          setDraft({ ...draft, [name]: event.target.value })
                        }
                        aria-invalid={!!filterError}
                        aria-describedby={
                          filterError ? "filter-error" : undefined
                        }
                      />
                    ) : (
                      <select
                        name={name}
                        value={draft[name] ?? ""}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            [name]: event.target.value,
                            ...(name === "segmentId"
                              ? {
                                  applicationId: "",
                                  releaseId: "",
                                  environmentId: "",
                                }
                              : name === "applicationId"
                                ? { releaseId: "", environmentId: "" }
                                : {}),
                          })
                        }
                      >
                        <option value="">
                          All authorized {label.toLowerCase()}s
                        </option>
                        {draft[name] &&
                          !options[name].some(([id]) => id === draft[name]) && (
                            <option value={draft[name]}>
                              Selected reference — label unavailable
                            </option>
                          )}
                        {options[name].map(([id, text]) => (
                          <option key={id} value={id}>
                            {text}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                ))}
            </div>
          </details>
          {filterError && (
            <p role="alert" id="filter-error">
              {filterError}
            </p>
          )}
          <div className="page-filter-actions">
            <Button variant="secondary">Apply filters</Button>
            <Link to={`?view=${view}`}>Clear filters</Link>
          </div>
          {choices.errors.map((message) => (
            <p key={message} role="status">
              Selector unavailable: {message}. Source access remains
              independently authorized.
            </p>
          ))}
        </form>
        {loading && <p role="status">Loading scoped evidence…</p>}
        {error && (
          <section>
            <p role="alert">{error}</p>
            <Button onClick={reload}>Retry intelligence</Button>
          </section>
        )}
        {!loading && !error && data && (
          <>
            <p>
              {data.startDate} to {data.endDate} · {data.applications.length}{" "}
              authorized applications
            </p>
            {!data.applications.length && (
              <p role="status">No applications match this authorized scope.</p>
            )}
            <WorkforceMetrics metrics={data.agentMetrics} />
            {selected && (
              <Definition
                key={`${selected.id}:${selected.version}`}
                metric={selected}
                applications={data.applications}
                definitions={registry}
                canConfigure={canConfigure}
                reload={reload}
              />
            )}
            <section
              hidden={workspace?.preferences?.dashboard.showInsights === false}
            >
              <h2>Decision priorities</h2>
              <p>
                {
                  data.metrics.filter(
                    (metric) => metric.thresholdRisk === "Review",
                  ).length
                }{" "}
                threshold reviews ·{" "}
                {data.metrics.filter((metric) => metric.value === null).length}{" "}
                unavailable aggregates. Review missing sources before
                certification.
              </p>
              <h3>Recommended actions</h3>
              <ul>
                {data.recommendations.map((action) => (
                  <li key={action.metricKey}>
                    <Link to={action.href}>{action.message}</Link>{" "}
                    <span className="muted">{action.type}</span>
                  </li>
                ))}
              </ul>
            </section>
            {(view === "segment" || view === "application") && (
              <section>
                <h2>Application context and ownership</h2>
                <ul>
                  {data.applications.map((app) => (
                    <li key={app.id}>
                      <Link to={`/applications?detail=${app.id}`}>
                        {app.name}
                      </Link>{" "}
                      · {app.segment?.name ?? "Segment label unavailable"} ·
                      Owner details are not returned by the intelligence API;
                      open the authorized application record.
                    </li>
                  ))}
                </ul>
                <p>
                  Governed agent recommendations and related demand are
                  unavailable until their feature slices.
                </p>
              </section>
            )}
            {categories.map((category) => (
              <section
                key={category}
                className="stack"
                aria-label={`${category} metrics`}
              >
                <h2>
                  {category === "Executive"
                    ? "Decision scorecard"
                    : `${category} evidence`}
                </h2>
                {!data.metrics.some(
                  (metric) => metric.category === category,
                ) && (
                  <p>
                    No definitions available for this category.{" "}
                    <Link to="/intelligence">Reload authorized registry</Link>
                  </p>
                )}
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {data.metrics
                    .filter((metric) => metric.category === category)
                    .map((metric) => (
                      <Metric
                        key={metric.id}
                        metric={metric}
                        applications={data.applications}
                        selected={selected?.id === metric.id}
                        onSelect={(key, definitionId) => {
                          const next = new URLSearchParams(params);
                          next.set("metric", key);
                          next.set("definition", definitionId);
                          setParams(next);
                        }}
                      />
                    ))}
                </div>
              </section>
            ))}
          </>
        )}
      </main>
    </Shell>
  );
}
IntelligencePage.propTypes = { defaultView: PropTypes.oneOf(views) };
