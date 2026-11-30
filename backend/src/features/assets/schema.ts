/** Validate strict kind-specific asset contracts at the transport boundary. */
import { z } from "zod";
export const kindSchema = z.enum([
  "apis",
  "technologies",
  "dependencies",
  "contacts",
]);
export type Kind = z.infer<typeof kindSchema>;
export const uuid = z.string().uuid();
const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (v) => !/[<>]|\.\.\//.test(v),
    "Use plain text without markup or paths",
  );
const mappings = z
  .array(uuid)
  .max(50)
  .refine((v) => new Set(v).size === v.length, "Duplicate mappings");
export const shapes = {
  apis: z
    .object({
      kind: z.literal("apis"),
      name: z
        .string()
        .trim()
        .min(2)
        .max(200)
        .refine((v) => !/[<>]|\.\.\//.test(v), "Use plain text"),
      code: text,
      applicationId: uuid,
      type: z.enum(["API", "Service"]),
      protocol: z.enum(["REST", "SOAP", "GraphQL", "gRPC", "Messaging"]),
      endpoint: z
        .string()
        .url()
        .max(1000)
        .refine(
          (v) => /^https?:\/\//.test(v),
          "Use an HTTP simulation reference",
        ),
      ownerId: uuid,
      status: z.enum(["Active", "Inactive", "Retired"]),
    })
    .strict(),
  technologies: z
    .object({
      kind: z.literal("technologies"),
      name: z
        .string()
        .trim()
        .min(2)
        .max(200)
        .refine((v) => !/[<>]|\.\.\//.test(v), "Use plain text"),
      releaseVersion: text,
      category: z.enum([
        "Language",
        "Framework",
        "Database",
        "Platform",
        "Tool",
      ]),
      framework: text,
      applicationIds: mappings,
    })
    .strict(),
  contacts: z
    .object({
      kind: z.literal("contacts"),
      name: z
        .string()
        .trim()
        .min(2)
        .max(200)
        .refine((v) => !/[<>]|\.\.\//.test(v), "Use plain text"),
      role: text,
      email: z
        .string()
        .trim()
        .email()
        .max(200)
        .transform((v) => v.toLowerCase()),
      phone: z
        .string()
        .trim()
        .regex(/^[+\d() .-]{5,40}$/),
      userId: uuid.nullable(),
      applicationIds: mappings,
    })
    .strict(),
  dependencies: z
    .object({
      kind: z.literal("dependencies"),
      sourceApplicationId: uuid,
      targetApplicationId: uuid,
      type: z.enum(["Runtime", "Data", "Build", "Infrastructure"]),
      criticality: z.enum(["High", "Medium", "Low"]),
      description: z
        .string()
        .trim()
        .max(4000)
        .refine((v) => !/[<>]/.test(v), "Use plain text"),
    })
    .strict(),
};
export const assetSchema = z.discriminatedUnion("kind", [
  shapes.apis,
  shapes.technologies,
  shapes.dependencies,
  shapes.contacts,
]);
export type AssetInput = z.infer<typeof assetSchema>;
export const versionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
const integer = z.string().regex(/^\d+$/).transform(Number);
export const listSchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    status: z.enum(["Active", "Inactive", "Retired"]).optional(),
    category: shapes.technologies.shape.category.optional(),
    type: text.optional(),
    criticality: shapes.dependencies.shape.criticality.optional(),
    ownerId: uuid.optional(),
    page: integer.pipe(z.number().min(1).max(1000000)).default("1"),
    pageSize: integer.pipe(z.number().min(1).max(100)).default("20"),
    sort: z.enum(["name", "updatedAt"]).default("name"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
/** Parse a partial edit while retaining the route discriminator and required version.
 * Raises: ZodError when the route kind or changed fields do not match.
 */
export function parsePatch(kind: Kind, input: unknown) {
  const result = shapes[kind]
    .partial()
    .extend({ kind: z.literal(kind), version: z.number().int().positive() })
    .strict()
    .parse(input);
  if (!Object.keys(result).some((k) => !["kind", "version"].includes(k)))
    throw new z.ZodError([
      { code: "custom", path: [], message: "Submit a changed field" },
    ]);
  return result;
}
