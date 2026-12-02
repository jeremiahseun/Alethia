import { apiFetch } from "../../services/http";

export interface ProctorQueueItem {
  assessmentId: string;
  officerId: string;
  officerName: string;
  serviceNumber: string;
  rank: string;
  agencyName: string;
  assessmentType: string;
  status: "scheduled" | "checked_in" | "in_progress" | "submitted" | "reviewed";
  scheduledFor: string;
  scheduledForWAT: string;
  checkedInAtWAT: string | null;
  pinExpiresAt: string | null;
  pinExpiresAtWAT: string | null;
  workstationLabel: string | null;
  hasAlert: boolean;
}

export interface ProctorAlertItem {
  assessmentId: string;
  officerName: string;
  serviceNumber: string;
  workstationLabel: string | null;
  alertCode: string | null;
  alertText: string | null;
  alertCreatedAt: string | null;
  alertCreatedAtWAT: string | null;
}

export interface ProctorWorkstationItem {
  id: string;
  label: string;
  registered: boolean;
  registeredAt: string | null;
  registeredAtWAT: string | null;
  online: boolean;
  lastSeenAt: string | null;
  step: string | null;
  activeAssessmentId: string | null;
  activeOfficerName: string | null;
  activeStatus: string | null;
}

export interface ProctorLiveProgressItem {
  assessmentId: string;
  officerName: string;
  serviceNumber: string;
  workstationLabel: string;
  status: string;
  photoCaptured: boolean;
  consented: boolean;
  answeredCount: number;
  totalQuestions: number;
  voiceCount: number;
  totalVoicePrompts: number;
  checkedInAtWAT: string | null;
  startedAtWAT: string | null;
}

export interface ProctorDashboardResponse {
  center: {
    id: string;
    name: string;
    address: string;
    state: string;
  };
  view: "today" | "missed";
  queue: ProctorQueueItem[];
  alerts: ProctorAlertItem[];
  workstations: ProctorWorkstationItem[];
  liveProgress: ProctorLiveProgressItem[];
}

export interface CheckInPinResponse {
  assessmentId: string;
  officerName?: string;
  serviceNumber?: string;
  pinExpiresAt: string;
  pinExpiresAtWAT: string;
  pin: string;
}

export function fetchProctorDashboard(
  view: "today" | "missed",
  search?: string
): Promise<ProctorDashboardResponse> {
  const qs = new URLSearchParams({ view });
  if (search?.trim()) {
    qs.set("search", search.trim());
  }
  return apiFetch<ProctorDashboardResponse>(
    `/api/proctor/dashboard?${qs.toString()}`
  );
}

export function checkInOfficer(
  assessmentId: string
): Promise<CheckInPinResponse> {
  return apiFetch<CheckInPinResponse>("/api/proctor/check-in", {
    method: "POST",
    body: JSON.stringify({ assessmentId }),
  });
}

export function regenerateOfficerPin(
  assessmentId: string
): Promise<CheckInPinResponse> {
  return apiFetch<CheckInPinResponse>("/api/proctor/regenerate-pin", {
    method: "POST",
    body: JSON.stringify({ assessmentId }),
  });
}

export function registerStation(label: string): Promise<{
  workstation: {
    workstationId: string;
    label: string;
    centerId: string;
    registeredAt: string;
  };
  sessionRevoked: boolean;
}> {
  return apiFetch("/api/proctor/register-station", {
    method: "POST",
    body: JSON.stringify({ label }),
  });
}

export function revokeStation(workstationId: string): Promise<{
  ok: boolean;
  workstationId: string;
  label: string;
  revokedAt: string;
}> {
  return apiFetch("/api/proctor/revoke-station", {
    method: "POST",
    body: JSON.stringify({ workstationId }),
  });
}

export function resolveProctorAlert(
  assessmentId: string,
  notes: string
): Promise<{ ok: boolean; assessmentId: string; resolvedBy: string }> {
  return apiFetch("/api/proctor/resolve-alert", {
    method: "POST",
    body: JSON.stringify({ assessmentId, notes }),
  });
}
