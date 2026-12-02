import { z } from "zod";
import {
  assessmentStatusSchema,
  assessmentTypeSchema,
  assignmentTrackSchema,
  determinationResultSchema,
  serviceNumberSchema,
  uuidSchema,
} from "./common";

export const agencyFilterSchema = z.enum([
  "all",
  "needs_booking",
  "booked_or_testing",
  "awaiting_result",
  "fit",
  "not_cleared",
]);

export const agencyRosterQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  filter: agencyFilterSchema.default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const createOfficerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  serviceNumber: serviceNumberSchema,
  rank: z.string().trim().min(2).max(60),
  assignmentTrack: assignmentTrackSchema.default("field"),
  firearmAuthorized: z.boolean().default(true),
});

export const updateOfficerSchema = createOfficerSchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  "At least one field is required"
);

export const csvImportSchema = z.object({
  csvText: z.string().min(1).max(500_000),
});

export const createAssessmentSchema = z.object({
  officerId: uuidSchema,
  centerId: uuidSchema,
  scheduledFor: z.string().datetime({ offset: true }),
  assessmentType: assessmentTypeSchema.default("initial"),
});

export const agencySlotsQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
});

export const agencyOfficerRowSchema = z.object({
  id: uuidSchema,
  fullName: z.string(),
  serviceNumber: z.string(),
  rank: z.string(),
  assignmentTrack: assignmentTrackSchema,
  firearmAuthorized: z.boolean(),
  createdAt: z.string(),
  displayCategory: z.enum([
    "needs_booking",
    "booked_or_testing",
    "awaiting_result",
    "fit",
    "not_cleared",
  ]),
  statusLabel: z.string(),
  detailLabel: z.string(),
  latestAssessmentId: uuidSchema.nullable(),
  latestAssessmentStatus: assessmentStatusSchema.nullable(),
  latestDetermination: determinationResultSchema.nullable(),
  certificateNumber: z.string().nullable(),
  certificateUrl: z.string().nullable(),
  validUntil: z.string().nullable(),
  expiresInDays: z.number().int().nullable(),
});

export type AgencyOfficerRow = z.infer<typeof agencyOfficerRowSchema>;
