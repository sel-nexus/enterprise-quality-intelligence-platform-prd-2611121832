/** Extend Vital Integrity with measured rates and clearly separated simulations. */
import { useEffect, useState } from "react";
import { Navigate, useSearchParams, Link } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { InventoryExport } from "../reporting/InventoryExport";
import { Button } from "../../components/Button";
import * as api from "./client";
/** Present tabular capacity metrics and an accessible bounded gauge. */
export function CapacityMetrics({ data }) {
  return (
    <section className="card">
      <h2>Capacity overview</h2>
      <p>{data.reason}</p>
      <label>
        Capacity utilization {data.utilization ?? "Unavailable"}
        {data.utilization != null ? "%" : ""}
        <meter
          min="0"
          max="100"
          value={Math.min(100, Number(data.utilization ?? 0))}
          aria-label="Capacity utilization"
        />
      </label>
      <dl>
        {[
          "availableFte",
          "committedFte",
          "uncommittedFte",
          "overCapacityFte",
          "shortageFte",
          "skillCoverage",
        ].map((key) => (
          <div key={key}>
            <dt>{key.replace(/([A-Z])/g, " $1")}</dt>
            <dd>{data[key] ?? "Unavailable"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
CapacityMetrics.propTypes = { data: PropTypes.object.isRequired };
/** Draw measured capacity and demand alongside dashed simulated forecast with text alternatives. */
function Forecast({ data }) {
  const points = data.points ?? [],
    max = Math.max(
      1,
      ...points.flatMap((x) => [Number(x.upperFte), Number(x.actualDemandFte)]),
    );
  const line = (key) =>
    points
      .map(
        (x, i) => `${20 + i * 48},${160 - (Number(x[key] ?? 0) / max) * 130}`,
      )
      .join(" ");
  return (
    <section className="card">
      <h2>Rolling 12-month demand versus capacity</h2>
      <p>{data.provenance}</p>
      <svg
        viewBox="0 0 570 180"
        role="img"
        aria-label="Actual demand, actual capacity and simulated forecast"
      >
        <polyline
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2"
          points={line("actualDemandFte")}
        />
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          points={line("actualCapacityFte")}
        />
        <polyline
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2"
          strokeDasharray="5 4"
          points={line("forecastCapacityFte")}
        />
      </svg>
      <details>
        <summary>Forecast values and confidence bands (simulated)</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  "Month",
                  "Actual demand",
                  "Actual capacity",
                  "Simulated capacity",
                  "Lower",
                  "Upper",
                ].map((x) => (
                  <th scope="col" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((x) => (
                <tr key={x.month}>
                  <td>{x.month.slice(0, 7)}</td>
                  <td>{x.actualDemandFte}</td>
                  <td>{x.actualCapacityFte ?? "Unavailable"}</td>
                  <td>{x.forecastCapacityFte}</td>
                  <td>{x.lowerFte}</td>
                  <td>{x.upperFte}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
Forecast.propTypes = { data: PropTypes.object.isRequired };
/** Keep stable labeled controls and native form validation. */
function Field({ label, value, onChange, options, type = "text" }) {
  return (
    <label className="field">
      {label}
      {options ? (
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        >
          <option value="">Select</option>
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name ??
                `${x.skill} · ${x.availableFte} FTE · ${x.id.slice(0, 8)}`}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-label={label}
          value={value}
          type={type}
          onChange={(e) => onChange(e.target.value)}
          required
          aria-required="true"
        />
      )}
    </label>
  );
}
Field.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  options: PropTypes.array,
  type: PropTypes.string,
};
/** Load persisted data, preserve URL filters and never apply scenarios to actuals. */
export default function CapacityPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0),
    [proposal, setProposal] = useState({
      name: "",
      from: "",
      to: "",
      fte: "",
      reason: "",
    }),
    [selected, setSelected] = useState(null),
    [scenarioError, setScenarioError] = useState(""),
    [scenarioLoading, setScenarioLoading] = useState(false),
    [actual, setActual] = useState({
      segmentId: "",
      applicationId: "",
      portfolioId: "",
      squadId: "",
      skill: "",
      availableFte: "",
      committedFte: "",
      periodStart: "",
      periodEnd: "",
      provenance: "",
    }),
    [assignments, setAssignments] = useState([]),
    [notice, setNotice] = useState("");
  const filter = Object.fromEntries(
    [...params].filter(([k]) =>
      [
        "segmentId",
        "portfolioId",
        "squadId",
        "skill",
        "from",
        "to",
        "applicationId",
      ].includes(k),
    ),
  );
  const key = JSON.stringify(filter);
  useEffect(() => {
    if (!session) return;
    let active = true;
    setBusy(true);
    setData(null);
    setError("");
    Promise.all([
      api.snapshots(filter),
      api.summary(filter),
      api.forecast(filter),
      api.scenarios(filter),
    ])
      .then(([snapshots, summary, forecast, scenarios]) => {
        if (active) {
          setData({ snapshots, summary, forecast, scenarios });
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [session, key, refresh]);
  const scenarioId = params.get("scenarioId");
  useEffect(() => {
    let active = true;
    setSelected(null);
    setScenarioError("");
    if (!session || !scenarioId) {
      setScenarioLoading(false);
      return;
    }
    setScenarioLoading(true);
    api
      .scenarioDetail(scenarioId)
      .then((row) => {
        if (active) setSelected(row);
      })
      .catch((e) => {
        if (active)
          setScenarioError(
            e.status === 404
              ? "Scenario not found."
              : e.status === 403
                ? "Scenario access changed. Request access to its frozen scope."
                : e.message,
          );
      })
      .finally(() => {
        if (active) setScenarioLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session, scenarioId, refresh]);
  const change = (k, v) => setProposal((x) => ({ ...x, [k]: v }));
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const from = data.snapshots.items.find((x) => x.id === proposal.from);
      const row = await api.createScenario({
        name: proposal.name,
        segmentId: from.segmentId,
        applicationId: from.applicationId,
        reason: proposal.reason,
        transfers: [
          {
            fromSnapshotId: proposal.from,
            toSnapshotId: proposal.to,
            fte: proposal.fte,
          },
        ],
      });
      setSelected(row);
      const next = new URLSearchParams(params);
      next.set("scenarioId", row.id);
      setParams(next);
      setRefresh((x) => x + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function evaluate() {
    setBusy(true);
    setError("");
    try {
      setSelected(await api.evaluate(selected.id, selected.version));
    } catch (e) {
      setError(
        e.status === 409
          ? "Conflict: reload the saved scenario; your proposal is retained."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  /** Validate actual fields and assignment conservation before the server transaction. */
  async function saveActual(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const decimal = /^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$/;
      if (
        !decimal.test(actual.availableFte) ||
        !decimal.test(actual.committedFte) ||
        assignments.some((x) => !decimal.test(x.fte))
      )
        throw new Error(
          "Use nonnegative decimal FTE with at most two decimal places.",
        );
      if (
        assignments.length &&
        Math.round(assignments.reduce((n, x) => n + Number(x.fte), 0) * 100) !==
          Math.round(Number(actual.committedFte) * 100)
      )
        throw new Error("Assignment total must equal committed FTE.");
      await api.createSnapshot({
        ...actual,
        applicationId: actual.applicationId || null,
        periodStart: new Date(actual.periodStart).toISOString(),
        periodEnd: new Date(actual.periodEnd).toISOString(),
        assignments,
      });
      setNotice("Actual capacity saved.");
      setAssignments([]);
      setRefresh((x) => x + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const references = data?.snapshots ?? {};
  const portfolios = references.choices ?? [];
  const teams = portfolios.flatMap((x) => x.teams ?? []);
  const canCreate = references.actions?.create ?? false;
  const canEdit = references.actions?.edit ?? false;
  const updateFilter = (k, v) => {
    const next = new URLSearchParams(params);
    v ? next.set(k, v) : next.delete(k);
    setParams(next);
  };
  if (loading) return <p role="status">Restoring session…</p>;
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page stack">
        <h1>Capacity and scenarios</h1>
        <InventoryExport
          category="demand-capacity"
          inventoryKind="capacity"
          params={params}
        />
        <p>Actual FTE ledger · Simulated forecasting · Human decisions only</p>
        <Link to="/integrations">Simulate Workday or Fieldglass sync</Link>
        <div className="filters">
          {["segmentId", "applicationId", "portfolioId", "squadId"].map((k) => {
            const options = {
              segmentId: references.segments ?? [],
              applicationId: references.applications ?? [],
              portfolioId: portfolios,
              squadId: teams,
            }[k];
            return (
              <label className="field" key={k}>
                {k}
                <select
                  aria-label={`Filter ${k}`}
                  value={params.get(k) ?? ""}
                  onChange={(e) => updateFilter(k, e.target.value)}
                >
                  <option value="">All</option>
                  {options.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <label className="field">
            Skill
            <input
              aria-label="Filter skill"
              list="capacity-skills"
              value={params.get("skill") ?? ""}
              onChange={(e) => updateFilter("skill", e.target.value)}
            />
          </label>
          <datalist id="capacity-skills">
            {(references.skills ?? []).map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
          {["from", "to"].map((k) => (
            <label className="field" key={k}>
              {k} UTC
              <input
                type="date"
                aria-label={`Filter ${k}`}
                value={params.get(k)?.slice(0, 10) ?? ""}
                onChange={(e) =>
                  updateFilter(
                    k,
                    e.target.value ? `${e.target.value}T00:00:00.000Z` : "",
                  )
                }
              />
            </label>
          ))}
        </div>
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">Loading capacity…</p>}
        {error && (
          <div role="alert">
            <p>{error}</p>
            <Button onClick={() => setRefresh((x) => x + 1)}>
              Retry / reload
            </Button>
          </div>
        )}
        {scenarioLoading && <p role="status">Loading saved scenario…</p>}
        {scenarioError && (
          <div role="alert">
            <p>{scenarioError}</p>
            <Button onClick={() => setRefresh((x) => x + 1)}>
              Reload scenario
            </Button>
          </div>
        )}
        {data && (
          <>
            {canCreate && (
              <section className="card">
                <h2>Record actual capacity</h2>
                <form onSubmit={saveActual}>
                  {["segmentId", "portfolioId", "squadId"].map((k) => (
                    <Field
                      key={k}
                      label={`Actual ${k}`}
                      value={actual[k]}
                      options={
                        k === "segmentId"
                          ? (references.segments ?? [])
                          : k === "portfolioId"
                            ? portfolios.filter(
                                (x) => x.segmentId === actual.segmentId,
                              )
                            : teams.filter(
                                (x) => x.portfolioId === actual.portfolioId,
                              )
                      }
                      onChange={(v) =>
                        setActual((x) => ({
                          ...x,
                          [k]: v,
                          ...(k === "segmentId"
                            ? {
                                portfolioId: "",
                                squadId: "",
                                applicationId: "",
                              }
                            : k === "portfolioId"
                              ? { squadId: "" }
                              : {}),
                        }))
                      }
                    />
                  ))}
                  <label className="field">
                    Actual application
                    <select
                      aria-label="Actual application"
                      value={actual.applicationId}
                      onChange={(e) =>
                        setActual((x) => ({
                          ...x,
                          applicationId: e.target.value,
                        }))
                      }
                    >
                      <option value="">Segment capacity</option>
                      {(references.applications ?? [])
                        .filter((x) => x.segmentId === actual.segmentId)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {[
                    "skill",
                    "availableFte",
                    "committedFte",
                    "periodStart",
                    "periodEnd",
                    "provenance",
                  ].map((k) => (
                    <Field
                      key={k}
                      label={`Actual ${k}`}
                      value={actual[k]}
                      type={k.startsWith("period") ? "datetime-local" : "text"}
                      onChange={(v) => setActual((x) => ({ ...x, [k]: v }))}
                    />
                  ))}
                  <h3>Committed demand assignments</h3>
                  {assignments.map((x, i) => (
                    <div key={i}>
                      <Field
                        label={`Assignment demand ${i + 1}`}
                        value={x.demandId}
                        options={(references.demands ?? []).filter(
                          (d) =>
                            d.portfolioId === actual.portfolioId &&
                            d.applicationId === (actual.applicationId || null),
                        )}
                        onChange={(v) =>
                          setAssignments((xs) =>
                            xs.map((x, j) =>
                              i === j ? { ...x, demandId: v } : x,
                            ),
                          )
                        }
                      />
                      <Field
                        label={`Assignment FTE ${i + 1}`}
                        value={x.fte}
                        onChange={(v) =>
                          setAssignments((xs) =>
                            xs.map((x, j) => (i === j ? { ...x, fte: v } : x)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        onClick={() =>
                          setAssignments((xs) => xs.filter((_, j) => j !== i))
                        }
                      >
                        Remove assignment {i + 1}
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    onClick={() =>
                      setAssignments((x) => [...x, { demandId: "", fte: "" }])
                    }
                  >
                    Add assignment
                  </Button>
                  <Button type="submit" disabled={busy}>
                    Save actual capacity
                  </Button>
                </form>
              </section>
            )}
            <CapacityMetrics data={data.summary} />
            <Forecast data={data.forecast} />
            <section className="card">
              <h2>Ranked portfolios</h2>
              {data.summary.portfolios.map((p) => (
                <p key={p.id}>
                  {p.name}: demand {p.demandFte}, available {p.availableFte},
                  gap {p.shortageFte} FTE
                </p>
              ))}
              <h2>Skill coverage</h2>
              {data.summary.skills.map((x) => (
                <p key={x.skill}>
                  {x.skill}: {x.fulfilledFte} / {x.requestedFte} FTE; shortage{" "}
                  {x.shortageFte}
                </p>
              ))}
              <h2>At-risk initiatives</h2>
              {data.summary.atRisk.map((x) => (
                <p key={x.id}>
                  {x.initiativeName} · {x.riskLevel} ·{" "}
                  {x.reasonCodes.join(", ")}
                </p>
              ))}
              <h2>AI advisory (simulation)</h2>
              <p>{data.summary.recommendations.narrative}</p>
              {data.summary.recommendations.items.map((x) => (
                <p key={x}>{x}</p>
              ))}
            </section>
            <section className="card">
              <h2>What-if reallocation</h2>
              <p>
                Only uncommitted FTE in the same skill and period may move.
                Actuals remain unchanged.
              </p>
              {canCreate && data.snapshots.items.length ? (
                <form onSubmit={save}>
                  <Field
                    label="Scenario name"
                    value={proposal.name}
                    onChange={(v) => change("name", v)}
                  />
                  <Field
                    label="From snapshot"
                    value={proposal.from}
                    options={data.snapshots.items}
                    onChange={(v) => {
                      change("from", v);
                      change("to", "");
                    }}
                  />
                  <Field
                    label="To snapshot"
                    value={proposal.to}
                    options={data.snapshots.items.filter((x) => {
                      const from = data.snapshots.items.find(
                        (x) => x.id === proposal.from,
                      );
                      return (
                        from &&
                        x.id !== from.id &&
                        x.skill === from.skill &&
                        x.periodStart === from.periodStart &&
                        x.periodEnd === from.periodEnd
                      );
                    })}
                    onChange={(v) => change("to", v)}
                  />
                  <Field
                    label="Transfer FTE"
                    value={proposal.fte}
                    onChange={(v) => change("fte", v)}
                  />
                  <Field
                    label="Decision rationale"
                    value={proposal.reason}
                    onChange={(v) => change("reason", v)}
                  />
                  <Button type="submit" disabled={busy}>
                    Save scenario
                  </Button>
                </form>
              ) : (
                <p>
                  {canCreate
                    ? "No snapshots available for scenario planning."
                    : "Read-only capacity access. Creation is unavailable."}
                </p>
              )}
              <h3>Saved scenarios</h3>
              {data.scenarios.items.map((x) => (
                <Button
                  key={x.id}
                  onClick={() => {
                    updateFilter("scenarioId", x.id);
                  }}
                >
                  {x.name}
                </Button>
              ))}
              {selected && (
                <article>
                  <h3>{selected.name}</h3>
                  <p>
                    {selected.reason} · Version {selected.version}
                  </p>
                  {canEdit && (
                    <Button disabled={busy} onClick={evaluate}>
                      Evaluate scenario
                    </Button>
                  )}
                  {selected.evaluation && (
                    <>
                      <p role="status">
                        Simulation evaluated. Actuals unchanged.
                      </p>
                      {selected.evaluation.before && (
                        <>
                          <h4>Before scenario</h4>
                          <CapacityMetrics data={selected.evaluation.before} />
                          <h4>After scenario</h4>
                          <CapacityMetrics data={selected.evaluation.after} />
                          {selected.evaluation.after.portfolios.map((x) => (
                            <p key={x.id}>
                              {x.name}: scenario shortage {x.shortageFte} FTE
                            </p>
                          ))}
                          {selected.evaluation.after.skills.map((x) => (
                            <p key={x.skill}>
                              {x.skill}: scenario fulfilled {x.fulfilledFte},
                              shortage {x.shortageFte} FTE
                            </p>
                          ))}
                        </>
                      )}
                      {selected.evaluation.comparison.map((x) => (
                        <p key={x.id}>
                          {x.id.slice(0, 8)}: {x.beforeFte} → {x.afterFte} FTE
                        </p>
                      ))}
                    </>
                  )}
                </article>
              )}
            </section>
          </>
        )}
      </main>
    </Shell>
  );
}
