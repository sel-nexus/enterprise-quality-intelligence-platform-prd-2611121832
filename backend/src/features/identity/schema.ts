/** Validate identity transport input strictly; reject persona and privilege injection. */
import { z } from "zod";
export const loginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    password: z.string().min(1).max(128),
  })
  .strict();
export const accessRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    requestedRole: z.string().trim().min(2).max(100),
    segmentId: z.string().uuid(),
    reason: z.string().trim().min(10).max(1000),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;
export type AccessRequestInput = z.infer<typeof accessRequestSchema>;
