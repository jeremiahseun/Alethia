import { z } from "zod";
import { clinicianTypeSchema, uuidSchema } from "./common";

export const adminDirectoryQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  type: z
    .enum(["all", "agency", "center", "proctor", "clinician"])
    .default("all"),
});

export const inviteAgencyRequestSchema = z.object({
  kind: z.literal("agency"),
  agencyName: z.string().trim().min(2).max(160),
  serviceType: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(80),
  adminName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
});

export const inviteProctorRequestSchema = z.object({
  kind: z.literal("proctor"),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  centerId: uuidSchema.optional(),
  newCenter: z
    .object({
      name: z.string().trim().min(2).max(160),
      address: z.string().trim().min(4).max(240),
      state: z.string().trim().min(2).max(80),
      staffExitCode: z
        .string()
        .trim()
        .regex(/^\d{6,12}$/, "Exit code must be 6–12 digits"),
    })
    .optional(),
});

export const inviteClinicianRequestSchema = z.object({
  kind: z.literal("clinician"),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  clinicianType: clinicianTypeSchema,
  licenseNumber: z.string().trim().min(4).max(60),
  licensingBody: z.enum(["MDCN", "NACCP"]),
  licenceChecked: z.boolean(),
});

export const adminInviteRequestSchema = z.discriminatedUnion("kind", [
  inviteAgencyRequestSchema,
  inviteProctorRequestSchema,
  inviteClinicianRequestSchema,
]);

export const adminUpdateUserSchema = z.object({
  isActive: z.boolean().optional(),
  verifyLicence: z.boolean().optional(),
  licenseNumber: z.string().trim().min(4).max(60).optional(),
});

export const adminUpdateCenterSchema = z.object({
  isActive: z.boolean().optional(),
  staffExitCode: z
    .string()
    .trim()
    .regex(/^\d{6,12}$/, "Exit code must be 6–12 digits")
    .optional(),
});

export const adminRevokeCertificateSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export const adminAuditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
