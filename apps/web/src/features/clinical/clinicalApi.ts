import type {
  ClinicalEvaluation,
  PriorityTier,
  ScoredAnswerItem,
  TimelineEvent,
} from "@alethia/shared";
import { apiFetch } from "../../services/http";

export type ClinicalPriorityFilter = "ALL" | PriorityTier;
export type ClinicalDeterminationResult =
  | "fit"
  | "fit_monitoring"
  | "needs_review"
  | "unfit";

export type ReferralPathwayOption =
  | "Clinical interview"
  | "Substance use assessment"
  | "Trauma-focused therapy"
  | "Second clinical opinion";

export interface ClinicalQueueItem {
  assessmentId: string;
  officerId: string;
  officerName: string;
  serviceNumber: string;
  rank: string;
  assignmentTrack: "field" | "desk";
  firearmAuthorized: boolean;
  agencyName: string;
  agencyCode: string;
  centerName: string;
  assessmentType: string;
  language: string;
  status: string;
  submittedAt: string | null;
  submittedAtWAT: string | null;
  waitingDuration: string;
  tier: PriorityTier;
  highFlags: number;
  moderateFlags: number;
  totalScore: number;
  consistencyPct: number;
  criticalTriggers: number[];
  flagSummary: string;
  hasNeedsReview: boolean;
  latestDetermination: {
    id: string;
    result: ClinicalDeterminationResult;
    isFinal: boolean;
    signedAt: string;
    signedAtWAT: string;
    certificateNumber: string | null;
    certificateUrl: string | null;
    validUntilWAT: string | null;
    revokedAt: string | null;
  } | null;
}

export interface ClinicalQueueResponse {
  items: ClinicalQueueItem[];
  total: number;
  page: number;
  limit: number;
}

export interface ClinicalCaseDetermination {
  id: string;
  result: ClinicalDeterminationResult;
  referralPathway: string | null;
  notes: string;
  functionalLimitations: string | null;
  overrideJustification: string | null;
  isFinal: boolean;
  attestedAt: string | null;
  signedAt: string;
  signedAtWAT: string;
  certificateNumber: string | null;
  certificateUrl: string | null;
  validUntil: string | null;
  validUntilWAT: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  clinicianName: string;
  clinicianType: string | null;
  licensingBody: string | null;
  licenseNumber: string | null;
}

export interface ClinicalVoiceRecording {
  id: string;
  promptId: number;
  promptTextEn: string;
  promptTextOfficerLang: string;
  url: string;
  mimeType: string;
  byteSize: number;
  durationSec: number;
  offsetSec: number | null;
}

export interface ClinicalCaseDossier {
  assessment: {
    id: string;
    status: string;
    assessmentType: string;
    language: string;
    scheduledFor: string;
    scheduledForWAT: string;
    checkedInAtWAT: string | null;
    consentedAtWAT: string | null;
    startedAtWAT: string | null;
    submittedAt: string | null;
    submittedAtWAT: string | null;
    waitingDuration: string;
    photoUrl: string | null;
    sessionVideoUrl: string | null;
    sessionVideoMime: string | null;
    sessionVideoDurationSec: number | null;
    timelineEvents: TimelineEvent[];
  };
  officer: {
    id: string;
    fullName: string;
    serviceNumber: string;
    rank: string;
    assignmentTrack: "field" | "desk";
    firearmAuthorized: boolean;
  };
  agency: {
    id: string;
    name: string;
    code: string;
  };
  center: {
    id: string;
    name: string;
    state: string;
  };
  evaluation: Omit<ClinicalEvaluation, "scoredAnswers"> & {
    scoredAnswers: Array<ScoredAnswerItem & { offsetSec: number | null }>;
  };
  voiceRecordings: ClinicalVoiceRecording[];
  determinations: ClinicalCaseDetermination[];
  policy: {
    clinicianType: "psychiatrist" | "psychologist" | null;
    canSignFit: boolean;
    requiresOverrideJustification: boolean;
  };
}

export interface SaveClinicalDraftPayload {
  result?: ClinicalDeterminationResult;
  referralPathway?: ReferralPathwayOption | null;
  notes: string;
  functionalLimitations?: string | null;
}

export interface SignClinicalCasePayload {
  assessmentId: string;
  result: ClinicalDeterminationResult;
  referralPathway?: ReferralPathwayOption | null;
  notes: string;
  functionalLimitations?: string | null;
  overrideJustification?: string | null;
  attested: true;
}

export interface SignClinicalCaseResponse {
  ok: boolean;
  status: string;
  certificateNumber: string | null;
  certificateUrl: string | null;
  validUntil: string | null;
  validUntilWAT: string | null;
  determination: {
    id: string;
    result: ClinicalDeterminationResult;
    isFinal: boolean;
    signedAt: string;
  };
}

export function fetchClinicalQueue(params: {
  tab: "todo" | "signed";
  priority?: ClinicalPriorityFilter;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<ClinicalQueueResponse> {
  const qs = new URLSearchParams();
  qs.set("tab", params.tab);
  qs.set("priority", params.priority ?? "ALL");
  qs.set("page", String(params.page ?? 1));
  qs.set("limit", String(params.limit ?? 100));
  if (params.search?.trim()) {
    qs.set("search", params.search.trim());
  }
  return apiFetch<ClinicalQueueResponse>(`/api/clinical/queue?${qs.toString()}`);
}

export function fetchClinicalCase(id: string): Promise<ClinicalCaseDossier> {
  return apiFetch<ClinicalCaseDossier>(
    `/api/clinical/cases/${encodeURIComponent(id)}`
  );
}

export function saveClinicalDraft(
  id: string,
  payload: SaveClinicalDraftPayload
): Promise<{
  ok: boolean;
  determination: {
    id: string;
    assessmentId: string;
    result: ClinicalDeterminationResult;
    referralPathway: string | null;
    notes: string;
    functionalLimitations: string | null;
    isFinal: boolean;
    savedAt: string;
  };
}> {
  return apiFetch(`/api/clinical/cases/${encodeURIComponent(id)}/draft`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function signClinicalCase(
  id: string,
  payload: SignClinicalCasePayload
): Promise<SignClinicalCaseResponse> {
  return apiFetch<SignClinicalCaseResponse>(
    `/api/clinical/cases/${encodeURIComponent(id)}/sign`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}
