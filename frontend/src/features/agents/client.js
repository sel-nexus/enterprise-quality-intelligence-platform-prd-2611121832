/** Use credentialed version-relative APIs for persisted agents and human reviews. */
import { http } from "../../api/http";
/** Read a scoped inventory and preserve cancellation. */
export function list(kind, query = {}, signal) {
  const paths = {
    agents: "agents",
    prompts: "prompts",
    runs: "agent-runs",
    recommendations: "recommendations",
  };
  return http(`/${paths[kind]}?${new URLSearchParams(query)}`, {
    authenticated: true,
    signal,
  });
}
/** Read persisted configuration or inference evidence. */
export function detail(kind, id, signal) {
  return http(`/${kind === "runs" ? "agent-runs" : "agents"}/${id}`, {
    authenticated: true,
    signal,
  });
}
/** Submit a version-fenced configuration, prompt, initiative or distinct review. */
export function save(kind, body, id) {
  const path =
    kind === "review"
      ? `/recommendations/${id}/review`
      : kind === "runs"
        ? "/agent-runs"
        : `/${kind}${id ? `/${id}` : ""}`;
  return http(path, {
    method: kind === "agents" && id ? "PATCH" : "POST",
    body,
    authenticated: true,
  });
}

/** Match explicit grants to the exact resource scope; a role name alone grants nothing. */
export function allowed(session, permission, row, resource = "agents") {
  const matches = (grants = []) =>
    grants.some(
      (grant) => grant.resource === resource && grant.permission === permission,
    );
  if (
    session.user?.role === "Platform Administrator" &&
    matches(session.permissions)
  )
    return true;
  return (session.scopes ?? []).some(
    (scope) =>
      (!row ||
        (scope.segmentId === (row.application?.segmentId ?? row.segmentId) &&
          (scope.applicationId === null ||
            scope.applicationId === row.applicationId))) &&
      (scope.role !== "Vendor Partner" ||
        (!!row?.applicationId && scope.applicationId === row.applicationId)) &&
      matches(scope.permissions),
  );
}
