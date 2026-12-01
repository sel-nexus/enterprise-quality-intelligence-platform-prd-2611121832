/** Index implemented workspace destinations; pending reports deliberately have no link. */
export const navigation = [
  ["/overview", "Overview"],
  ["/applications", "Application Master"],
  ["/application-assets", "Connected application assets"],
  ["/repository", "Test repository"],
  ["/sprint", "In-sprint quality"],
  ["/executions", "HTH executions"],
  ["/scheduling", "Scheduling and automation"],
  ["/environments", "Environments"],
  ["/testdata", "Test data operations"],
  ["/releases", "Release readiness"],
  ["/governance", "Governance & Compliance"],
  ["/integrations", "Integrations and notifications"],
  ["/production", "Production quality"],
  ["/reports", "Controlled reports"],
  ["/intelligence", "Quality intelligence"],
  ["/agents", "AI Agent Workforce"],
  ["/graph", "Enterprise Knowledge Graph"],
  ["/demand", "Demand Management"],
  ["/capacity", "Capacity and forecasts"],
  ["/admin", "Administration"],
  ["/eqe-log?tab=audit", "EQE Log"],
  ["/bookmarks", "Bookmarks"],
  ["/profile", "My Profile"],
];

/** Filter destinations with the current server role grants, never role-name guesses. */
export function visibleNavigation(session) {
  const resources = {
    reports: "reporting",
    sprint: "repository",
    "application-assets": "applications",
    executions: "execution",
    "eqe-log": "admin",
    overview: "",
    profile: "",
    bookmarks: "",
  };
  return navigation.filter(([path]) => {
    const key = path.split("?")[0].slice(1);
    const resource = resources[key] ?? key;
    if (!resource) return true;
    const view = (p) => p.resource === resource && p.permission === "View";
    return (
      session?.permissions?.some(view) ||
      session?.scopes?.some((s) => s.permissions?.some(view))
    );
  });
}
/** Expose only common filters actually consumed by each workspace, with native date keys. */
export function commonFilters(path) {
  const segment = !["/graph", "/profile", "/bookmarks"].includes(path);
  const search = ![
    "/overview",
    "/intelligence",
    "/capacity",
    "/reports",
    "/graph",
    "/profile",
    "/bookmarks",
  ].includes(path);
  const dates = [
    "/repository",
    "/executions",
    "/scheduling",
    "/production",
    "/overview",
    "/intelligence",
  ].includes(path)
    ? ["startDate", "endDate"]
    : ["/demand", "/capacity"].includes(path)
      ? ["from", "to"]
      : [];
  return { segment, search, dates };
}
