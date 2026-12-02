import { z } from "zod";
import { languageCodeSchema, timelineEventSchema } from "./common";

export const unlockPinRequestSchema = z.object({
  pin: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit PIN")),
});

export const stationConsentRequestSchema = z.object({
  consentVersion: z.string().trim().min(3).max(40),
  language: languageCodeSchema,
});

export const stationLanguageRequestSchema = z.object({
  language: languageCodeSchema,
});

export const hardwareAlertRequestSchema = z.object({
  code: z.enum(["CAM-02", "MIC-01", "NET-03"]),
  message: z.string().trim().min(3).max(240),
});

export const stationAnswerRequestSchema = z.object({
  questionId: z.number().int().min(1).max(100),
  answer: z.string().trim().min(1).max(4000),
  offsetSec: z.number().int().min(0).max(86_400).optional(),
});

export const stationSubmitRequestSchema = z.object({
  timelineEvents: z.array(timelineEventSchema).max(200).optional(),
  sessionVideoDurationSec: z.number().int().min(0).max(86_400).optional(),
});

export const staffExitRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^\d{4,12}$/, "Enter the centre staff exit code")),
});
