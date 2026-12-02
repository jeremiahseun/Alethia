import { z } from "zod";
import { uuidSchema } from "./common";

export const proctorDashboardQuerySchema = z.object({
  view: z.enum(["today", "missed"]).default("today"),
  search: z.string().trim().max(120).optional(),
});

export const checkInRequestSchema = z.object({
  assessmentId: uuidSchema,
});

export const regeneratePinRequestSchema = z.object({
  assessmentId: uuidSchema,
});

export const registerStationRequestSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9-]+$/, "Use letters, numbers, and hyphens only (e.g. WS-01)"),
});

export const revokeStationRequestSchema = z.object({
  workstationId: uuidSchema,
});

export const resolveAlertRequestSchema = z.object({
  assessmentId: uuidSchema,
  notes: z.string().trim().min(5, "Enter a verification note").max(500),
});
