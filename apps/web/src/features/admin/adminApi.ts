import { apiFetch } from "../../services/http";

export type AdminDirectoryFilter =
  | "all"
  | "agency"
  | "center"
  | "proctor"
  | "clinician";

export interface AdminDirectoryAgency {
  id: string;
  name: string;
  code: string;
  serviceType: string;
  state: string;
  isActive: boolean;
  createdAt: string;
  officerCount: number;
}

export interface AdminDirectoryCenter {
  id: string;
  name: string;
  address: string;
  state: string;
  isActive: boolean;
  workstationCount: number;
  createdAt: string;
}

export interface AdminDirectoryUser {
  id: string;
  email: string;
  name: string;
  role: "agency" | "proctor" | "clinician" | "admin";
  clinicianType: "psychiatrist" | "psychologist" | null;
  agencyId: string | null;
  centerId: string | null;
  licenseNumber: string | null;
  licensingBody: string | null;
  licenceVerifiedAt: string | null;
  accountStatus: "invited" | "pending_licence" | "active" | "suspended";
  mfaEnabled: boolean;
  isActive: boolean;
  createdAt: string;
  agencyName: string | null;
  centerName: string | null;
}

export interface AdminDirectoryResponse {
  agencies: AdminDirectoryAgency[];
  centers: AdminDirectoryCenter[];
  users: AdminDirectoryUser[];
}

export type AdminInvitePayload =
  | {
      kind: "agency";
      agencyName: string;
      serviceType: string;
      state: string;
      adminName: string;
      email: string;
    }
  | {
      kind: "proctor";
      name: string;
      email: string;
      centerId?: string;
      newCenter?: {
        name: string;
        address: string;
        state: string;
        staffExitCode: string;
      };
    }
  | {
      kind: "clinician";
      name: string;
      email: string;
      clinicianType: "psychiatrist" | "psychologist";
      licenseNumber: string;
      licensingBody: "MDCN" | "NACCP";
      licenceChecked: boolean;
    };

export interface AdminInviteResponse {
  invited: boolean;
  userId: string;
  email: string;
  devInviteUrl?: string;
}

export interface AuditLogItem {
  seq: number;
  id: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipHash: string;
  detailsJson: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface AuditLogResponse {
  items: AuditLogItem[];
  total: number;
  page: number;
  limit: number;
}

export interface AuditVerifyResponse {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq: number | null;
  latestHash: string | null;
}

export function fetchAdminDirectory(params?: {
  search?: string;
  type?: AdminDirectoryFilter;
}): Promise<AdminDirectoryResponse> {
  const qs = new URLSearchParams();
  qs.set("type", params?.type ?? "all");
  if (params?.search?.trim()) {
    qs.set("search", params.search.trim());
  }
  return apiFetch<AdminDirectoryResponse>(`/api/admin/directory?${qs.toString()}`);
}

export function createAdminInvite(
  payload: AdminInvitePayload
): Promise<AdminInviteResponse> {
  return apiFetch<AdminInviteResponse>("/api/admin/invites", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateAdminUser(
  userId: string,
  payload: {
    isActive?: boolean;
    verifyLicence?: boolean;
    licenseNumber?: string;
  }
): Promise<{
  ok: boolean;
  user: {
    id: string;
    isActive: boolean;
    accountStatus: string;
    licenceVerifiedAt: string | null;
    licenseNumber: string | null;
  };
}> {
  return apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function updateAdminCenter(
  centerId: string,
  payload: {
    isActive?: boolean;
    staffExitCode?: string;
  }
): Promise<{
  ok: boolean;
  center: {
    id: string;
    name: string;
    isActive: boolean;
    exitCodeRotated: boolean;
  };
}> {
  return apiFetch(`/api/admin/centers/${encodeURIComponent(centerId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function revokeAdminCertificate(
  idOrCertNumber: string,
  reason: string
): Promise<{
  ok: boolean;
  determinationId: string;
  certificateNumber: string;
  revokedAt: string;
  revokedAtWAT: string;
}> {
  return apiFetch(
    `/api/admin/certificates/${encodeURIComponent(idOrCertNumber)}/revoke`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    }
  );
}

export function fetchAdminAuditLog(params: {
  action?: string;
  page?: number;
  limit?: number;
}): Promise<AuditLogResponse> {
  const qs = new URLSearchParams();
  qs.set("page", String(params.page ?? 1));
  qs.set("limit", String(params.limit ?? 25));
  if (params.action?.trim()) {
    qs.set("action", params.action.trim());
  }
  return apiFetch<AuditLogResponse>(`/api/admin/audit?${qs.toString()}`);
}

export function verifyAuditHashChain(): Promise<AuditVerifyResponse> {
  return apiFetch<AuditVerifyResponse>("/api/admin/audit/verify");
}
