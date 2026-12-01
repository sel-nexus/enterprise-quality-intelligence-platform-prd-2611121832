/** Validate personal settings and canonical, inert internal workspace URLs. */
import { z } from "zod";
import * as applications from "../applications/schema";
import * as assets from "../assets/schema";
import * as repository from "../repository/schema";
import * as sprint from "../sprint/schema";
import * as execution from "../execution/schema";
import * as scheduling from "../scheduling/schema";
import * as environments from "../environments/schema";
import * as testdata from "../testdata/schema";
import * as releases from "../releases/schema";
import * as governance from "../governance/schema";
import * as integrations from "../integrations/schema";
import * as production from "../production/schema";
import * as intelligence from "../intelligence/schema";
import * as agents from "../agents/schema";
import * as graph from "../graph/schema";
import * as demand from "../demand/schema";
import * as capacity from "../capacity/schema";
import * as reporting from "../reporting/schema";
import * as admin from "../admin/schema";

export const destinations = {
  "/overview": "intelligence",
  "/applications": "applications",
  "/application-assets": "applications",
  "/repository": "repository",
  "/sprint": "repository",
  "/executions": "execution",
  "/scheduling": "scheduling",
  "/environments": "environments",
  "/testdata": "testdata",
  "/releases": "releases",
  "/governance": "governance",
  "/integrations": "integrations",
  "/production": "production",
  "/intelligence": "intelligence",
  "/agents": "agents",
  "/graph": "graph",
  "/demand": "demand",
  "/capacity": "capacity",
  "/admin": "admin",
  "/eqe-log": "admin",
  "/reports": "reporting",
  "/profile": "",
  "/bookmarks": "",
} as const;
export const uuid = z.string().uuid();
const text = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^<>\x00-\x1f]+$/);
export const version = z.number().int().positive();
/** Validate each saved URL with the same query contract as its actual feature API. */
export function safePath(value: string): boolean {
  if (!value.startsWith("/") || /[\\#\x00-\x20]/.test(value) || value.length > 1500) return false;
  const [pathname, query, extra] = value.split("?");
  if (extra !== undefined || !Object.prototype.hasOwnProperty.call(destinations, pathname)) return false;
  const params = new URLSearchParams(query ?? "");
  const input: Record<string, string> = {};
  for (const [key, val] of params) {
    if (Object.prototype.hasOwnProperty.call(input, key) || /[<>\x00-\x1f]/.test(val) || ((key === "q" || key === "query" || key === "resultQ") && !/^[\p{L}\p{N} ._-]*$/u.test(val))) return false;
    input[key] = val;
  }
  const ui: Record<string, z.ZodTypeAny> = {};
  let contract: z.ZodTypeAny;
  const enumField = (values: [string, ...string[]]) => z.enum(values).optional();
  switch (pathname) {
    case "/applications": contract = applications.listSchema; ui.tab = enumField(["Applications", "Application Map", "Inventory Insights", "Lifecycle", "Quality Attributes"]); ui.detail = uuid.optional(); break;
    case "/application-assets": contract = assets.listSchema; ui.kind = enumField(["apis", "technologies", "dependencies", "contacts"]); ui.detail = uuid.optional(); break;
    case "/repository": contract = repository.listSchema; ui.tab = enumField(["tests", "suites"]); ui.id = uuid.optional(); break;
    case "/sprint": contract = sprint.listSchemas[input.tab === "defects" ? "defects" : input.tab === "requirements" ? "requirements" : "stories"]; ui.tab = enumField(["stories", "requirements", "defects"]); ui.metrics = enumField(["Tests In Sprint", "Automation", "Jira Trends"]); ui.id = uuid.optional(); break;
    case "/executions": contract = execution.filters; ui.id = uuid.optional();
      for (const key of ["resultQ", "resultStatus", "resultAnalysis", "resultAutomation", "resultFlaky", "resultSort", "resultColumns", "viewLog", "viewHealth"]) ui[key] = z.string().max(200).optional();
      ui.resultDensity = enumField(["comfortable", "compact"]); break;
    case "/scheduling": {
      const inventory = Object.fromEntries(Object.entries(input).filter(([k]) => !["framework", "startDate", "endDate"].includes(k)));
      const summary = Object.fromEntries(Object.entries(input).filter(([k]) => ["applicationId", "segmentId", "framework", "startDate", "endDate"].includes(k)));
      return scheduling.filters.safeParse(inventory).success && scheduling.summaryFilters.safeParse(summary).success;
    }
    case "/environments": contract = environments.filters; ui.id = uuid.optional(); ui.columns = z.string().max(200).optional(); ui.density = enumField(["comfortable", "compact"]);
      for (const [key,val] of Object.entries(input)) if (key.startsWith("reservation")) { const k = key.slice(11,12).toLowerCase()+key.slice(12); if (!environments.reservationFilters.safeParse({[k]:val}).success) return false; ui[key] = z.string().optional(); } break;
    case "/testdata": contract = testdata.filters; ui.tab = enumField(["datasets", "requests"]); ui.id = uuid.optional(); break;
    case "/releases": contract = input.tab === "gate-inventory" ? releases.gateFilters : releases.filters; ui.id = uuid.optional(); ui.tab = enumField(["readiness", "gate-inventory", "gates", "history", "drilldowns"]); ui.history = z.union([uuid, z.string().regex(/^\d{1,4}$/)]).optional(); ui.expanded = z.string().max(300).optional(); break;
    case "/governance": contract = governance.filters; ui.kind = enumField(["procedures", "approvals", "waivers", "risk-acceptances", "policy-exceptions"]); ui.id = uuid.optional(); ui.history = uuid.optional(); break;
    case "/integrations": contract = integrations.filters; ui.id = uuid.optional(); ui.tab = enumField(["integrations", "notifications"]);
      for (const key of ["historyPage", "historySort", "historyDirection"]) if (input[key]) { if (!integrations.historyFilters.safeParse({[key.slice(7,8).toLowerCase()+key.slice(8)]: input[key]}).success) return false; ui[key] = z.string().optional(); }
      for (const [key,val] of Object.entries(input)) if (key.startsWith("notification")) { if (!integrations.notificationFilters.safeParse({[key.slice(12)]:val}).success) return false; ui[key] = z.string().optional(); } break;
    case "/production": contract = production.filters; ui.tab = enumField(["deployments", "events", "lessons"]); ui.detail = uuid.optional(); break;
    case "/overview": case "/intelligence": contract = intelligence.filters; ui.view = enumField(["executive", "segment", "application", "quality", "adoption", "automation"]); ui.metric = z.string().max(100).optional(); ui.definition = uuid.optional(); break;
    case "/agents": contract = agents.filters; ui.tab = enumField(["agents", "runs", "recommendations", "prompts"]); ui.detail = uuid.optional(); break;
    case "/graph": contract = graph.querySchema; break;
    case "/demand": contract = demand.filters; ui.id = uuid.optional(); break;
    case "/capacity": contract = capacity.filters; ui.scenarioId = uuid.optional(); break;
    case "/admin": case "/eqe-log": contract = admin.filters; ui.tab = enumField(["users", "roles", "configuration", "health", "audit", "access-review"]); ui.kind = z.string().max(80).optional(); ui.id = uuid.optional(); break;
    case "/reports": contract = reporting.filters; ui.category = reporting.category.optional(); ui.format = reporting.format.optional(); break;
    case "/profile": case "/bookmarks": contract = z.object({}).strict(); break;
    default: return false;
  }
  const uiInput = Object.fromEntries(Object.entries(input).filter(([k]) => k in ui));
  const apiInput = Object.fromEntries(Object.entries(input).filter(([k]) => !(k in ui)));
  return z.object(ui).strict().safeParse(uiInput).success && contract.safeParse(apiInput).success;
}
/** Bound owned bookmark pages; unknown and duplicate HTTP fields are rejected. */
export const bookmarkQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
export const path = z.string().refine((v) => {
  try {
    return safePath(v);
  } catch {
    return false;
  }
}, "Choose an internal workspace and valid filters.");
export const profilePatch = z
  .object({
    version,
    name: text.optional(),
    contactPhone: z
      .string()
      .max(30)
      .regex(/^[+0-9() .-]*$/)
      .optional(),
    contactEmail: z
      .union([z.string().email().max(254), z.literal("")])
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change.");
export const bookmarkCreate = z.object({ name: text, path }).strict();
export const savedView = bookmarkCreate;
export const preferencePatch = z
  .object({
    version,
    defaultLandingPage: path.optional(),
    dashboard: z
      .object({
        view: z.enum([
          "executive",
          "segment",
          "application",
          "quality",
          "adoption",
          "automation",
        ]),
        density: z.enum(["comfortable", "compact"]),
        showInsights: z.boolean(),
      })
      .strict()
      .optional(),
    ai: z
      .object({
        enabled: z.boolean(),
        verbosity: z.enum(["concise", "detailed"]),
      })
      .strict()
      .optional(),
    notifications: z.object({ showBell: z.boolean() }).strict().optional(),
    favoriteApplicationIds: z
      .array(uuid)
      .max(30)
      .refine((v) => new Set(v).size === v.length)
      .optional(),
    favoriteSegmentIds: z
      .array(uuid)
      .max(30)
      .refine((v) => new Set(v).size === v.length)
      .optional(),
    savedFilters: z.array(savedView).max(30).refine(v => new Set(v.map(x => x.path)).size === v.length, "Duplicate saved view").optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change.");
export const defaults = {
  defaultLandingPage: "/overview",
  dashboard: { view: "quality", density: "comfortable", showInsights: true },
  ai: { enabled: true, verbosity: "concise" },
  notifications: { showBell: true },
  favoriteApplicationIds: [] as string[],
  favoriteSegmentIds: [] as string[],
  savedFilters: [] as { name: string; path: string }[],
};
