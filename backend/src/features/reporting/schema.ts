/** Validate the finite report vocabulary and half-open UTC source windows. */
import { z } from "zod";
export const categories = [
  "executive",
  "segment",
  "application",
  "release",
  "test-repository",
  "execution",
  "automation",
  "defect",
  "governance",
  "post-deployment",
  "adoption",
  "ai-impact",
  "demand-capacity",
] as const;
export const category = z.enum(categories);
export const format = z.enum(["xlsx", "csv", "pdf", "pptx", "powerbi"]);
export const id = z.string().uuid();
export const filters = z
  .object({
    inventoryKind: z.enum(["tests", "suites", "demand", "capacity"]).optional(),
    metricPage: z.coerce.number().int().min(1).max(1000).default(1),
    q: z.string().trim().max(100).optional(),
    status: z.string().max(60).optional(),
    automationStatus: z.string().max(60).optional(),
    segmentId: id.optional(),
    applicationId: id.optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .refine((x) => !x.from || !x.to || x.from < x.to, "Until must follow from");
export const submission = z
  .object({ category, format, filters: filters.default({}) })
  .strict();
export type Category = z.infer<typeof category>;
export type Format = z.infer<typeof format>;
export type Filters = z.infer<typeof filters>;
export type Cohort = {
  segmentId: string;
  applicationId: string | null;
  version: number;
}[];
export const rowFields = {
  executive:
    "id applicationId definitionId configVersion numerator denominator unit source synthetic observedAt",
  segment:
    "id code segmentId lifecycleStage criticality qualityScore version updatedAt",
  application:
    "id code segmentId lifecycleStage criticality qualityScore version updatedAt",
  release:
    "id code applicationId releaseDate recommendation riskRating qualityGateStatus version",
  "test-repository":
    "id code applicationId status automationStatus framework approvalStatus version updatedAt type",
  execution:
    "id code applicationId status duration simulated createdAt version",
  automation:
    "id code applicationId status automationStatus framework approvalStatus version updatedAt",
  defect: "id code applicationId severity status synthetic version",
  governance: "id code segmentId applicationId status configVersion updatedAt",
  "post-deployment":
    "id code applicationId status productionHealth validationStatus monitoringSimulated deployedAt version",
  adoption: "applicationId resource eventCount",
  "ai-impact":
    "id applicationId capability status simulated confidence policyCompliant createdAt agentVersion",
  "demand-capacity":
    "kind id code segmentId applicationId status riskLevel estimatedFte committedFte targetGoLiveDate version skill availableFte periodStart periodEnd source simulated providerCohort providerObservedAt providerVersion",
} as const;
const rowSchemas = Object.fromEntries(
  categories.map((c) => [
    c,
    z
      .object(
        Object.fromEntries(
          rowFields[c].split(" ").map((k) => [k, z.string().optional()]),
        ),
      )
      .strict(),
  ]),
);
export const responseCategory = z.discriminatedUnion(
  "category",
  categories.map((c) =>
    z.object({ category: z.literal(c), items: z.array(rowSchemas[c]) }),
  ) as unknown as [
    z.ZodDiscriminatedUnionOption<"category">,
    z.ZodDiscriminatedUnionOption<"category">,
    ...z.ZodDiscriminatedUnionOption<"category">[],
  ],
);
type SplitFields<T extends string> = T extends `${infer Head} ${infer Tail}`
  ? Head | SplitFields<Tail>
  : T;
export type ReportRows = {
  [C in Category]: {
    category: C;
    items: Partial<Record<SplitFields<(typeof rowFields)[C]>, string>>[];
  };
}[Category];
export type Report = ReportRows & {
  inventoryKind?: Filters["inventoryKind"];
  metricCoverage?: {
    page: number;
    pageSize: number;
    totalApplications: number;
    selectedApplications: number;
    computedApplications: number;
    complete: boolean;
    reason: string;
  };
  metrics?: Record<string, string>[];
  total: number;
  page: number;
  pageSize: number;
  sensitivity: string;
  watermark: string;
  provenance: string;
  generatedAt: string;
  canExport: boolean;
};
