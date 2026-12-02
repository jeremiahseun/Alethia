import type { LanguageCode, TimelineEvent } from "@alethia/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError } from "../../services/http";
import {
  clearDraftAnswers,
  loadDraftAnswers,
  saveDraftAnswer,
  type DraftAnswerRecord,
} from "../../services/offlineQueue";
import { useStationStore } from "../../stores/stationStore";
import { KioskConsentStep } from "./KioskConsentStep";
import { KioskDoneStep } from "./KioskDoneStep";
import { KioskIdentityStep } from "./KioskIdentityStep";
import { KioskMediaSetupStep } from "./KioskMediaSetupStep";
import { KioskPinStep } from "./KioskPinStep";
import { KioskQuestionsStep } from "./KioskQuestionsStep";
import { KioskShell, type StepperStage } from "./KioskShell";
import { KioskVoiceStep } from "./KioskVoiceStep";
import { StaffExitModal } from "./StaffExitModal";
import {
  fetchStationStatus,
  recordStationConsent,
  reportIdentityMismatch,
  saveStationAnswer,
  sendHardwareAlert,
  startStationAssessment,
  submitStationAssessment,
  unlockStationWithPin,
  updateStationLanguage,
  uploadIdentityPhoto,
  uploadSessionVideo,
  uploadVoiceRecording,
  type ConsentPayload,
  type HardwareAlertCode,
  type StationOfficerSummary,
  type StationQuestion,
  type StationVoicePrompt,
  type WorkstationInfo,
} from "./stationApi";
import {
  pickSupportedVideoMime,
  stopMediaStream,
} from "./stationMedia";

type StationView =
  | "loading"
  | "unregistered"
  | "pin"
  | "consent"
  | "setup"
  | "identity"
  | "not_me_help"
  | "questions"
  | "voice"
  | "done";

const UNLOCK_TOKEN_STORAGE_KEY = "alethia:station-unlock-token";
const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;

function readStoredUnlockToken(): string | null {
  try {
    return window.sessionStorage.getItem(UNLOCK_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredUnlockToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(UNLOCK_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(UNLOCK_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function getStepperStage(view: StationView): StepperStage {
  switch (view) {
    case "questions":
      return "questions";
    case "voice":
      return "speak";
    case "done":
      return "done";
    default:
      return "get_ready";
  }
}

function isNetworkFailure(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status >= 502;
  }
  return true;
}

export function StationPage(): React.JSX.Element {
  const navigate = useNavigate();
  const setWorkstationInfo = useStationStore((s) => s.setWorkstationInfo);
  const setStoreAssessmentId = useStationStore((s) => s.setAssessmentId);
  const setStoreLanguage = useStationStore((s) => s.setLanguage);
  const setStoreStep = useStationStore((s) => s.setStep);
  const isOnline = useStationStore((s) => s.isOnline);
  const setOnline = useStationStore((s) => s.setOnline);
  const resetStoreSession = useStationStore((s) => s.resetSession);

  const [view, setView] = useState<StationView>("loading");
  const [workstation, setWorkstation] = useState<WorkstationInfo | null>(null);
  const [unlockToken, setUnlockToken] = useState<string | null>(() =>
    readStoredUnlockToken()
  );
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [officer, setOfficer] = useState<StationOfficerSummary | null>(null);
  const [language, setLanguage] = useState<LanguageCode>("en");
  const [consent, setConsent] = useState<ConsentPayload>({
    version: "2026-12-v1",
    bodyText: "",
  });
  const [questions, setQuestions] = useState<StationQuestion[]>([]);
  const [voicePrompts, setVoicePrompts] = useState<StationVoicePrompt[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [savedVoiceIds, setSavedVoiceIds] = useState<Set<number>>(new Set());
  const [questionIndex, setQuestionIndex] = useState(0);
  const [voiceIndex, setVoiceIndex] = useState(0);
  const [photoCaptured, setPhotoCaptured] = useState(false);
  const [resumeAfterSetup, setResumeAfterSetup] = useState(false);
  const [setupErrorCode, setSetupErrorCode] =
    useState<HardwareAlertCode | null>(null);

  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [staffExitOpen, setStaffExitOpen] = useState(false);
  const [pendingSyncIds, setPendingSyncIds] = useState<Set<number>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);

  const [isBusyPin, setIsBusyPin] = useState(false);
  const [isBusyConsent, setIsBusyConsent] = useState(false);
  const [isBusyPhoto, setIsBusyPhoto] = useState(false);
  const [isBusyStart, setIsBusyStart] = useState(false);
  const [isBusyNotMe, setIsBusyNotMe] = useState(false);
  const [isBusyAnswer, setIsBusyAnswer] = useState(false);
  const [isBusyVoice, setIsBusyVoice] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sessionRecorderRef = useRef<MediaRecorder | null>(null);
  const sessionVideoChunksRef = useRef<BlobPart[]>([]);
  const sessionVideoMimeRef = useRef<{ mimeType: string; ext: string }>({
    mimeType: "video/webm",
    ext: "webm",
  });
  const sessionStartMsRef = useRef<number | null>(null);
  const timelineEventsRef = useRef<TimelineEvent[]>([]);
  const loggedSectionsRef = useRef<Set<string>>(new Set());
  const initialServerAnswersRef = useRef<Record<number, string>>({});
  const hasBootedRef = useRef(false);

  const getOffsetSec = useCallback((): number => {
    if (sessionStartMsRef.current === null) return 0;
    return Math.max(
      0,
      Math.round((Date.now() - sessionStartMsRef.current) / 1000)
    );
  }, []);

  const recordTimelineEvent = useCallback(
    (event: Omit<TimelineEvent, "offsetSec"> & { offsetSec?: number }) => {
      if (timelineEventsRef.current.length >= 200) return;
      if (event.kind === "section") {
        if (loggedSectionsRef.current.has(event.label)) return;
        loggedSectionsRef.current.add(event.label);
      }
      timelineEventsRef.current.push({
        offsetSec: event.offsetSec ?? getOffsetSec(),
        kind: event.kind,
        label: event.label.slice(0, 120),
        ...(event.questionId !== undefined
          ? { questionId: event.questionId }
          : {}),
      });
    },
    [getOffsetSec]
  );

  const stopContinuousVideoRecorder = useCallback(async (): Promise<{
    blob: Blob | null;
    ext: string;
    durationSec: number;
  }> => {
    const rec = sessionRecorderRef.current;
    const durationSec = getOffsetSec();
    sessionRecorderRef.current = null;

    if (!rec || rec.state === "inactive") {
      sessionVideoChunksRef.current = [];
      return { blob: null, ext: sessionVideoMimeRef.current.ext, durationSec };
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        const mime = rec.mimeType || sessionVideoMimeRef.current.mimeType;
        const blob = new Blob(sessionVideoChunksRef.current, { type: mime });
        sessionVideoChunksRef.current = [];
        resolve({
          blob: blob.size > 0 ? blob : null,
          ext: sessionVideoMimeRef.current.ext,
          durationSec,
        });
      };

      const timeoutId = window.setTimeout(finish, 4000);
      rec.onstop = () => {
        window.clearTimeout(timeoutId);
        finish();
      };
      rec.onerror = () => {
        window.clearTimeout(timeoutId);
        finish();
      };

      try {
        rec.stop();
      } catch {
        window.clearTimeout(timeoutId);
        finish();
      }
    });
  }, [getOffsetSec]);

  const startContinuousVideoRecorder = useCallback(
    (stream: MediaStream) => {
      if (sessionRecorderRef.current) return;
      if (typeof MediaRecorder === "undefined") return;
      if (stream.getVideoTracks().length === 0) return;

      const mime = pickSupportedVideoMime();
      if (!mime) return;

      try {
        const recorder = mime.mimeType
          ? new MediaRecorder(stream, {
              mimeType: mime.mimeType,
              videoBitsPerSecond: 350_000,
            })
          : new MediaRecorder(stream, { videoBitsPerSecond: 350_000 });

        sessionVideoMimeRef.current = mime;
        sessionVideoChunksRef.current = [];
        sessionRecorderRef.current = recorder;
        if (sessionStartMsRef.current === null) {
          sessionStartMsRef.current = Date.now();
        }

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            sessionVideoChunksRef.current.push(event.data);
          }
        };

        recorder.start(2000);
      } catch {
        sessionRecorderRef.current = null;
      }
    },
    []
  );

  const teardownMediaAndSession = useCallback(
    (nextView: StationView) => {
      const rec = sessionRecorderRef.current;
      sessionRecorderRef.current = null;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // Ignore stop errors on reset
        }
      }
      sessionVideoChunksRef.current = [];

      stopMediaStream(mediaStreamRef.current);
      mediaStreamRef.current = null;
      setMediaStream(null);

      writeStoredUnlockToken(null);
      setUnlockToken(null);
      setAssessmentId(null);
      setOfficer(null);
      setQuestions([]);
      setVoicePrompts([]);
      setAnswers({});
      setSavedVoiceIds(new Set());
      setQuestionIndex(0);
      setVoiceIndex(0);
      setPhotoCaptured(false);
      setResumeAfterSetup(false);
      setSetupErrorCode(null);
      setPendingSyncIds(new Set());
      setStepError(null);
      sessionStartMsRef.current = null;
      timelineEventsRef.current = [];
      loggedSectionsRef.current = new Set();
      initialServerAnswersRef.current = {};
      resetStoreSession();
      setLanguage("en");
      setView(nextView);
    },
    [resetStoreSession]
  );

  // Sync Zustand step metadata
  useEffect(() => {
    setStoreAssessmentId(assessmentId);
  }, [assessmentId, setStoreAssessmentId]);

  useEffect(() => {
    setStoreLanguage(language);
  }, [language, setStoreLanguage]);

  useEffect(() => {
    const mapped =
      view === "consent"
        ? "consent"
        : view === "identity"
          ? "identity"
          : view === "questions"
            ? "questions"
            : view === "voice"
              ? "voice"
              : view === "done"
                ? "done"
                : "pin";
    setStoreStep(mapped);
  }, [view, setStoreStep]);

  // Cleanup camera/mic tracks on page unmount
  useEffect(() => {
    return () => {
      const rec = sessionRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // Ignore
        }
      }
      stopMediaStream(mediaStreamRef.current);
    };
  }, []);

  const flushPendingDrafts = useCallback(
    async (
      token: string,
      targetAssessmentId: string,
      draftOverrides?: Record<number, DraftAnswerRecord>
    ) => {
      const drafts = draftOverrides ?? (await loadDraftAnswers(targetAssessmentId));
      const entries = Object.values(drafts);
      if (entries.length === 0) return;

      const syncedIds: number[] = [];
      const failedIds: number[] = [];

      for (const draft of entries) {
        if (!draft.answer.trim()) continue;
        try {
          await saveStationAnswer(token, {
            questionId: draft.questionId,
            answer: draft.answer,
            ...(draft.offsetSec !== undefined
              ? { offsetSec: draft.offsetSec }
              : {}),
          });
          syncedIds.push(draft.questionId);
        } catch (err) {
          if (isNetworkFailure(err)) {
            setOnline(false);
            failedIds.push(draft.questionId);
          }
        }
      }

      setPendingSyncIds((prev) => {
        const next = new Set(prev);
        for (const id of syncedIds) next.delete(id);
        for (const id of failedIds) next.add(id);
        return next;
      });
    },
    [setOnline]
  );

  const loadStatus = useCallback(async () => {
    setLoadError(null);
    const storedToken = readStoredUnlockToken();

    try {
      const status = await fetchStationStatus(storedToken, "boot");
      setOnline(true);

      if (!status.registered) {
        setView("unregistered");
        return;
      }

      setWorkstation(status.workstation);
      setWorkstationInfo(
        status.workstation.centerName,
        status.workstation.label
      );
      setConsent(status.consent);

      if (!status.unlocked || !status.assessment || !storedToken) {
        writeStoredUnlockToken(null);
        setUnlockToken(null);
        setView("pin");
        return;
      }

      const a = status.assessment;
      setUnlockToken(storedToken);
      setAssessmentId(a.id);
      setOfficer({
        fullName: a.officerName,
        serviceNumber: a.serviceNumber,
        rank: a.rank,
        assignmentTrack: a.assignmentTrack,
      });
      setLanguage(a.language);
      setQuestions(status.questions);
      setVoicePrompts(status.voicePrompts);
      setPhotoCaptured(a.photoCaptured);

      const serverAnswerMap: Record<number, string> = {};
      for (const item of status.savedAnswers ?? []) {
        serverAnswerMap[item.questionId] = item.answer;
      }
      initialServerAnswersRef.current = { ...serverAnswerMap };

      const drafts = await loadDraftAnswers(a.id);
      const mergedAnswers: Record<number, string> = { ...serverAnswerMap };
      const unsyncedDrafts: Record<number, DraftAnswerRecord> = {};
      for (const [idStr, draft] of Object.entries(drafts)) {
        const qId = Number(idStr);
        if (draft.answer.trim() && mergedAnswers[qId] !== draft.answer) {
          mergedAnswers[qId] = draft.answer;
          unsyncedDrafts[qId] = draft;
        }
      }
      setAnswers(mergedAnswers);

      const voiceSet = new Set<number>();
      for (const v of status.savedVoiceRecordings ?? []) {
        if (v.recorded) voiceSet.add(v.promptId);
      }
      setSavedVoiceIds(voiceSet);

      if (Object.keys(unsyncedDrafts).length > 0) {
        void flushPendingDrafts(storedToken, a.id, unsyncedDrafts);
      }

      if (a.status === "checked_in") {
        setResumeAfterSetup(false);
        setView(a.consentedAt ? "setup" : "consent");
        return;
      }

      // Resuming in_progress assessment
      sessionStartMsRef.current = a.startedAt
        ? new Date(a.startedAt).getTime()
        : Date.now();
      recordTimelineEvent({
        offsetSec: 0,
        kind: "section",
        label: "Assessment resumed",
      });

      const firstUnanswered = status.questions.findIndex(
        (q) => !(mergedAnswers[q.id]?.trim())
      );
      if (firstUnanswered >= 0) {
        setQuestionIndex(firstUnanswered);
      } else {
        setQuestionIndex(Math.max(0, status.questions.length - 1));
        const firstUnrecordedVoice = status.voicePrompts.findIndex(
          (vp) => !voiceSet.has(vp.id)
        );
        setVoiceIndex(firstUnrecordedVoice >= 0 ? firstUnrecordedVoice : 0);
      }

      setResumeAfterSetup(true);
      setView("setup");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        writeStoredUnlockToken(null);
        setUnlockToken(null);
        setView("unregistered");
        return;
      }
      setOnline(false);
      setLoadError(
        err instanceof ApiError
          ? err.message
          : "Unable to reach the assessment server right now."
      );
      setView("loading");
    }
  }, [
    flushPendingDrafts,
    recordTimelineEvent,
    setOnline,
    setWorkstationInfo,
  ]);

  useEffect(() => {
    if (hasBootedRef.current) return;
    hasBootedRef.current = true;
    void loadStatus();
  }, [loadStatus]);

  // Online/offline listeners + automatic IndexedDB draft flush
  useEffect(() => {
    const handleOnline = (): void => {
      setOnline(true);
      if (unlockToken && assessmentId) {
        void flushPendingDrafts(unlockToken, assessmentId);
      }
    };
    const handleOffline = (): void => {
      setOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [assessmentId, flushPendingDrafts, setOnline, unlockToken]);

  // Periodic workstation heartbeat every 45s
  useEffect(() => {
    if (view === "loading" || view === "unregistered") return;

    const timer = window.setInterval(() => {
      void fetchStationStatus(unlockToken, view)
        .then(() => {
          setOnline(true);
        })
        .catch(() => {
          setOnline(false);
        });
    }, 45_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [setOnline, unlockToken, view]);

  // Log question section chapters as officer navigates
  useEffect(() => {
    if (view !== "questions") return;
    const q = questions[questionIndex];
    if (!q) return;

    if (q.questionType === "text") {
      recordTimelineEvent({
        kind: "section",
        label: `Written reflection (${q.slotCode})`,
        questionId: q.id,
      });
    } else if (questionIndex === 0) {
      recordTimelineEvent({
        kind: "section",
        label: "Questions 1–10",
        questionId: q.id,
      });
    } else if (questionIndex === 10) {
      recordTimelineEvent({
        kind: "section",
        label: "Questions 11–17",
        questionId: q.id,
      });
    } else if (questionIndex === 18) {
      recordTimelineEvent({
        kind: "section",
        label: "Questions 19–20",
        questionId: q.id,
      });
    }
  }, [questionIndex, questions, recordTimelineEvent, view]);

  async function handlePinSubmit(pin: string): Promise<void> {
    setIsBusyPin(true);
    setStepError(null);
    try {
      const res = await unlockStationWithPin(pin);
      setOnline(true);
      writeStoredUnlockToken(res.unlockToken);
      setUnlockToken(res.unlockToken);
      setAssessmentId(res.assessmentId);
      setOfficer(res.officer);
      setLanguage(res.language);
      setConsent(res.consent);
      setQuestions(res.questions);
      setVoicePrompts(res.voicePrompts);
      setAnswers({});
      setSavedVoiceIds(new Set());
      setQuestionIndex(0);
      setVoiceIndex(0);
      setPhotoCaptured(false);
      setResumeAfterSetup(false);
      setSetupErrorCode(null);
      timelineEventsRef.current = [];
      loggedSectionsRef.current = new Set();
      initialServerAnswersRef.current = {};
      setView("consent");
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to check your PIN right now. Please try again."
      );
    } finally {
      setIsBusyPin(false);
    }
  }

  async function handleLanguageChange(nextLang: LanguageCode): Promise<void> {
    const previousLang = language;
    setLanguage(nextLang);
    if (!unlockToken) return;

    try {
      const res = await updateStationLanguage(unlockToken, nextLang);
      setQuestions(res.questions);
      setVoicePrompts(res.voicePrompts);
      setOnline(true);
    } catch {
      setLanguage(previousLang);
    }
  }

  async function handleConfirmConsent(): Promise<void> {
    if (!unlockToken || isBusyConsent) return;
    setIsBusyConsent(true);
    setStepError(null);
    try {
      await recordStationConsent(unlockToken, consent.version, language);
      setOnline(true);
      setView("setup");
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to save consent right now. Please try again."
      );
    } finally {
      setIsBusyConsent(false);
    }
  }

  function handleStreamAcquired(stream: MediaStream): void {
    stopMediaStream(mediaStreamRef.current);
    mediaStreamRef.current = stream;
    setMediaStream(stream);
    setSetupErrorCode(null);
  }

  function handleClearStream(): void {
    stopMediaStream(mediaStreamRef.current);
    mediaStreamRef.current = null;
    setMediaStream(null);
  }

  function handleHardwareAlert(
    code: HardwareAlertCode,
    message: string
  ): void {
    recordTimelineEvent({
      kind: "flagged",
      label: `Hardware alert: ${code}`,
    });
    if (!unlockToken) return;
    void sendHardwareAlert(unlockToken, code, message).catch(() => undefined);
  }

  function handleSetupContinue(): void {
    setStepError(null);
    if (resumeAfterSetup) {
      if (mediaStreamRef.current) {
        startContinuousVideoRecorder(mediaStreamRef.current);
      }
      const allAnswered =
        questions.length > 0 &&
        questions.every((q) => Boolean(answers[q.id]?.trim()));
      if (allAnswered) {
        recordTimelineEvent({
          kind: "section",
          label: "Spoken answers started",
        });
        setView("voice");
      } else {
        setView("questions");
      }
      return;
    }
    setView("identity");
  }

  async function handleUploadPhoto(jpegBlob: Blob): Promise<boolean> {
    if (!unlockToken) return false;
    setIsBusyPhoto(true);
    setStepError(null);
    try {
      await uploadIdentityPhoto(unlockToken, jpegBlob);
      setOnline(true);
      setPhotoCaptured(true);
      return true;
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to save your check-in photo. Please try again."
      );
      return false;
    } finally {
      setIsBusyPhoto(false);
    }
  }

  async function handleConfirmAndStart(): Promise<void> {
    if (!unlockToken || isBusyStart) return;
    setIsBusyStart(true);
    setStepError(null);
    try {
      const started = await startStationAssessment(unlockToken);
      setOnline(true);
      sessionStartMsRef.current = new Date(started.startedAt).getTime();
      if (!Number.isFinite(sessionStartMsRef.current)) {
        sessionStartMsRef.current = Date.now();
      }
      recordTimelineEvent({
        offsetSec: 0,
        kind: "section",
        label: "Assessment started",
      });
      if (mediaStreamRef.current) {
        startContinuousVideoRecorder(mediaStreamRef.current);
      }
      setQuestionIndex(0);
      setView("questions");
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to start your assessment right now. Please try again."
      );
    } finally {
      setIsBusyStart(false);
    }
  }

  async function handleReportNotMe(): Promise<void> {
    if (!unlockToken || isBusyNotMe) return;
    setIsBusyNotMe(true);
    setStepError(null);
    try {
      await reportIdentityMismatch(unlockToken);
      teardownMediaAndSession("not_me_help");
    } catch (err) {
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to alert the desk right now. Please raise your hand."
      );
    } finally {
      setIsBusyNotMe(false);
    }
  }

  function handleAnswerDraftChange(questionId: number, value: string): void {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    setStepError(null);
    if (assessmentId && value.trim()) {
      void saveDraftAnswer(assessmentId, {
        assessmentId,
        questionId,
        answer: value,
        offsetSec: getOffsetSec(),
        updatedAtIso: new Date().toISOString(),
      });
    }
  }

  async function handleQuestionNext(): Promise<void> {
    const q = questions[questionIndex];
    if (!q || !unlockToken || !assessmentId) return;
    const answerText = (answers[q.id] ?? "").trim();
    if (!answerText) return;

    const prevServerValue = initialServerAnswersRef.current[q.id];
    if (prevServerValue !== undefined && prevServerValue !== answerText) {
      recordTimelineEvent({
        kind: "flagged",
        label: `Revised answer on ${q.slotCode}`,
        questionId: q.id,
      });
    }
    initialServerAnswersRef.current[q.id] = answerText;

    const offsetSec = getOffsetSec();
    await saveDraftAnswer(assessmentId, {
      assessmentId,
      questionId: q.id,
      answer: answerText,
      offsetSec,
      updatedAtIso: new Date().toISOString(),
    });

    setIsBusyAnswer(true);
    setStepError(null);
    try {
      await saveStationAnswer(unlockToken, {
        questionId: q.id,
        answer: answerText,
        offsetSec,
      });
      setOnline(true);
      setPendingSyncIds((prev) => {
        if (!prev.has(q.id)) return prev;
        const next = new Set(prev);
        next.delete(q.id);
        return next;
      });
    } catch (err) {
      if (isNetworkFailure(err)) {
        // Offline resilience: keep in IndexedDB and let officer proceed
        setOnline(false);
        setPendingSyncIds((prev) => new Set(prev).add(q.id));
      } else {
        setStepError(
          err instanceof ApiError
            ? err.message
            : "Unable to save this answer. Please try again."
        );
        setIsBusyAnswer(false);
        return;
      }
    } finally {
      setIsBusyAnswer(false);
    }

    if (questionIndex + 1 < questions.length) {
      setQuestionIndex((prev) => prev + 1);
      return;
    }

    recordTimelineEvent({
      kind: "section",
      label: "Spoken answers started",
    });
    setVoiceIndex(0);
    setView("voice");
  }

  function handleQuestionBack(): void {
    setStepError(null);
    setQuestionIndex((prev) => Math.max(0, prev - 1));
  }

  async function finalizeAndSubmitAssessment(): Promise<void> {
    if (!unlockToken || !assessmentId) return;
    setIsSubmitting(true);
    setStepError(null);

    try {
      // Flush any remaining offline-buffered question drafts before submitting
      const drafts = await loadDraftAnswers(assessmentId);
      for (const draft of Object.values(drafts)) {
        if (!draft.answer.trim()) continue;
        await saveStationAnswer(unlockToken, {
          questionId: draft.questionId,
          answer: draft.answer,
          ...(draft.offsetSec !== undefined
            ? { offsetSec: draft.offsetSec }
            : {}),
        });
      }
      setPendingSyncIds(new Set());

      // Stop continuous session webcam recording and upload before submit
      const recordedVideo = await stopContinuousVideoRecorder();
      if (
        recordedVideo.blob &&
        recordedVideo.blob.size > 0 &&
        recordedVideo.blob.size <= MAX_VIDEO_UPLOAD_BYTES
      ) {
        try {
          await uploadSessionVideo(unlockToken, {
            blob: recordedVideo.blob,
            ext: recordedVideo.ext,
            durationSec: recordedVideo.durationSec,
          });
        } catch {
          // Do not block final submission if session video upload hits transient failure
        }
      }

      await submitStationAssessment(unlockToken, {
        timelineEvents: timelineEventsRef.current,
        sessionVideoDurationSec: recordedVideo.durationSec,
      });

      await clearDraftAnswers(assessmentId);
      setOnline(true);

      stopMediaStream(mediaStreamRef.current);
      mediaStreamRef.current = null;
      setMediaStream(null);
      writeStoredUnlockToken(null);
      setUnlockToken(null);
      setView("done");
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
        setSetupErrorCode("NET-03");
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to submit right now. Your answers are safely saved — please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSaveVoice(params: {
    promptId: number;
    blob: Blob;
    ext: string;
    durationSec: number;
  }): Promise<boolean> {
    if (!unlockToken) return false;
    setIsBusyVoice(true);
    setStepError(null);

    try {
      await uploadVoiceRecording(unlockToken, {
        promptId: params.promptId,
        blob: params.blob,
        ext: params.ext,
        durationSec: params.durationSec,
        offsetSec: getOffsetSec(),
      });
      setOnline(true);
      setSavedVoiceIds((prev) => new Set(prev).add(params.promptId));
      recordTimelineEvent({
        kind: "section",
        label: `Spoken answer ${voiceIndex + 1} of ${voicePrompts.length}`,
      });
    } catch (err) {
      if (isNetworkFailure(err)) {
        setOnline(false);
      }
      setStepError(
        err instanceof ApiError
          ? err.message
          : "Unable to upload your spoken answer. Please try again."
      );
      setIsBusyVoice(false);
      return false;
    }

    setIsBusyVoice(false);

    if (voiceIndex + 1 < voicePrompts.length) {
      setVoiceIndex((prev) => prev + 1);
      return true;
    }

    await finalizeAndSubmitAssessment();
    return true;
  }

  async function handleAdvanceVoiceWithoutReupload(): Promise<void> {
    if (voiceIndex + 1 < voicePrompts.length) {
      setStepError(null);
      setVoiceIndex((prev) => prev + 1);
      return;
    }
    await finalizeAndSubmitAssessment();
  }

  function handleVoiceBack(): void {
    setStepError(null);
    if (voiceIndex > 0) {
      setVoiceIndex((prev) => prev - 1);
      return;
    }
    setQuestionIndex(Math.max(0, questions.length - 1));
    setView("questions");
  }

  function handleVoiceRecorderFailure(message: string): void {
    handleHardwareAlert("MIC-01", message);
    setSetupErrorCode("MIC-01");
    setResumeAfterSetup(true);
    setView("setup");
  }

  function handleStaffExited(): void {
    setStaffExitOpen(false);
    teardownMediaAndSession("pin");
    navigate("/proctor");
  }

  if (view === "loading") {
    return (
      <div className="flex min-h-screen flex-col bg-[#F5F3EE] text-[#1A1C1E]">
        <header className="flex h-[76px] items-center justify-between border-b border-[#DEDAD1] bg-[#FFFFFF] px-8">
          <BrandLockup size="md" />
          <button
            type="button"
            onClick={() => setStaffExitOpen(true)}
            className="h-[44px] cursor-pointer rounded-[6px] border-0 bg-transparent px-3.5 text-[15px] font-medium text-[#4D5257] hover:bg-[#F5F3EE]"
          >
            Staff
          </button>
        </header>
        <main className="flex flex-1 items-center justify-center p-8">
          <section className="w-full max-w-[640px] rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-12 text-center">
            {loadError ? (
              <>
                <h1 className="m-0 font-serif-display text-[36px] font-semibold">
                  Connection problem
                </h1>
                <p className="mt-3 text-[20px] text-[#4D5257]">{loadError}</p>
                <p className="mt-2 font-mono-code text-[15px] text-[#4D5257]">
                  NET-03
                </p>
                <button
                  type="button"
                  onClick={() => void loadStatus()}
                  className="mt-6 inline-flex h-[64px] min-w-[240px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473]"
                >
                  Try now
                </button>
              </>
            ) : (
              <>
                <h1 className="m-0 font-serif-display text-[34px] font-semibold">
                  Preparing station…
                </h1>
                <p className="mt-2 mb-0 text-[20px] text-[#4D5257]">
                  Please wait a moment.
                </p>
              </>
            )}
          </section>
        </main>
        <StaffExitModal
          open={staffExitOpen}
          onClose={() => setStaffExitOpen(false)}
          onExited={handleStaffExited}
        />
      </div>
    );
  }

  if (view === "unregistered") {
    return (
      <div className="flex min-h-screen flex-col bg-[#F5F3EE] text-[#1A1C1E]">
        <header className="flex h-[76px] items-center justify-between border-b border-[#DEDAD1] bg-[#FFFFFF] px-8">
          <BrandLockup size="md" />
          <button
            type="button"
            onClick={() => setStaffExitOpen(true)}
            className="h-[44px] cursor-pointer rounded-[6px] border-0 bg-transparent px-3.5 text-[15px] font-medium text-[#4D5257] hover:bg-[#F5F3EE]"
          >
            Staff
          </button>
        </header>

        <main className="flex flex-1 items-center justify-center p-8">
          <section className="flex w-full max-w-[700px] flex-col items-center gap-5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-10 text-center sm:p-14">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#FBF0DC]">
              <svg
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#7A4F08"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="12" rx="2" />
                <path d="M8 20h8" />
                <path d="M12 16v4" />
              </svg>
            </span>

            <h1 className="m-0 font-serif-display text-[36px] font-semibold leading-tight text-[#1A1C1E]">
              This workstation is not registered yet
            </h1>

            <p className="m-0 max-w-[540px] text-[21px] text-[#4D5257]">
              Before officers can sign in with a PIN, an invigilator needs to
              register this workstation from the check-in desk.
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-4">
              <Link
                to="/proctor"
                className="inline-flex h-[64px] items-center justify-center rounded-[6px] bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] no-underline hover:bg-[#1F3473] hover:text-[#FFFFFF]"
              >
                Open invigilator desk
              </Link>
              <button
                type="button"
                onClick={() => {
                  setView("loading");
                  void loadStatus();
                }}
                className="inline-flex h-[64px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-7 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE]"
              >
                Check again
              </button>
            </div>
          </section>
        </main>

        <footer className="flex min-h-[56px] items-center justify-between border-t border-[#DEDAD1] bg-[#FFFFFF] px-8 text-[16px] text-[#4D5257]">
          <span>Invigilator setup required at /proctor</span>
          <span className="font-mono-code text-[14px]">Workstation standby</span>
        </footer>

        <StaffExitModal
          open={staffExitOpen}
          onClose={() => setStaffExitOpen(false)}
          onExited={handleStaffExited}
        />
      </div>
    );
  }

  const cameraIsLive =
    Boolean(mediaStream) &&
    (view === "identity" || view === "questions" || view === "voice");

  const answeredCount = questions.filter((q) =>
    Boolean(answers[q.id]?.trim())
  ).length;
  const completedVoiceCount = voicePrompts.filter((vp) =>
    savedVoiceIds.has(vp.id)
  ).length;

  return (
    <>
      <KioskShell
        workstationLabel={workstation?.label}
        centerName={workstation?.centerName}
        activeStage={getStepperStage(view)}
        cameraLive={cameraIsLive}
        language={language}
        onLanguageChange={(lang) => void handleLanguageChange(lang)}
        languageDisabled={view === "done" || isSubmitting}
        onOpenStaffExit={() => setStaffExitOpen(true)}
        isOnline={isOnline}
        pendingDraftCount={pendingSyncIds.size}
      >
        {view === "pin" ? (
          <KioskPinStep
            isSubmitting={isBusyPin}
            errorMessage={stepError}
            onSubmitPin={(pin) => void handlePinSubmit(pin)}
            onClearError={() => setStepError(null)}
          />
        ) : null}

        {view === "consent" ? (
          <KioskConsentStep
            consent={consent}
            isSubmitting={isBusyConsent}
            errorMessage={stepError}
            onConfirmConsent={() => void handleConfirmConsent()}
          />
        ) : null}

        {view === "setup" ? (
          <KioskMediaSetupStep
            stream={mediaStream}
            workstationLabel={workstation?.label}
            initialErrorCode={setupErrorCode}
            onStreamAcquired={handleStreamAcquired}
            onClearStream={handleClearStream}
            onHardwareAlert={handleHardwareAlert}
            onContinue={handleSetupContinue}
          />
        ) : null}

        {view === "identity" && officer ? (
          <KioskIdentityStep
            officer={officer}
            stream={mediaStream}
            initialPhotoCaptured={photoCaptured}
            isUploadingPhoto={isBusyPhoto}
            isStarting={isBusyStart}
            isReportingNotMe={isBusyNotMe}
            errorMessage={stepError}
            onUploadPhoto={handleUploadPhoto}
            onConfirmAndStart={() => void handleConfirmAndStart()}
            onReportNotMe={() => void handleReportNotMe()}
          />
        ) : null}

        {view === "not_me_help" ? (
          <section className="flex w-full max-w-[680px] flex-col items-center gap-5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-10 text-center sm:p-14">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#FBF0DC]">
              <svg
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#7A4F08"
                strokeWidth="2"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v4" />
                <path d="M12 16h.01" />
              </svg>
            </span>
            <h1 className="m-0 font-serif-display text-[38px] font-semibold text-[#1A1C1E]">
              Desk staff have been told
            </h1>
            <p className="m-0 text-[21px] text-[#4D5257]">
              Please raise your hand and wait at this station. Someone from the
              desk will come to confirm your details.
            </p>
            <button
              type="button"
              onClick={() => teardownMediaAndSession("pin")}
              className="mt-2 inline-flex h-[64px] min-w-[260px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473]"
            >
              Back to PIN screen
            </button>
          </section>
        ) : null}

        {view === "questions" ? (
          <KioskQuestionsStep
            questions={questions}
            currentIndex={questionIndex}
            answers={answers}
            language={language}
            isSaving={isBusyAnswer}
            errorMessage={stepError}
            onSelectChoice={handleAnswerDraftChange}
            onChangeText={handleAnswerDraftChange}
            onBack={handleQuestionBack}
            onNext={() => void handleQuestionNext()}
          />
        ) : null}

        {view === "voice" ? (
          <KioskVoiceStep
            voicePrompts={voicePrompts}
            currentIndex={voiceIndex}
            stream={mediaStream}
            savedPromptIds={savedVoiceIds}
            isUploading={isBusyVoice}
            isSubmittingAssessment={isSubmitting}
            errorMessage={stepError}
            onSaveVoice={handleSaveVoice}
            onAdvanceWithoutReupload={() =>
              void handleAdvanceVoiceWithoutReupload()
            }
            onBack={handleVoiceBack}
            onRecorderFailure={handleVoiceRecorderFailure}
          />
        ) : null}

        {view === "done" ? (
          <KioskDoneStep
            answeredCount={answeredCount || questions.length}
            totalQuestions={questions.length || 20}
            voiceCount={completedVoiceCount || voicePrompts.length}
            totalVoicePrompts={voicePrompts.length || 3}
            onFinish={() => teardownMediaAndSession("pin")}
          />
        ) : null}
      </KioskShell>

      <StaffExitModal
        open={staffExitOpen}
        onClose={() => setStaffExitOpen(false)}
        onExited={handleStaffExited}
      />
    </>
  );
}
