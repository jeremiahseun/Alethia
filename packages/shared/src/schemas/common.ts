import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const languageCodeSchema = z.enum(["en", "pcm", "yo", "ha", "ig"]);

export const userRoleSchema = z.enum(["agency", "proctor", "clinician", "admin"]);

export const clinicianTypeSchema = z.enum(["psychiatrist", "psychologist"]);

export const accountStatusSchema = z.enum([
  "invited",
  "pending_licence",
  "active",
  "suspended",
]);

export const assignmentTrackSchema = z.enum(["field", "desk"]);

export const assessmentTypeSchema = z.enum(["initial", "renewal", "post_incident"]);

export const assessmentStatusSchema = z.enum([
  "scheduled",
  "checked_in",
  "in_progress",
  "submitted",
  "reviewed",
]);

export const determinationResultSchema = z.enum([
  "fit",
  "fit_monitoring",
  "needs_review",
  "unfit",
]);

export const priorityTierSchema = z.enum(["URGENT", "ELEVATED", "ROUTINE"]);

export const serviceNumberSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9/_-]+$/, "Invalid service number format");

export const timelineEventSchema = z.object({
  offsetSec: z.number().int().min(0).max(86_400),
  kind: z.enum(["section", "flagged"]),
  label: z.string().trim().min(1).max(120),
  questionId: z.number().int().min(1).max(100).optional(),
});

export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  requestId: z.string().optional(),
});
