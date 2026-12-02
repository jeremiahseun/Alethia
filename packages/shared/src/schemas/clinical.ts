import { z } from "zod";
import {
  determinationResultSchema,
  priorityTierSchema,
  uuidSchema,
} from "./common";

export const clinicalQueueQuerySchema = z.object({
  tab: z.enum(["todo", "signed"]).default("todo"),
  priority: z.enum(["ALL", "URGENT", "ELEVATED", "ROUTINE"]).default("ALL"),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const referralPathwaySchema = z.enum([
  "Clinical interview",
  "Substance use assessment",
  "Trauma-focused therapy",
  "Second clinical opinion",
]);

export const clinicalDraftRequestSchema = z.object({
  result: determinationResultSchema.optional(),
  referralPathway: referralPathwaySchema.nullable().optional(),
  notes: z.string().trim().max(5000),
  functionalLimitations: z.string().trim().max(2000).nullable().optional(),
});

export const clinicalSignRequestSchema = z.object({
  assessmentId: uuidSchema.optional(),
  result: determinationResultSchema,
  referralPathway: referralPathwaySchema.nullable().optional(),
  notes: z.string().trim().min(5, "Clinical notes are required").max(5000),
  functionalLimitations: z.string().trim().max(2000).nullable().optional(),
  overrideJustification: z.string().trim().max(2000).nullable().optional(),
  attested: z.literal(true),
});

export type ClinicalQueueTier = z.infer<typeof priorityTierSchema>;
