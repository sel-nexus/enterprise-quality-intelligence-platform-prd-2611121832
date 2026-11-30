/** Validate full sprint traceability and reject unknown fields. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(200);
const common = {
  code: text,
  name: text,
  description: z.string().trim().max(4000),
  applicationId: uuid,
  ownerId: uuid,
  portfolio: text,
  project: text,
  squad: text,
  sprint: text,
  pi: z.number().int().min(1).max(999999),
  synthetic: z.boolean().default(false),
  status: z.enum(["New", "InProgress", "Completed", "Closed"]),
};
export const requirementSchema = z
  .object({ ...common, acceptanceCriteria: z.string().trim().min(1).max(4000) })
  .strict();
export const storySchema = requirementSchema
  .extend({
    requirementId: uuid.nullable(),
    jiraKey: text.nullable(),
    storyPoints: z.number().int().min(0).max(100),
    automationBacklog: z.boolean(),
  })
  .strict();
export const defectSchema = z
  .object({
    ...common,
    status: z.enum(["Open", "InProgress", "Closed"]),
    storyId: uuid.nullable(),
    requirementId: uuid.nullable(),
    testId: uuid.nullable(),
    acherId: text.nullable(),
    severity: z.enum(["Critical", "High", "Medium", "Low"]),
    resolution: z.string().trim().max(4000),
  })
  .strict();
export const schemas = {
  requirements: requirementSchema,
  stories: storySchema,
  defects: defectSchema,
};
export type Kind = keyof typeof schemas;
const integer = z.string().regex(/^\d+$/).transform(Number);
export const listSchema = z
  .object({
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    portfolio: text.optional(),
    project: text.optional(),
    squad: text.optional(),
    sprint: text.optional(),
    pi: integer.pipe(z.number().int().positive()).optional(),
    status: common.status.optional(),
    ownerId: uuid.optional(),
    q: z.string().trim().max(200).optional(),
    page: integer.pipe(z.number().int().positive()).default("1"),
    pageSize: integer.pipe(z.number().int().min(1).max(100)).default("20"),
    view: z.enum(["Stories", "Jira"]).default("Stories"),
  })
  .strict();

/** Validate query statuses against the selected record kind. */
export const listSchemas = {
  requirements: listSchema,
  stories: listSchema,
  defects: listSchema.extend({ status: defectSchema.shape.status.optional() }),
};

const count = z.number().int().nonnegative();
const percentage = z.number().min(0).max(100).nullable();
const disposition = z.object({ count, percentage }).strict();
const defectTotals = z
  .object({ total: count, open: count, closed: count, missingAcher: count })
  .strict();
/** Describe the complete measured quality response, including unavailable denominators. */
export const qualityDtoSchema = z
  .object({
    totalStories: count,
    uniqueLinkedTests: count,
    categories: z
      .object({
        automatedOnly: count,
        noTests: count,
        manual: count,
        other: count,
      })
      .strict(),
    dispositions: z
      .object({
        Automated: disposition,
        Manual: disposition,
        NotRequired: disposition,
        NotFeasible: disposition,
      })
      .strict(),
    inSprintAutomationRate: percentage,
    jiraDelta: z.number().int().nullable(),
    trends: z
      .array(
        z
          .object({
            pi: z.number().int().positive(),
            stories: count,
            jiraTickets: count,
            testCases: count,
            completedStories: count,
            inSprintAutomation: percentage,
            automationInSprint: count,
            automationBacklog: count,
            availability: z.enum([
              "Measured current persisted cohort",
              "Unavailable",
            ]),
            synthetic: z.boolean(),
          })
          .strict(),
      )
      .max(6),
    defects: z
      .object({
        items: z.array(defectTotals.extend({ squad: z.string() })),
        total: count,
        page: z.number().int().positive(),
        pageSize: z.number().int().min(1).max(100),
        totals: defectTotals,
      })
      .strict(),
    context: z.string(),
    synthetic: z.boolean(),
    measuredAt: z.string().datetime(),
  })
  .strict();
export type QualityDto = z.infer<typeof qualityDtoSchema>;
