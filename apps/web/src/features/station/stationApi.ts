import type { LanguageCode, TimelineEvent } from "@alethia/shared";
import { apiFetch } from "../../services/http";

export interface WorkstationInfo {
  workstationId: string;
  centerId: string;
  centerName: string;
  label: string;
}

export interface StationQuestion {
  id: number;
  slotCode: string;
  domain: string;
  questionType: "choice" | "text";
  prompt: string;
}

export interface StationVoicePrompt {
  id: number;
  sortOrder: number;
  prompt: string;
}

export interface SavedAnswer {
  questionId: number;
  answer: string;
  offsetSec: number | null;
  updatedAt: string;
}

export interface SavedVoiceRecording {
  promptId: number;
  byteSize: number;
  durationSec: number | null;
  offsetSec: number | null;
  recorded: boolean;
}

export interface ConsentPayload {
  version: string;
  bodyText: string;
}

export interface StationOfficerSummary {
  fullName: string;
  serviceNumber: string;
  rank: string;
  assignmentTrack: "field" | "desk";
}

export interface StationAssessmentSummary {
  id: string;
  status: "checked_in" | "in_progress";
  assessmentType: string;
  language: LanguageCode;
  officerName: string;
  serviceNumber: string;
  rank: string;
  assignmentTrack: "field" | "desk";
  consentedAt: string | null;
  consentedAtWAT: string | null;
  startedAt: string | null;
  startedAtWAT: string | null;
  photoCaptured: boolean;
  videoCaptured: boolean;
}

export interface StationStatusResponse {
  registered: boolean;
  workstation: WorkstationInfo;
  unlocked: boolean;
  assessment: StationAssessmentSummary | null;
  questions: StationQuestion[];
  voicePrompts: StationVoicePrompt[];
  savedAnswers?: SavedAnswer[];
  savedVoiceRecordings?: SavedVoiceRecording[];
  consent: ConsentPayload;
}

export interface UnlockPinResponse {
  unlockToken: string;
  assessmentId: string;
  officer: StationOfficerSummary;
  language: LanguageCode;
  consent: ConsentPayload;
  questions: StationQuestion[];
  voicePrompts: StationVoicePrompt[];
}

export interface LanguageChangeResponse {
  ok: boolean;
  language: LanguageCode;
  questions: StationQuestion[];
  voicePrompts: StationVoicePrompt[];
}

export interface ConsentResponse {
  ok: boolean;
  consentVersion: string;
  consentedAt: string;
}

export interface StartAssessmentResponse {
  ok: boolean;
  status: "in_progress";
  startedAt: string;
}

export interface SubmitAssessmentResponse {
  ok: boolean;
  status: "submitted";
  submittedAt: string;
  submittedAtWAT: string;
}

export type HardwareAlertCode = "CAM-02" | "MIC-01" | "NET-03";

function unlockHeaders(unlockToken?: string | null): HeadersInit | undefined {
  if (!unlockToken) return undefined;
  return { "x-station-unlock": unlockToken };
}

/** Fetches current workstation registration and unlocked session status. */
export function fetchStationStatus(
  unlockToken?: string | null,
  step?: string
): Promise<StationStatusResponse> {
  const query = step ? `?step=${encodeURIComponent(step)}` : "";
  return apiFetch<StationStatusResponse>(`/api/station/status${query}`, {
    method: "GET",
    headers: unlockHeaders(unlockToken),
    skipAuthRedirect: true,
  });
}

/** Unlocks the station with the 6-digit officer check-in PIN. */
export function unlockStationWithPin(pin: string): Promise<UnlockPinResponse> {
  return apiFetch<UnlockPinResponse>("/api/station/unlock-pin", {
    method: "POST",
    body: JSON.stringify({ pin }),
    skipAuthRedirect: true,
  });
}

/** Switches assessment localization without resetting progress. */
export function updateStationLanguage(
  unlockToken: string,
  language: LanguageCode
): Promise<LanguageChangeResponse> {
  return apiFetch<LanguageChangeResponse>("/api/station/language", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: JSON.stringify({ language }),
    skipAuthRedirect: true,
  });
}

/** Records NDPA 2023 confidentiality consent prior to starting. */
export function recordStationConsent(
  unlockToken: string,
  consentVersion: string,
  language: LanguageCode
): Promise<ConsentResponse> {
  return apiFetch<ConsentResponse>("/api/station/consent", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: JSON.stringify({ consentVersion, language }),
    skipAuthRedirect: true,
  });
}

/** Reports a workstation hardware or network issue to the invigilator desk. */
export function sendHardwareAlert(
  unlockToken: string,
  code: HardwareAlertCode,
  message: string
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/station/hardware-alert", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: JSON.stringify({ code, message }),
    skipAuthRedirect: true,
  });
}

/** Flags an officer identity mismatch and detaches the assessment from this station. */
export function reportIdentityMismatch(
  unlockToken: string
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/station/not-me", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    skipAuthRedirect: true,
  });
}

/** Uploads the officer check-in JPEG photograph. */
export function uploadIdentityPhoto(
  unlockToken: string,
  jpegBlob: Blob
): Promise<{ ok: boolean; photoCaptured: boolean }> {
  const formData = new FormData();
  formData.append("file", jpegBlob, "identity.jpg");
  return apiFetch<{ ok: boolean; photoCaptured: boolean }>("/api/station/photo", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: formData,
    skipAuthRedirect: true,
  });
}

/** Transitions the assessment from checked_in to in_progress. */
export function startStationAssessment(
  unlockToken: string
): Promise<StartAssessmentResponse> {
  return apiFetch<StartAssessmentResponse>("/api/station/start", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    skipAuthRedirect: true,
  });
}

/** Saves or updates a single questionnaire answer. */
export function saveStationAnswer(
  unlockToken: string,
  payload: { questionId: number; answer: string; offsetSec?: number }
): Promise<{ ok: boolean; questionId: number; updatedAt: string }> {
  return apiFetch<{ ok: boolean; questionId: number; updatedAt: string }>(
    "/api/station/answer",
    {
      method: "POST",
      headers: unlockHeaders(unlockToken),
      body: JSON.stringify(payload),
      skipAuthRedirect: true,
    }
  );
}

/** Uploads a spoken response recording for a voice prompt. */
export function uploadVoiceRecording(
  unlockToken: string,
  params: {
    promptId: number;
    blob: Blob;
    ext: string;
    durationSec: number;
    offsetSec: number;
  }
): Promise<{ ok: boolean; promptId: number; byteSize: number }> {
  const formData = new FormData();
  formData.append("promptId", String(params.promptId));
  formData.append("durationSec", String(Math.max(0, Math.round(params.durationSec))));
  formData.append("offsetSec", String(Math.max(0, Math.round(params.offsetSec))));
  formData.append("file", params.blob, `voice-${params.promptId}.${params.ext}`);
  return apiFetch<{ ok: boolean; promptId: number; byteSize: number }>(
    "/api/station/voice",
    {
      method: "POST",
      headers: unlockHeaders(unlockToken),
      body: formData,
      skipAuthRedirect: true,
    }
  );
}

/** Uploads the continuous webcam session video. */
export function uploadSessionVideo(
  unlockToken: string,
  params: { blob: Blob; ext: string; durationSec: number }
): Promise<{ ok: boolean; byteSize: number }> {
  const formData = new FormData();
  formData.append("durationSec", String(Math.max(0, Math.round(params.durationSec))));
  formData.append("file", params.blob, `session.${params.ext}`);
  return apiFetch<{ ok: boolean; byteSize: number }>("/api/station/video", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: formData,
    skipAuthRedirect: true,
  });
}

/** Finalizes and submits the completed assessment with chapter timeline events. */
export function submitStationAssessment(
  unlockToken: string,
  payload: {
    timelineEvents: TimelineEvent[];
    sessionVideoDurationSec?: number;
  }
): Promise<SubmitAssessmentResponse> {
  return apiFetch<SubmitAssessmentResponse>("/api/station/submit", {
    method: "POST",
    headers: unlockHeaders(unlockToken),
    body: JSON.stringify(payload),
    skipAuthRedirect: true,
  });
}

/** Authorizes staff exit from kiosk mode with the centre exit code. */
export function submitStaffExit(code: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/station/staff-exit", {
    method: "POST",
    body: JSON.stringify({ code }),
    skipAuthRedirect: true,
  });
}
