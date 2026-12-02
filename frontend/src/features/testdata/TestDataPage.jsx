/** Manage metadata-only inventory, requests and audited synthetic operations. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
const labels = {
  code: "Dataset code",
  name: "Dataset name",
  applicationId: "Application UUID",
  segmentId: "Segment UUID",
  environmentId: "Environment UUID",
  ownerId: "Owner UUID",
  sourceSystem: "Source system label",
  expirationDate: "Expiration (ISO UTC)",
  suiteIds: "Linked suite UUIDs (comma-separated)",
  requirementKeys: "Requirement keys (comma-separated)",
};
const choices = {
  dataType: ["Claims", "Policy", "Member", "Reference", "Other"],
  sensitivity: ["Public", "Internal", "PII", "PHI", "Restricted"],
};
/** Preserve rejected form values and associate field errors. */
function Editor({ initial, request, busy, errors, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [localErrors, setLocalErrors] = useState({});
  const allErrors = { ...errors, ...localErrors };
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const invalid = client.validate(form, request);
        setLocalErrors(invalid);
        if (Object.keys(invalid).length) return;
        const { ownerId, ...requestForm } = form;
        onSave({
          ...(request ? requestForm : form),
          requirementKeys: String(form.requirementKeys ?? "")
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          suiteIds: String(form.suiteIds ?? "")
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
        });
      }}
    >
      <h2>
        {request
          ? "Request test data"
          : initial.version
            ? "Edit draft dataset"
            : "Create dataset"}
      </h2>
      <p>
        Catalog metadata only. Do not enter PHI, identifiers, credentials or
        data rows.
      </p>
      <div className="form-grid">
        {Object.entries(labels)
          .filter(([key]) => !request || key !== "ownerId")
          .map(([key, label]) => (
            <FormField
              key={key}
              id={`data-${key}`}
              label={label}
              value={form[key] ?? ""}
              required={!["suiteIds", "requirementKeys"].includes(key)}
              error={allErrors[key]}
              onChange={(event) =>
                setForm({ ...form, [key]: event.target.value })
              }
            />
          ))}
        {Object.entries(choices).map(([key, values]) => (
          <div className="field" key={key}>
            <label htmlFor={`data-${key}`}>
              {key === "dataType" ? "Data type" : "Sensitivity"}
            </label>
            <select
              id={`data-${key}`}
              value={form[key]}
              aria-invalid={Boolean(allErrors[key])}
              aria-describedby={
                allErrors[key] ? `data-${key}-error` : undefined
              }
              onChange={(event) =>
                setForm({ ...form, [key]: event.target.value })
              }
            >
              {values.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            {allErrors[key] && (
              <p id={`data-${key}-error`} role="alert" className="error">
                {allErrors[key]}
              </p>
            )}
          </div>
        ))}
        <label>
          <input
            type="checkbox"
            checked={form.synthetic}
            aria-invalid={Boolean(allErrors.synthetic)}
            aria-describedby={
              allErrors.synthetic ? "data-synthetic-error" : undefined
            }
            onChange={(event) =>
              setForm({ ...form, synthetic: event.target.checked })
            }
          />{" "}
          Synthetic data
        </label>
        {allErrors.synthetic && (
          <p id="data-synthetic-error" role="alert" className="error">
            {allErrors.synthetic}
          </p>
        )}
      </div>
      <div className="actions">
        <Button disabled={busy} type="submit">
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="secondary" type="button" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
Editor.propTypes = {
  initial: PropTypes.object.isRequired,
  request: PropTypes.bool,
  busy: PropTypes.bool,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Keep filters and expanded records shareable while surfacing failed writes. */
export default function TestDataPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [inventory, setInventory] = useState(null),
    [detail, setDetail] = useState(null),
    [editor, setEditor] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null),
    [errors, setErrors] = useState({}),
    [message, setMessage] = useState(""),
    [revision, setRevision] = useState(0),
    [expiration, setExpiration] = useState("");
  const requests = params.get("tab") === "requests",
    base = requests ? "/data-requests" : "/datasets";
  const filters = Object.fromEntries(
    [...params].filter(([key]) => !["tab", "id"].includes(key)),
  );
  /** Resolve exact resource grants without assuming an engineer persona. */
  function allowed(permission, resource = "testdata", row = detail) {
    return (
      session?.permissions?.some(
        (p) => p.resource === resource && p.permission === permission,
      ) ||
      session?.scopes?.some(
        (x) =>
          (!row ||
            (x.segmentId === row.segmentId &&
              (!x.applicationId || x.applicationId === row.applicationId))) &&
          x.permissions.some(
            (p) => p.resource === resource && p.permission === permission,
          ),
      )
    );
  }
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setInventory(null);
    setDetail(null);
    setError(null);
    Promise.all([
      client.read(base, filters, controller.signal),
      params.get("id")
        ? client.read(`${base}/${params.get("id")}`, {}, controller.signal)
        : Promise.resolve(null),
    ])
      .then(([list, row]) => {
        setInventory(list);
        setDetail(row);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => controller.abort();
  }, [session, params.toString(), revision]);
  /** Preserve forms on conflict and refresh only after successful persistence. */
  async function write(path, body, method = "POST") {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const row = await client.write(path, body, method);
      setEditor(null);
      setMessage("Saved audited test-data operation.");
      setRevision((v) => v + 1);
      if (row.id) setParams({ ...Object.fromEntries(params), id: row.id });
    } catch (e) {
      setError(
        e.status === 409
          ? `${e.message} Reload before retrying; your form is preserved.`
          : e.message,
      );
      setErrors(client.fieldErrors(e.fields));
    } finally {
      setBusy(false);
    }
  }
  /** Confirm irreversible workflow intent using the native accessible browser prompt. */
  function confirmAction(action, path, body) {
    if (
      action === "refresh" &&
      expiration &&
      !client.validExpiration(expiration)
    ) {
      setErrors({
        expirationDate:
          "Enter a future ISO instant with UTC or an explicit offset.",
      });
      return;
    }
    if (
      window.confirm(
        `${action[0].toUpperCase() + action.slice(1)} ${detail.name}? This audited operation persists metadata and retains history.`,
      )
    )
      write(path, body);
  }
  /** Open only the full metadata fields accepted by the API. */
  function openEditor(edit = false) {
    const initial = edit
      ? Object.fromEntries(
          [
            ...Object.keys(labels),
            ...Object.keys(choices),
            "synthetic",
            "version",
          ].map((key) => [
            key,
            ["suiteIds", "requirementKeys"].includes(key)
              ? (detail[key] ?? []).join(",")
              : detail[key],
          ]),
        )
      : {
          code: "",
          name: "",
          applicationId: filters.applicationId ?? "",
          segmentId: filters.segmentId ?? "",
          environmentId: filters.environmentId ?? "",
          ownerId: session.user.id,
          sourceSystem: "Synthetic fixture",
          expirationDate: new Date(Date.now() + 86400000 * 30).toISOString(),
          suiteIds: "",
          requirementKeys: "",
          dataType: "Reference",
          sensitivity: "Internal",
          synthetic: true,
        };
    setEditor(initial);
  }
  if (loading) return <p role="status">Loading session…</p>;
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page stack">
        <h1>Test data operations</h1>
        <p>
          Synthetic provisioning. Metadata and audited outcomes persist in
          PostgreSQL; no external source exchange or raw data display.
        </p>
        <nav className="actions" aria-label="Test data views">
          <Link to="/testdata" aria-current={!requests ? "page" : undefined}>
            Inventory
          </Link>
          <Link
            to="/testdata?tab=requests"
            aria-current={requests ? "page" : undefined}
          >
            Requests
          </Link>
        </nav>
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setParams({
              ...Object.fromEntries(params),
              ...Object.fromEntries(data),
              page: "1",
              id: "",
            });
          }}
        >
          {[
            ["q", "Search"],
            ["applicationId", "Filter application UUID"],
            ["segmentId", "Filter segment UUID"],
            ["environmentId", "Filter environment UUID"],
            ["ownerId", "Filter owner UUID"],
            ["sensitivity", "Filter sensitivity"],
            ["status", "Filter status"],
          ].map(([key, label]) => (
            <FormField
              key={key}
              id={`filter-${key}`}
              name={key}
              label={label}
              defaultValue={filters[key] ?? ""}
            />
          ))}
          <div className="field">
            <label htmlFor="filter-sort">Sort by</label>
            <select
              id="filter-sort"
              name="sort"
              defaultValue={filters.sort ?? "createdAt"}
            >
              <option value="createdAt">Created</option>
              <option value="name">Name</option>
              <option value="expirationDate">Expiration</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-direction">Sort direction</label>
            <select
              id="filter-direction"
              name="direction"
              defaultValue={filters.direction ?? "desc"}
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
          <Button type="submit" variant="secondary">
            Apply filters
          </Button>
        </form>
        {error && (
          <div role="alert" className="error">
            {error}
            <Button
              variant="secondary"
              onClick={() => setRevision((v) => v + 1)}
            >
              Reload
            </Button>
          </div>
        )}
        <p role="status">{message}</p>
        {allowed("Create", requests ? "data-requests" : "testdata", null) && (
          <Button onClick={() => openEditor()}>
            {requests ? "Request test data" : "Create dataset"}
          </Button>
        )}
        {editor && (
          <Editor
            key={editor.id ?? editor.version ?? "new"}
            initial={editor}
            request={requests}
            busy={busy}
            errors={errors}
            onCancel={() => setEditor(null)}
            onSave={(body) =>
              write(
                editor.version ? `${base}/${detail.id}` : base,
                body,
                editor.version ? "PATCH" : "POST",
              )
            }
          />
        )}
        {!inventory && !error && <p role="status">Loading test data…</p>}
        {inventory && (
          <section className="card stack">
            <h2>{requests ? "Data requests" : "Dataset inventory"}</h2>
            {!inventory.items.length && (
              <p>No test data matches these filters.</p>
            )}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      "Dataset",
                      "Type",
                      "Sensitivity",
                      "Masking",
                      "Provisioning / request",
                      "Expiration",
                    ].map((value) => (
                      <th scope="col" key={value}>
                        {value}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {inventory.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link
                          to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: row.id })}`}
                        >
                          {row.name}
                        </Link>
                        <p>{row.code}</p>
                      </td>
                      <td>{row.dataType}</td>
                      <td>{row.sensitivity}</td>
                      <td>{row.maskingStatus ?? "Not provisioned"}</td>
                      <td>{row.provisioningStatus ?? row.status}</td>
                      <td>{row.expirationDate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="actions">
              <Button
                variant="secondary"
                disabled={Number(filters.page ?? 1) <= 1}
                onClick={() =>
                  setParams({
                    ...Object.fromEntries(params),
                    page: String(Number(filters.page ?? 1) - 1),
                  })
                }
              >
                Previous
              </Button>
              <span>
                Page {filters.page ?? 1} · {inventory.total} records
              </span>
              <Button
                variant="secondary"
                disabled={
                  Number(filters.page ?? 1) * inventory.pageSize >=
                  inventory.total
                }
                onClick={() =>
                  setParams({
                    ...Object.fromEntries(params),
                    page: String(Number(filters.page ?? 1) + 1),
                  })
                }
              >
                Next
              </Button>
            </div>
          </section>
        )}
        {detail && detail.id === params.get("id") && (
          <section className="card stack">
            <h2>{detail.name}</h2>
            <dl>
              {Object.entries(detail)
                .filter(
                  ([key, value]) =>
                    !Array.isArray(value) && typeof value !== "object",
                )
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{String(value)}</dd>
                  </div>
                ))}
            </dl>
            <div className="actions">
              <Link to={`/applications?id=${detail.applicationId}`}>
                Linked application
              </Link>
              <Link to={`/environments?id=${detail.environmentId}`}>
                Linked environment
              </Link>
              {(detail.suiteIds ?? []).map((id) => (
                <Link key={id} to={`/repository?suiteId=${id}`}>
                  Suite {id}
                </Link>
              ))}
            </div>
            {!requests && (
              <>
                <p>
                  Readiness: {detail.readiness.status}{" "}
                  {detail.readiness.issues.join("; ")}
                </p>
                {allowed("Edit") && detail.provisioningStatus === "Draft" && (
                  <Button variant="secondary" onClick={() => openEditor(true)}>
                    Edit draft
                  </Button>
                )}
                <FormField
                  id="refresh-expiration"
                  label="Renew expiration (ISO UTC, refresh only)"
                  value={expiration}
                  error={errors.expirationDate}
                  onChange={(event) => setExpiration(event.target.value)}
                />
                <div className="actions">
                  {["provision", "mask", "refresh", "retire"]
                    .filter((action) =>
                      allowed(action === "retire" ? "Edit" : "Execute"),
                    )
                    .map((action) => (
                      <Button
                        key={action}
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          confirmAction(
                            action,
                            `${base}/${detail.id}/${action}`,
                            {
                              version: detail.version,
                              ...(action === "refresh" && expiration
                                ? { expirationDate: expiration }
                                : {}),
                            },
                          )
                        }
                      >
                        {action[0].toUpperCase() + action.slice(1)}
                      </Button>
                    ))}
                </div>
              </>
            )}
            {requests && detail.status === "Pending" && (
              <div className="actions">
                {["fulfill", "reject", "cancel"]
                  .filter((action) =>
                    allowed(
                      action === "fulfill" ? "Execute" : "Edit",
                      "data-requests",
                    ),
                  )
                  .map((action) => (
                    <Button
                      key={action}
                      disabled={busy}
                      variant="secondary"
                      onClick={() =>
                        confirmAction(action, `${base}/${detail.id}/action`, {
                          version: detail.version,
                          action,
                        })
                      }
                    >
                      {action[0].toUpperCase() + action.slice(1)}
                    </Button>
                  ))}
              </div>
            )}
            {requests && detail.datasetId && (
              <Link to={`/testdata?id=${detail.datasetId}`}>
                Fulfilled dataset
              </Link>
            )}
            <p>
              Requirement keys:{" "}
              {(detail.requirementKeys ?? []).join(", ") || "None"}
            </p>
            {!requests && (
              <p>
                Synthetic outcome metadata: {detail.recordCount} logical
                records; no raw rows.
              </p>
            )}
            <h3>Operation history</h3>
            <ul>
              {(detail.operations ?? []).map((row) => (
                <li key={row.id}>
                  {row.action} · {row.status} · source version{" "}
                  {row.sourceVersion} · {row.createdAt}
                </li>
              ))}
            </ul>
            {!requests && (
              <>
                <h3>Usage history</h3>
                <ul>
                  {detail.usageHistory.map((row) => (
                    <li key={row.id}>
                      <Link to={`/executions?id=${row.executionId}`}>
                        Execution {row.executionId}
                      </Link>{" "}
                      · dataset version {row.datasetVersion}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </main>
    </Shell>
  );
}
