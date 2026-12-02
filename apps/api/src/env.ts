import type { ObservabilityService } from "@alethia/shared";

export type UserRole = "agency" | "proctor" | "clinician" | "admin";
export type ClinicianType = "psychiatrist" | "psychologist";
export type AccountStatus = "invited" | "pending_licence" | "active" | "suspended";

export interface Bindings {
  DB: D1Database;
  STORAGE: R2Bucket;
  HEARTBEATS: KVNamespace;
  RATE_LIMITER: DurableObjectNamespace;

  ENVIRONMENT: string;
  ALLOWED_ORIGINS: string;
  PUBLIC_APP_URL: string;
  OBS_ERROR_DRIVER: string;
  OBS_ANALYTICS_DRIVER: string;
  ALLOW_PSYCHOLOGIST_FINAL_FIT: string;
  STRICT_CLINICIAN_ASSIGNMENT: string;

  MFA_ENCRYPTION_KEY: string;
  IP_HASH_PEPPER: string;
  CERT_SIGNING_PRIVATE_KEY?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface TenantContext {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  clinicianType: ClinicianType | null;
  licenseNumber: string | null;
  licensingBody: string | null;
  place: string | null;
  agencyId: string | null;
  centerId: string | null;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  accountStatus: AccountStatus;
  sessionTokenHash: string;
}

export interface StationContext {
  workstationId: string;
  centerId: string;
  centerName: string;
  label: string;
}

export interface Variables {
  requestId: string;
  tenantContext: TenantContext | null;
  stationContext: StationContext | null;
  obs: ObservabilityService | null;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: Variables;
}
