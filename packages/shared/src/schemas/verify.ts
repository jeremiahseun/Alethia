import { z } from "zod";

export const certIdParamSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^ALT-\d{4}-[A-Z0-9]{4,16}$/, "Invalid certificate number format");

export const verifyStatusSchema = z.enum([
  "valid",
  "expired",
  "revoked",
  "not_found",
]);

export const verifyResponseSchema = z.object({
  status: verifyStatusSchema,
  certificateNumber: z.string(),
  officerName: z.string().optional(),
  rank: z.string().optional(),
  serviceNumber: z.string().optional(),
  agencyName: z.string().optional(),
  issuedOnWAT: z.string().optional(),
  validUntilWAT: z.string().optional(),
  revokedOnWAT: z.string().optional(),
  clinicianLabel: z.string().optional(),
});

export type VerifyResponse = z.infer<typeof verifyResponseSchema>;
