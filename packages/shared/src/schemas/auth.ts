import { z } from "zod";
import {
  accountStatusSchema,
  clinicianTypeSchema,
  userRoleSchema,
  uuidSchema,
} from "./common";

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export const mfaVerifyRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit authenticator code")),
});

export const mfaRecoveryRequestSchema = z.object({
  recoveryCode: z
    .string()
    .trim()
    .min(6)
    .max(32)
    .transform((v) => v.replace(/\s+/g, "").toUpperCase()),
});

export const mfaSetupConfirmSchema = z.object({
  secret: z.string().trim().min(16).max(128),
  code: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit authenticator code")),
});

export const passwordPolicySchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password is too long")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/\d/, "Password must contain at least one number");

export const inviteAcceptRequestSchema = z.object({
  token: z.string().trim().min(16).max(128),
  password: passwordPolicySchema,
});

export const resetRequestSchema = z.object({
  email: z.string().trim().email().max(254),
});

export const resetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(128),
  password: passwordPolicySchema,
});

export const authUserSchema = z.object({
  id: uuidSchema,
  email: z.string().email(),
  name: z.string(),
  role: userRoleSchema,
  clinicianType: clinicianTypeSchema.nullable(),
  licenseNumber: z.string().nullable(),
  licensingBody: z.string().nullable(),
  place: z.string().nullable(),
  agencyId: uuidSchema.nullable(),
  centerId: uuidSchema.nullable(),
  mfaEnabled: z.boolean(),
  mfaVerified: z.boolean(),
  accountStatus: accountStatusSchema,
});

export type AuthUser = z.infer<typeof authUserSchema>;

export const loginResponseSchema = z.object({
  mfaRequired: z.boolean(),
  mfaSetupRequired: z.boolean().optional(),
  user: authUserSchema,
});
