import type { AgencyOfficerRow } from "@alethia/shared";
import { apiFetch } from "../../services/http";

export type AgencyFilter =
  | "all"
  | "needs_booking"
  | "booked_or_testing"
  | "awaiting_result"
  | "fit"
  | "not_cleared";

export interface AgencySummary {
  id: string;
  name: string;
  code: string;
  serviceType: string;
  state: string;
}

export interface AgencyOverviewResponse {
  agency: AgencySummary;
  kpis: {
    totalOfficers: number;
    certifiedFit: number;
    expiringWithin30Days: number;
    pendingOrScheduled: number;
    notCleared: number;
    needsBooking: number;
  };
}

export interface AgencyRosterResponse {
  agency: AgencySummary;
  items: AgencyOfficerRow[];
  total: number;
  page: number;
  limit: number;
}

export interface ActiveCenterOption {
  id: string;
  name: string;
  address: string;
  state: string;
  workstationCount: number;
  proctorCount: number;
}

export interface CenterSlot {
  timeWAT: string;
  scheduledForUtc: string;
  bookedCount: number;
  capacity: number;
  availableCount: number;
  available: boolean;
}

export interface CenterSlotsResponse {
  centerId: string;
  centerName: string;
  date: string;
  capacityPerSlot: number;
  slots: CenterSlot[];
}

export interface CreateOfficerPayload {
  fullName: string;
  serviceNumber: string;
  rank: string;
  assignmentTrack: "field" | "desk";
  firearmAuthorized: boolean;
}

export interface CsvImportResponse {
  createdCount: number;
  skippedCount: number;
  errors: Array<{ row: number; error: string }>;
}

export interface CreateAssessmentPayload {
  officerId: string;
  centerId: string;
  scheduledFor: string;
  assessmentType: "initial" | "renewal" | "post_incident";
}

export interface CreateAssessmentResponse {
  assessment: {
    id: string;
    officerId: string;
    centerId: string;
    centerName: string;
    assessmentType: "initial" | "renewal" | "post_incident";
    status: string;
    scheduledFor: string;
    scheduledForWAT: string;
    createdAt: string;
  };
}

export function fetchAgencyOverview(): Promise<AgencyOverviewResponse> {
  return apiFetch<AgencyOverviewResponse>("/api/agency/overview");
}

export function fetchAgencyRoster(params?: {
  filter?: AgencyFilter;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<AgencyRosterResponse> {
  const qs = new URLSearchParams();
  qs.set("filter", params?.filter ?? "all");
  qs.set("page", String(params?.page ?? 1));
  qs.set("limit", String(params?.limit ?? 100));
  if (params?.search?.trim()) {
    qs.set("search", params.search.trim());
  }
  return apiFetch<AgencyRosterResponse>(`/api/agency/officers?${qs.toString()}`);
}

export function createAgencyOfficer(
  payload: CreateOfficerPayload
): Promise<{ officer: { id: string; fullName: string; serviceNumber: string } }> {
  return apiFetch("/api/agency/officers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function importAgencyOfficersCsv(
  csvText: string
): Promise<CsvImportResponse> {
  return apiFetch<CsvImportResponse>("/api/agency/officers/import", {
    method: "POST",
    body: JSON.stringify({ csvText }),
  });
}

export function fetchActiveCenters(): Promise<{ items: ActiveCenterOption[] }> {
  return apiFetch<{ items: ActiveCenterOption[] }>("/api/agency/centers");
}

export function fetchCenterSlots(
  centerId: string,
  date: string
): Promise<CenterSlotsResponse> {
  const qs = new URLSearchParams({ date });
  return apiFetch<CenterSlotsResponse>(
    `/api/agency/centers/${encodeURIComponent(centerId)}/slots?${qs.toString()}`
  );
}

export function createAgencyAssessment(
  payload: CreateAssessmentPayload
): Promise<CreateAssessmentResponse> {
  return apiFetch<CreateAssessmentResponse>("/api/agency/assessments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
