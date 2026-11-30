/** Maintain connected assets with shareable scope, detail and conflict-safe forms. */
import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import * as client from "./client";
import { listApplications, listSegments } from "../applications/client";
export const kinds = {
  apis: "APIs & Services",
  technologies: "Technologies & Frameworks",
  dependencies: "Dependencies",
  contacts: "Ownership & Contacts",
};
const definitions = {
  apis: {
    name: "Name",
    code: "Code",
    applicationId: "Application ID",
    type: ["API", "Service"],
    protocol: ["REST", "SOAP", "GraphQL", "gRPC", "Messaging"],
    endpoint: "Endpoint (simulation reference)",
    ownerId: "Owner user ID",
    status: ["Active", "Inactive", "Retired"],
  },
  technologies: {
    name: "Name",
    releaseVersion: "Technology version",
    category: ["Language", "Framework", "Database", "Platform", "Tool"],
    framework: "Framework",
    applicationIds: "Application mappings (comma-separated IDs)",
  },
  contacts: {
    name: "Name",
    role: "Role",
    email: "Email",
    phone: "Phone",
    userId: "User ID (optional)",
    applicationIds: "Application mappings (comma-separated IDs)",
  },
  dependencies: {
    sourceApplicationId: "Source application ID",
    targetApplicationId: "Target application ID",
    type: ["Runtime", "Data", "Build", "Infrastructure"],
    criticality: ["High", "Medium", "Low"],
    description: "Description",
  },
};
/** Build form defaults without fabricating related identifiers. */
function blank(kind, applicationId) {
  return Object.fromEntries(
    Object.entries(definitions[kind]).map(([key, label]) => [
      key,
      Array.isArray(label)
        ? label[0]
        : key === "applicationIds"
          ? applicationId
            ? [applicationId]
            : []
          : key === "applicationId" || key === "sourceApplicationId"
            ? applicationId
            : key === "userId"
              ? null
              : "",
    ]),
  );
}
/** Render fields for precisely one discriminated model and preserve rejected inputs. */
function AssetForm({ kind, initial, busy, errors, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  /** Normalize mapping arrays and optional user association before calling the API. */
  function submit(event) {
    event.preventDefault();
    const body = { ...form, kind };
    if (typeof body.applicationIds === "string")
      body.applicationIds = body.applicationIds
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    if (kind === "contacts") body.userId = body.userId || null;
    onSave(body);
  }
  return (
    <section className="card stack" aria-labelledby="asset-editor">
      <h2 id="asset-editor">{initial.id ? "Edit asset" : "Create asset"}</h2>
      <form onSubmit={submit} className="stack">
        <div className="application-form-grid">
          {Object.entries(definitions[kind]).map(([key, label]) =>
            Array.isArray(label) ? (
              <label className="field" htmlFor={`asset-${key}`} key={key}>
                {key}
                <select
                  id={`asset-${key}`}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                >
                  {label.map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
            ) : (
              <FormField
                key={key}
                id={`asset-${key}`}
                label={label}
                value={
                  Array.isArray(form[key])
                    ? form[key].join(", ")
                    : (form[key] ?? "")
                }
                required={
                  !["applicationIds", "userId", "description"].includes(key)
                }
                maxLength={
                  key === "description" ? 4000 : key === "endpoint" ? 1000 : 200
                }
                type={
                  key === "email"
                    ? "email"
                    : key === "endpoint"
                      ? "url"
                      : "text"
                }
                error={errors[key]?.join(" ")}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            ),
          )}
        </div>
        <Button type="submit" busy={busy}>
          Save asset
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </form>
    </section>
  );
}
AssetForm.propTypes = {
  kind: PropTypes.string.isRequired,
  initial: PropTypes.object.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Load authoritative asset pages and expose all maintenance outcomes. */
export function AssetWorkspace({ session }) {
  const [params, setParams] = useSearchParams();
  const kind = Object.hasOwn(kinds, params.get("kind"))
    ? params.get("kind")
    : "apis";
  const [data, setData] = useState(null);
  const [selection, setSelection] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailId = params.get("detail");
  const [apps, setApps] = useState([]);
  const [segments, setSegments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState(null);
  const [fields, setFields] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  const key = params.toString();
  /** Preserve filters and selected resource in browser history. */
  function filter(name, value) {
    const next = new URLSearchParams(params);
    value ? next.set(name, value) : next.delete(name);
    if (name !== "page" && name !== "detail") next.set("page", "1");
    setParams(next);
  }
  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    const query = Object.fromEntries(new URLSearchParams(key));
    delete query.kind;
    delete query.detail;
    Promise.all([
      client.listAssets(kind, query, abort.signal),
      listApplications({ pageSize: 100 }, abort.signal),
      listSegments({ pageSize: 100 }, abort.signal),
    ])
      .then(([page, applications, selector]) => {
        if (active) {
          setData(page);
          setApps(applications.items);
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
      abort.abort();
    };
  }, [key, kind, revision]);
  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    setSelection(null);
    setDetailError("");
    setEditor(null);
    setConfirm(false);
    setDetailLoading(Boolean(detailId));
    if (detailId) client.getAsset(kind, detailId, abort.signal)
      .then((row) => { if (active) setSelection({ kind, row }); })
      .catch((failure) => { if (active && failure.name !== "AbortError") setDetailError(failure.message); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [kind, detailId, revision]);
  const detail = selection?.kind === kind && selection.row.id === detailId ? selection.row : null;
  /** Present grants for every mapped context; server authorization remains authoritative. */
  function allowed(permission, row) {
    const ids =
      row?.applicationIds ??
      (row?.sourceApplicationId
        ? [row.sourceApplicationId, row.targetApplicationId]
        : row?.applicationId
          ? [row.applicationId]
          : []);
    const has = (grants) =>
      grants.some(
        (p) => p.resource === "applications" && p.permission === permission,
      );
    if (
      session.user.role === "Platform Administrator" &&
      has(session.permissions)
    )
      return true;
    return (
      ids.length > 0 &&
      ids.every((id) =>
        session.scopes.some(
          (s) =>
            (!s.applicationId || s.applicationId === id) &&
            apps.some((a) => a.id === id && a.segmentId === s.segmentId) &&
            has(s.permissions),
        ),
      )
    );
  }
  /** Save or delete through the backend, then requery instead of manufacturing local records. */
  async function mutate(body, deleting = false) {
    setBusy(true);
    setError("");
    setFields({});
    try {
      if (deleting)
        await client.deleteAsset(
          kind,
          detail.id,
          detail.version,
          session.csrfToken,
        );
      else {
        const { id, version, ...input } = body;
        if (id) await client.patchAsset(kind, id, { ...input, version });
        else await client.createAsset(kind, input);
      }
      if (deleting) filter("detail", "");
      setEditor(null);
      setConfirm(false);
      setNotice(deleting ? "Asset deleted." : "Asset saved.");
      setRevision((r) => r + 1);
    } catch (failure) {
      setError(
        failure.status === 409
          ? `Conflict: reload the current record before retrying. ${failure.message ?? "Remove mappings before deletion."}`
          : failure.message,
      );
      setFields(failure.fields ?? {});
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main" className="page stack applications-page">
      <header>
        <p className="muted">APPLICATION MASTER</p>
        <h1>{kinds[kind]}</h1>
        <p>
          Connected inventory. Endpoints are simulation references, never live
          destinations.
        </p>
      </header>
      <nav className="application-tabs" aria-label="Asset workspaces">
        <Link to="/applications">Applications</Link>
        {Object.entries(kinds).map(([value, label]) => (
          <Link
            key={value}
            to={`?kind=${value}${params.get("applicationId") ? `&applicationId=${params.get("applicationId")}` : ""}`}
            aria-current={value === kind ? "page" : undefined}
            onClick={() => {
              setEditor(null);
              setConfirm(false);
            }}
          >
            {label}
          </Link>
        ))}
      </nav>
      <form
        className="application-filters"
        onSubmit={(e) => {
          e.preventDefault();
          filter("q", new FormData(e.currentTarget).get("q"));
        }}
      >
        <FormField
          id="asset-search"
          label="Search assets"
          name="q"
          defaultValue={params.get("q") ?? ""}
          key={params.get("q")}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        <label className="field" htmlFor="asset-scope">
          Application
          <select
            id="asset-scope"
            value={params.get("applicationId") ?? ""}
            onChange={(e) => filter("applicationId", e.target.value)}
          >
            <option value="">All authorized applications</option>
            {apps.map((app) => (
              <option key={app.id} value={app.id}>
                {app.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor="asset-segment">
          Segment
          <select
            id="asset-segment"
            value={params.get("segmentId") ?? ""}
            onChange={(e) => filter("segmentId", e.target.value)}
          >
            <option value="">All authorized segments</option>
            {segments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {(kind === "apis"
          ? ["status", "type", "protocol"]
          : kind === "technologies"
            ? ["category"]
            : kind === "dependencies"
              ? ["criticality", "type"]
              : []
        )
          .filter((v) => v !== "protocol")
          .map((field) => (
            <label
              className="field"
              key={field}
              htmlFor={`asset-filter-${field}`}
            >
              {field}
              <select
                id={`asset-filter-${field}`}
                value={params.get(field) ?? ""}
                onChange={(e) => filter(field, e.target.value)}
              >
                <option value="">All</option>
                {definitions[kind][field].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
      </form>
      {(session.user.role === "Platform Administrator" ||
        apps.some((a) => allowed("Create", { applicationId: a.id }))) && (
        <Button
          onClick={() => {
            setEditor(blank(kind, params.get("applicationId") ?? ""));
            setFields({});
          }}
        >
          Create asset
        </Button>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <div role="alert" className="error">
          {error}
          <Button
            variant="secondary"
            onClick={() => {
              setEditor(null);
              setConfirm(false);
              setRevision((r) => r + 1);
            }}
          >
            Reload assets
          </Button>
        </div>
      )}
      {detailLoading && <p role="status">Loading asset detail…</p>}
      {detailError && <div role="alert" className="error">{detailError}
        <Button variant="secondary" onClick={() => setRevision((r) => r + 1)}>Reload detail</Button>
        <Button variant="secondary" onClick={() => filter("detail", "")}>Close detail</Button>
      </div>}
      {editor && (
        <AssetForm
          key={`${kind}-${editor.id ?? "new"}`}
          kind={kind}
          initial={editor}
          busy={busy}
          errors={fields}
          onSave={mutate}
          onCancel={() => setEditor(null)}
        />
      )}
      {detail && !editor && (
        <section className="card stack" aria-label="Asset detail">
          <h2>{detail.name ?? "Dependency detail"}</h2>
          <dl>
            {Object.keys(definitions[kind]).map((field) => (
              <div key={field} className="detail-pair">
                <dt>{field}</dt>
                <dd>
                  {Array.isArray(detail[field])
                    ? detail[field].join(", ") || "None"
                    : String(detail[field] ?? "None")}
                </dd>
              </div>
            ))}
          </dl>
          <p>Version {detail.version}</p>
          {allowed("Edit", detail) && (
            <Button
              variant="secondary"
              onClick={() =>
                setEditor({
                  ...Object.fromEntries(
                    Object.keys(definitions[kind]).map((k) => [k, detail[k]]),
                  ),
                  id: detail.id,
                  version: detail.version,
                })
              }
            >
              Edit asset
            </Button>
          )}
          {allowed("Delete", detail) && (
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              Delete asset
            </Button>
          )}
          {confirm && (
            <section aria-label="Confirm deletion" className="stack">
              <p>Delete this asset? Related records must be unlinked first.</p>
              <Button busy={busy} onClick={() => mutate(null, true)}>
                Confirm delete
              </Button>
              <Button variant="secondary" onClick={() => setConfirm(false)}>
                Keep asset
              </Button>
            </section>
          )}
          <Button variant="secondary" onClick={() => filter("detail", "")}>
            Close detail
          </Button>
        </section>
      )}
      {loading ? (
        <p role="status">Loading assets…</p>
      ) : (
        data && (
          <section className="stack">
            <div className="application-table-wrap">
              <table>
                <caption>{data.total} authorized matching assets</caption>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      aria-sort={
                        params.get("direction") === "desc"
                          ? "descending"
                          : "ascending"
                      }
                    >
                      <Button
                        variant="secondary"
                        onClick={() =>
                          filter(
                            "direction",
                            params.get("direction") === "desc" ? "asc" : "desc",
                          )
                        }
                      >
                        Name
                      </Button>
                    </th>
                    <th scope="col">Type / category / role</th>
                    <th scope="col">Last updated</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link
                          to={`?${new URLSearchParams({ ...Object.fromEntries(params), detail: row.id })}`}
                        >
                          {row.name ??
                            `${row.sourceApplicationId} → ${row.targetApplicationId}`}
                        </Link>
                      </td>
                      <td>{row.type ?? row.category ?? row.role}</td>
                      <td>
                        <time dateTime={row.updatedAt}>
                          {new Date(row.updatedAt).toLocaleDateString()}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.items.length && (
              <p>No assets match this authorized scope and filters.</p>
            )}
            <div className="application-actions">
              <Button
                variant="secondary"
                disabled={data.page === 1}
                onClick={() => filter("page", String(data.page - 1))}
              >
                Previous page
              </Button>
              <span>Page {data.page}</span>
              <Button
                variant="secondary"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => filter("page", String(data.page + 1))}
              >
                Next page
              </Button>
            </div>
          </section>
        )
      )}
    </main>
  );
}
AssetWorkspace.propTypes = { session: PropTypes.object.isRequired };
/** Reuse the existing identity restoration and protected shell. */
export default function AssetsPage() {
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
      <AssetWorkspace session={session} />
    </Shell>
  );
}
