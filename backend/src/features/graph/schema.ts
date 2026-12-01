/** Validate bounded graph exploration and reviewed relationship edits. */
import { z } from "zod";
export const kinds = [
  "Application",
  "API",
  "Service",
  "Requirement",
  "Story",
  "TestCase",
  "Suite",
  "Execution",
  "Defect",
  "Environment",
  "DataSet",
  "Pipeline",
  "Deployment",
  "Incident",
  "People",
  "Team",
  "Vendor",
  "Policy",
  "Release",
] as const;
export const relationships = [
  "Ownership",
  "Dependency",
  "Coverage",
  "Traceability",
  "Causation",
  "Impact",
] as const;
export const querySchema = z
  .object({
    mode: z
      .enum(["impact", "coverage", "root-cause", "search"])
      .default("search"),
    query: z.string().trim().max(200).default(""),
    nodeId: z.string().uuid().optional(),
    applicationId: z.string().uuid().optional(),
    kind: z.enum(kinds).optional(),
    relationship: z.enum(relationships).optional(),
    depth: z.coerce.number().int().min(0).max(6).default(3),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.mode !== "search" && !v.nodeId)
      c.addIssue({
        code: "custom",
        path: ["nodeId"],
        message: "Select a starting node",
      });
  });
export const edgeSchema = z
  .object({
    sourceId: z.string().uuid(),
    targetId: z.string().uuid(),
    kind: z.enum(relationships),
    reason: z.string().trim().min(8).max(500),
    sourceVersion: z.number().int().positive(),
    targetVersion: z.number().int().positive(),
  })
  .strict();
export const deleteSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export type Query = z.infer<typeof querySchema>;

/** Validate graph-owned metadata creation without fabricating a domain source. */
export const nodeCreateSchema = z
  .object({
    applicationId: z.string().uuid(),
    kind: z.enum(["Team", "Vendor", "Pipeline"]),
    key: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(8).max(500),
  })
  .strict();

/** Apply an explicit directed type policy; Impact is a reviewed association between any distinct typed nodes. */
export function relationAllowed(
  relationship: string,
  source: string,
  target: string,
): boolean {
  if (
    !kinds.includes(source as (typeof kinds)[number]) ||
    !kinds.includes(target as (typeof kinds)[number])
  )
    return false;
  const assets = [
    "Application",
    "API",
    "Service",
    "Requirement",
    "Story",
    "TestCase",
    "Suite",
    "Execution",
    "Defect",
    "Environment",
    "DataSet",
    "Pipeline",
    "Deployment",
    "Incident",
    "Policy",
    "Release",
  ];
  switch (relationship) {
    case "Ownership":
      return (
        ["People", "Team", "Vendor"].includes(source) && assets.includes(target)
      );
    case "Coverage":
      return ["Requirement", "Story"].includes(source) && target === "TestCase";
    case "Dependency":
      return assets.includes(source) && assets.includes(target);
    case "Traceability":
      return (
        [
          "Requirement",
          "Story",
          "TestCase",
          "Suite",
          "Execution",
          "Defect",
          "Release",
          "Deployment",
          "Incident",
          "Policy",
        ].includes(source) &&
        [
          "Requirement",
          "Story",
          "TestCase",
          "Suite",
          "Execution",
          "Defect",
          "Release",
          "Deployment",
          "Incident",
          "Policy",
        ].includes(target)
      );
    case "Causation":
      return (
        assets.includes(source) &&
        ["Defect", "Incident", "Execution", "Deployment"].includes(target)
      );
    case "Impact":
      return true;
    default:
      return false;
  }
}
