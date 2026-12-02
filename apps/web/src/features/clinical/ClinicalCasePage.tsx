import {
  clinicalSignRequestSchema,
  type PriorityTier,
  type ScoredAnswerItem,
} from "@alethia/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ConfirmModal } from "../../components/ConfirmModal";
import { PortalShell } from "../../components/PortalShell";
import { VoicePlayer } from "../../components/VoicePlayer";
import { ApiError } from "../../services/http";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath } from "../auth/authApi";
import {
  type ClinicalDeterminationResult,
  fetchClinicalCase,
  fetchClinicalQueue,
  type ReferralPathwayOption,
  saveClinicalDraft,
  signClinicalCase,
  type SignClinicalCaseResponse,
} from "./clinicalApi";
import { SessionVideoPlayer } from "./SessionVideoPlayer";

const REFERRAL_OPTIONS: ReferralPathwayOption[] = [
  "Clinical interview",
  "Substance use assessment",
  "Trauma-focused therapy",
  "Second clinical opinion",
];

const DETERMINATION_CARDS: Array<{
  value: "fit" | "needs_review" | "unfit";
  label: string;
  hint: string;
  signedLabel: string;
}> = [
  {
    value: "fit",
    label: "Fit for duty",
    hint: "Issue a 12-month certificate",
    signedLabel: "Fit for duty",
  },
  {
    value: "needs_review",
    label: "Further review",
    hint: "Ask for more information or a second opinion",
    signedLabel: "Further review",
  },
  {
    value: "unfit",
    label: "Not cleared — refer",
    hint: "Open a confidential clinical referral",
    signedLabel: "Not cleared — referred",
  },
];

function tierColor(tier: PriorityTier): string {
  if (tier === "URGENT") return "text-[#962F1D]";
  if (tier === "ELEVATED") return "text-[#7A4F08]";
  return "text-[var(--ink)]";
}

function tierLabel(tier: PriorityTier): string {
  if (tier === "URGENT") return "Urgent";
  if (tier === "ELEVATED") return "Elevated";
  return "Routine";
}

function formatDurationClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function PhotoZoomModal({
  open,
  photoUrl,
  officerName,
  serviceNumber,
  checkedInAtWAT,
  onClose,
}: {
  open: boolean;
  photoUrl: string | null;
  officerName: string;
  serviceNumber: string;
  checkedInAtWAT: string | null;
  onClose: () => void;
}): React.JSX.Element | null {
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const t = window.requestAnimationFrame(() => closeBtnRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab") {
        e.preventDefault();
        closeBtnRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(t);
      document.removeEventListener("keydown", onKeyDown);
      prevFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[520px] overflow-hidden rounded-[10px] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_60px_rgba(0,0,0,0.3)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
          <div>
            <h2 id={titleId} className="m-0 text-[18px] font-bold">
              Check-in photo · {officerName}
            </h2>
            <p className="font-mono-code m-0 text-[13px] text-[var(--ink-2)]">
              {serviceNumber}
              {checkedInAtWAT ? ` · ${checkedInAtWAT}` : ""}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close enlarged photo"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] text-[var(--ink)]"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="flex items-center justify-center bg-[#1A1C1E] p-6">
          {photoUrl ? (
            <img
              src={photoUrl}
              alt={`Check-in photograph of ${officerName}`}
              className="max-h-[420px] w-auto rounded-[6px] object-contain"
            />
          ) : (
            <div className="flex h-64 w-52 items-end justify-center rounded-[6px] bg-[#D8D5CE]">
              <div className="h-44 w-28 rounded-t-full bg-[#B9B5AC]" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ClinicalCasePage(): React.JSX.Element {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setUser = useAuthStore((s) => s.setUser);
  const storedUser = useAuthStore((s) => s.user);

  const [photoZoomOpen, setPhotoZoomOpen] = useState(false);
  const [selectedResult, setSelectedResult] = useState<
    "fit" | "needs_review" | "unfit"
  >("unfit");
  const [referralPathway, setReferralPathway] = useState<ReferralPathwayOption>(
    "Clinical interview"
  );
  const [notes, setNotes] = useState("");
  const [overrideJustification, setOverrideJustification] = useState("");
  const [attested, setAttested] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [confirmSignOpen, setConfirmSignOpen] = useState(false);
  const [signedReceipt, setSignedReceipt] =
    useState<SignClinicalCaseResponse | null>(null);
  const [hydratedCaseId, setHydratedCaseId] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: fetchCurrentUser,
    retry: false,
  });

  useEffect(() => {
    const u = meQuery.data?.user;
    if (!u) return;
    setUser(u);
    if (!u.mfaEnabled) {
      navigate("/mfa-setup", { replace: true });
      return;
    }
    if (!u.mfaVerified) {
      navigate("/auth", { replace: true });
      return;
    }
    if (u.role !== "clinician") {
      navigate(roleHomePath(u.role), { replace: true });
    }
  }, [meQuery.data, navigate, setUser]);

  const user = meQuery.data?.user ?? storedUser;
  const isReadyClinician =
    user?.role === "clinician" && user.mfaEnabled && user.mfaVerified;

  const caseQuery = useQuery({
    queryKey: ["clinical", "case", id],
    queryFn: () => fetchClinicalCase(id!),
    enabled: isReadyClinician && Boolean(id),
  });

  const todoQueueQuery = useQuery({
    queryKey: ["clinical", "queue", "todo"],
    queryFn: () => fetchClinicalQueue({ tab: "todo", priority: "ALL", limit: 100 }),
    enabled: isReadyClinician,
  });

  const dossier = caseQuery.data;

  // Hydrate decision form once per case from draft or policy defaults
  useEffect(() => {
    if (!dossier || hydratedCaseId === dossier.assessment.id) return;
    const latestDraft = dossier.determinations.find(
      (d) => !d.isFinal && d.attestedAt === null
    );
    const latestSigned = dossier.determinations.find((d) => d.attestedAt !== null);
    const source = latestDraft ?? latestSigned ?? null;

    if (source) {
      if (source.result === "fit" && dossier.policy.canSignFit) {
        setSelectedResult("fit");
      } else if (source.result === "needs_review") {
        setSelectedResult("needs_review");
      } else {
        setSelectedResult("unfit");
      }
      if (
        source.referralPathway &&
        REFERRAL_OPTIONS.includes(source.referralPathway as ReferralPathwayOption)
      ) {
        setReferralPathway(source.referralPathway as ReferralPathwayOption);
      }
      setNotes(source.notes ?? "");
      setOverrideJustification(source.overrideJustification ?? "");
    } else {
      const hasSignificantFlags =
        dossier.evaluation.tier !== "ROUTINE" ||
        dossier.evaluation.highFlags > 0;
      if (dossier.policy.canSignFit && !hasSignificantFlags) {
        setSelectedResult("fit");
      } else if (hasSignificantFlags) {
        setSelectedResult("unfit");
      } else {
        setSelectedResult("needs_review");
      }
      setReferralPathway("Clinical interview");
      setNotes("");
      setOverrideJustification("");
    }
    setAttested(false);
    setFormError(null);
    setDraftSavedAt(null);
    setSignedReceipt(null);
    setHydratedCaseId(dossier.assessment.id);
  }, [dossier, hydratedCaseId]);

  const draftMutation = useMutation({
    mutationFn: (payload: Parameters<typeof saveClinicalDraft>[1]) =>
      saveClinicalDraft(id!, payload),
    onSuccess: (res) => {
      setFormError(null);
      setDraftSavedAt(res.determination.savedAt);
      void queryClient.invalidateQueries({ queryKey: ["clinical", "case", id] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not save draft."
      );
    },
  });

  const signMutation = useMutation({
    mutationFn: (payload: Parameters<typeof signClinicalCase>[1]) =>
      signClinicalCase(id!, payload),
    onSuccess: (res) => {
      setConfirmSignOpen(false);
      setFormError(null);
      setSignedReceipt(res);
      void queryClient.invalidateQueries({ queryKey: ["clinical"] });
    },
    onError: (err) => {
      setConfirmSignOpen(false);
      setFormError(
        err instanceof ApiError ? err.message : "Could not sign determination."
      );
    },
  });

  const groupedByDomain = useMemo(() => {
    const groups = new Map<
      string,
      Array<ScoredAnswerItem & { offsetSec: number | null }>
    >();
    for (const ans of dossier?.evaluation.scoredAnswers ?? []) {
      const existing = groups.get(ans.domain) ?? [];
      existing.push(ans);
      groups.set(ans.domain, existing);
    }
    return Array.from(groups.entries());
  }, [dossier]);

  const nextTodoCaseId = useMemo(() => {
    const items = todoQueueQuery.data?.items ?? [];
    const next = items.find((item) => item.assessmentId !== id);
    return next?.assessmentId ?? null;
  }, [todoQueueQuery.data, id]);

  const clinicianTypeLabel =
    user?.clinicianType === "psychiatrist"
      ? "Psychiatrist"
      : user?.clinicianType === "psychologist"
        ? "Clinical psychologist"
        : user?.place ?? "Clinician";

  const finalDetermination = useMemo(
    () => dossier?.determinations.find((d) => d.isFinal) ?? null,
    [dossier]
  );

  const isAlreadyReviewed =
    dossier?.assessment.status === "reviewed" && Boolean(finalDetermination);

  const showOverrideWarning =
    selectedResult === "fit" &&
    Boolean(dossier?.policy.requiresOverrideJustification);

  const selectedCardMeta =
    DETERMINATION_CARDS.find((c) => c.value === selectedResult) ??
    DETERMINATION_CARDS[2]!;

  const handleSaveDraft = (): void => {
    setFormError(null);
    draftMutation.mutate({
      result: selectedResult,
      referralPathway: selectedResult === "fit" ? null : referralPathway,
      notes,
    });
  };

  const handleOpenSignConfirm = (): void => {
    if (!dossier) return;
    if (selectedResult === "fit" && !dossier.policy.canSignFit) {
      setFormError(
        "Final Fit certificates require an MDCN-registered Psychiatrist under current clinical policy."
      );
      return;
    }
    if (showOverrideWarning && overrideJustification.trim().length < 20) {
      setFormError(
        "Override justification of at least 20 characters is required when clearing an urgent or high-flag case."
      );
      return;
    }
    const parsed = clinicalSignRequestSchema.safeParse({
      assessmentId: dossier.assessment.id,
      result: selectedResult,
      referralPathway: selectedResult === "fit" ? null : referralPathway,
      notes,
      overrideJustification: showOverrideWarning
        ? overrideJustification
        : null,
      attested: attested ? true : undefined,
    });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      if (firstIssue?.path.includes("attested")) {
        setFormError(
          "Confirm the licence attestation checkbox before signing."
        );
      } else {
        setFormError(firstIssue?.message ?? "Check required fields before signing.");
      }
      return;
    }
    setFormError(null);
    setConfirmSignOpen(true);
  };

  const handleConfirmSign = (): void => {
    if (!dossier) return;
    signMutation.mutate({
      assessmentId: dossier.assessment.id,
      result: selectedResult,
      referralPathway: selectedResult === "fit" ? null : referralPathway,
      notes: notes.trim(),
      overrideJustification: showOverrideWarning
        ? overrideJustification.trim()
        : null,
      attested: true,
    });
  };

  const getSignedBannerInfo = (): {
    outcomeText: string;
    certUrl: string | null;
    signerLicense: string;
  } | null => {
    if (signedReceipt && dossier) {
      const labelMap: Record<ClinicalDeterminationResult, string> = {
        fit: "Fit for duty",
        fit_monitoring: "Fit (Monitoring)",
        needs_review: "Further review",
        unfit: "Not cleared — referred",
      };
      return {
        outcomeText: labelMap[signedReceipt.determination.result],
        certUrl: signedReceipt.certificateUrl,
        signerLicense: user?.licenseNumber ?? "licenced clinician",
      };
    }
    if (isAlreadyReviewed && finalDetermination && dossier) {
      const labelMap: Record<ClinicalDeterminationResult, string> = {
        fit: "Fit for duty",
        fit_monitoring: "Fit (Monitoring)",
        needs_review: "Further review",
        unfit: "Not cleared — referred",
      };
      return {
        outcomeText: labelMap[finalDetermination.result],
        certUrl: finalDetermination.certificateUrl,
        signerLicense: finalDetermination.licenseNumber ?? "licenced clinician",
      };
    }
    return null;
  };

  const bannerInfo = getSignedBannerInfo();

  return (
    <PortalShell
      roleTitle="Clinical review"
      place={clinicianTypeLabel}
      userName={user?.name}
      licenseNumber={user?.licenseNumber}
      isError={meQuery.isError || caseQuery.isError}
      errorMessage={
        caseQuery.error instanceof Error
          ? caseQuery.error.message
          : "Could not load case dossier."
      }
      onRetry={() => {
        void meQuery.refetch();
        void caseQuery.refetch();
      }}
    >
      <Link
        to="/clinical"
        className="inline-flex min-h-[44px] items-center font-semibold no-underline"
      >
        ← All cases
      </Link>

      {bannerInfo && dossier ? (
        <div
          role="status"
          className="mt-2 mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[8px] bg-[var(--fit-bg)] px-5 py-4 text-[var(--fit-fg)]"
        >
          <p className="m-0 min-w-[280px] flex-1">
            <strong>Signed and sent.</strong> {dossier.officer.fullName} ·{" "}
            <span className="font-mono-code">
              {dossier.officer.serviceNumber}
            </span>{" "}
            · {bannerInfo.outcomeText} · signed under{" "}
            <span className="font-mono-code">{bannerInfo.signerLicense}</span>.
          </p>
          <div className="flex flex-wrap gap-2.5">
            {bannerInfo.certUrl ? (
              <a
                href={bannerInfo.certUrl}
                download
                className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-[#1E6B4E] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[#1E6B4E] no-underline whitespace-nowrap hover:bg-[var(--paper)]"
              >
                Download PDF
              </a>
            ) : null}
            <button
              type="button"
              onClick={() =>
                navigate(
                  nextTodoCaseId
                    ? `/clinical/cases/${nextTodoCaseId}`
                    : "/clinical"
                )
              }
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white whitespace-nowrap hover:bg-[var(--action-hover)]"
            >
              {nextTodoCaseId ? "Next case →" : "Back to queue →"}
            </button>
          </div>
        </div>
      ) : null}

      {caseQuery.isLoading || !dossier ? (
        <div className="mt-3 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-8 text-[15px] text-[var(--ink-2)]">
          {caseQuery.isLoading
            ? "Loading clinical dossier..."
            : "Case details unavailable."}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-start gap-6">
          {/* Left main evidence column */}
          <div className="flex min-w-0 flex-[999_1_620px] flex-col gap-4">
            {/* Officer Header Card */}
            <section className="flex flex-wrap items-center gap-5 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-5">
              <button
                type="button"
                aria-label="Enlarge check-in photo"
                onClick={() => setPhotoZoomOpen(true)}
                className="flex h-[120px] w-[120px] shrink-0 cursor-zoom-in items-end justify-center overflow-hidden rounded-[6px] border border-[var(--line)] bg-[#D8D5CE] p-0"
              >
                {dossier.assessment.photoUrl ? (
                  <img
                    src={dossier.assessment.photoUrl}
                    alt={`Check-in photo of ${dossier.officer.fullName}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="h-[82px] w-16 rounded-t-[32px] bg-[#B9B5AC]" />
                )}
              </button>

              <div className="min-w-[240px] flex-1">
                <h1 className="m-0 font-serif-display text-[30px] font-semibold leading-tight">
                  {dossier.officer.fullName}
                </h1>
                <p className="mt-0.5 mb-0 text-[var(--ink-2)]">
                  {dossier.officer.rank} ·{" "}
                  <span className="font-mono-code">
                    {dossier.officer.serviceNumber}
                  </span>{" "}
                  ·{" "}
                  {dossier.officer.assignmentTrack === "field"
                    ? "Field track"
                    : "Desk track"}
                  {dossier.officer.firearmAuthorized
                    ? " · Firearm-authorized"
                    : ""}
                </p>
                <p className="mt-0.5 mb-0 text-[var(--ink-2)]">
                  {dossier.agency.name} · {dossier.center.name} ·{" "}
                  {dossier.assessment.submittedAtWAT ??
                    dossier.assessment.scheduledForWAT}
                </p>
              </div>

              <dl className="m-0 grid w-full flex-none grid-cols-2 gap-px overflow-hidden rounded-[6px] border border-[var(--line)] bg-[var(--line)] sm:grid-cols-4">
                <div className="bg-[var(--surface)] px-3.5 py-3">
                  <dt className="text-[13px] text-[var(--ink-2)]">Priority</dt>
                  <dd
                    className={`mt-0.5 mb-0 font-bold ${tierColor(
                      dossier.evaluation.tier
                    )}`}
                  >
                    {tierLabel(dossier.evaluation.tier)}
                  </dd>
                </div>
                <div className="bg-[var(--surface)] px-3.5 py-3">
                  <dt className="text-[13px] text-[var(--ink-2)]">
                    Strong flags
                  </dt>
                  <dd className="mt-0.5 mb-0 font-bold">
                    {dossier.evaluation.highFlags}
                  </dd>
                </div>
                <div className="bg-[var(--surface)] px-3.5 py-3">
                  <dt className="text-[13px] text-[var(--ink-2)]">
                    Mild flags
                  </dt>
                  <dd className="mt-0.5 mb-0 font-bold">
                    {dossier.evaluation.moderateFlags}
                  </dd>
                </div>
                <div className="bg-[var(--surface)] px-3.5 py-3">
                  <dt className="text-[13px] text-[var(--ink-2)]">
                    Consistency
                  </dt>
                  <dd className="font-mono-code mt-0.5 mb-0 font-bold">
                    {dossier.evaluation.consistencyPct}%
                  </dd>
                </div>
              </dl>
            </section>

            {/* Needs your attention */}
            {dossier.evaluation.needsAttention.length > 0 ? (
              <section className="rounded-[8px] border border-[#B83A2F] bg-[var(--surface)] p-5">
                <h2 className="m-0 text-[18px] font-bold text-[#962F1D]">
                  Needs your attention
                </h2>
                <ul className="mt-2.5 mb-0 flex flex-col gap-1.5 pl-5">
                  {dossier.evaluation.needsAttention.map((item) => (
                    <li key={`${item.questionId}-${item.answer}`}>
                      {item.text}{" "}
                      <span className="text-[var(--ink-2)]">
                        (Q{item.questionId}: {item.answer})
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* Session Video Player */}
            <SessionVideoPlayer
              videoUrl={dossier.assessment.sessionVideoUrl}
              durationSec={dossier.assessment.sessionVideoDurationSec}
              centerName={dossier.center.name}
              timelineEvents={dossier.assessment.timelineEvents}
            />

            {/* Contradictory answers */}
            {dossier.evaluation.contradictoryPairs.length > 0 ? (
              <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-5">
                <h2 className="m-0 text-[18px] font-bold">
                  Answers that contradict each other
                </h2>
                <div className="mt-3 flex flex-col gap-3">
                  {dossier.evaluation.contradictoryPairs.map((pair) => (
                    <div
                      key={pair.pairGroup}
                      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                    >
                      <div className="rounded-[6px] bg-[var(--paper)] p-3.5">
                        <p className="font-mono-code m-0 text-[13px] text-[var(--ink-2)]">
                          Q{pair.questionA.questionId}
                        </p>
                        <p className="mt-1 mb-2 text-[15px]">
                          {pair.questionA.text}
                        </p>
                        <p className="m-0 font-bold">{pair.questionA.answer}</p>
                      </div>
                      <div className="rounded-[6px] bg-[var(--paper)] p-3.5">
                        <p className="font-mono-code m-0 text-[13px] text-[var(--ink-2)]">
                          Q{pair.questionB.questionId}
                        </p>
                        <p className="mt-1 mb-2 text-[15px]">
                          {pair.questionB.text}
                        </p>
                        <p className="m-0 font-bold">{pair.questionB.answer}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Flagged answers */}
            <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-5">
              <h2 className="m-0 text-[18px] font-bold">
                Flagged answers · {dossier.evaluation.flaggedItems.length}
              </h2>
              {dossier.evaluation.flaggedItems.length === 0 ? (
                <p className="mt-2.5 mb-0 text-[15px] text-[var(--ink-2)]">
                  No flagged answers in this session.
                </p>
              ) : (
                <ul className="mt-2.5 mb-0 list-none p-0">
                  {dossier.evaluation.flaggedItems.map((item) => (
                    <li
                      key={item.questionId}
                      className="flex items-start gap-4 border-t border-[var(--line-subtle)] py-3.5"
                    >
                      <span className="font-mono-code w-9 shrink-0 text-[14px] text-[var(--ink-2)]">
                        Q{item.questionId}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="m-0">{item.questionText}</p>
                        <p className="mt-1 mb-0 text-[13px] text-[var(--ink-2)]">
                          {item.domain}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="m-0 font-bold">{item.answer}</p>
                        <span
                          className={`mt-1 inline-block rounded-[4px] px-2 py-0.5 text-[12px] font-bold ${
                            item.riskLevel === "high"
                              ? "bg-[var(--unfit-bg)] text-[var(--unfit-fg)]"
                              : "bg-[var(--review-bg)] text-[var(--review-fg)]"
                          }`}
                        >
                          {item.riskLevel === "high" ? "High" : "Moderate"}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Spoken answers */}
            <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-5">
              <h2 className="m-0 text-[18px] font-bold">Spoken answers</h2>
              {dossier.voiceRecordings.length === 0 ? (
                <p className="mt-2.5 mb-0 text-[15px] text-[var(--ink-2)]">
                  No spoken recordings uploaded for this assessment.
                </p>
              ) : (
                <div className="mt-1.5">
                  {dossier.voiceRecordings.map((rec, idx) => (
                    <div
                      key={rec.id}
                      className="border-t border-[var(--line-subtle)] py-3.5"
                    >
                      <p className="mt-0 mb-2 text-[14px]">
                        <span className="font-mono-code text-[var(--ink-2)]">
                          {idx + 1}/{dossier.voiceRecordings.length}
                        </span>{" "}
                        · {rec.promptTextEn}
                      </p>
                      {rec.promptTextOfficerLang &&
                      rec.promptTextOfficerLang !== rec.promptTextEn ? (
                        <p className="mt-0 mb-2 text-[13px] text-[var(--ink-2)]">
                          Officer prompt ({dossier.assessment.language}):{" "}
                          {rec.promptTextOfficerLang}
                        </p>
                      ) : null}
                      <VoicePlayer
                        src={rec.url}
                        label={`recording ${idx + 1}/${dossier.voiceRecordings.length}`}
                        durationLabel={formatDurationClock(rec.durationSec)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* All 20 answers, by domain */}
            <details className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]">
              <summary className="px-5 py-[18px] font-bold">
                All {dossier.evaluation.scoredAnswers.length} answers, by domain
              </summary>
              <div className="flex flex-col gap-4 border-t border-[var(--line-subtle)] px-5 py-4">
                {groupedByDomain.map(([domain, items]) => (
                  <div key={domain}>
                    <h3 className="m-0 text-[14px] font-bold tracking-[0.03em] text-[var(--ink-2)] uppercase">
                      {domain}
                    </h3>
                    <ul className="mt-1.5 mb-0 list-none p-0">
                      {items.map((ans) => (
                        <li
                          key={ans.questionId}
                          className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--line-subtle)] py-2.5 text-[14px] first:border-t-0"
                        >
                          <div className="min-w-[220px] flex-1">
                            <span className="font-mono-code mr-2 text-[var(--ink-2)]">
                              Q{ans.questionId}
                            </span>
                            <span>{ans.questionText}</span>
                          </div>
                          <div className="max-w-md text-right font-semibold text-[var(--ink)]">
                            {ans.questionType === "text" ? (
                              <span className="block rounded-[4px] bg-[var(--paper)] px-2.5 py-1.5 text-left font-normal">
                                {ans.answer || "—"}
                              </span>
                            ) : (
                              ans.answer
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </details>
          </div>

          {/* Right sticky Decision card */}
          <aside
            aria-label="Your decision"
            className="flex flex-[1_1_360px] flex-col gap-4 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-6 lg:sticky lg:top-6"
          >
            <div>
              <p className="m-0 text-[13px] font-semibold tracking-[0.05em] text-[var(--ink-2)] uppercase">
                Your decision
              </p>
              <p className="mt-1 mb-0 text-[14px] text-[var(--ink-2)]">
                {user?.name} · {clinicianTypeLabel} ·{" "}
                <span className="font-mono-code">
                  {user?.licenseNumber ?? "Pending licence"}
                </span>
              </p>
            </div>

            {isAlreadyReviewed && finalDetermination ? (
              <div className="flex flex-col gap-3 rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-4 text-[14px]">
                <p className="m-0 font-bold text-[var(--ink)]">
                  Signed determination:{" "}
                  {finalDetermination.result === "fit"
                    ? "Fit for duty"
                    : finalDetermination.result === "fit_monitoring"
                      ? "Fit (Monitoring)"
                      : "Not cleared — referred"}
                </p>
                {finalDetermination.referralPathway ? (
                  <p className="m-0 text-[var(--ink-2)]">
                    Referral: {finalDetermination.referralPathway}
                  </p>
                ) : null}
                <p className="m-0 whitespace-pre-wrap text-[var(--ink)]">
                  {finalDetermination.notes}
                </p>
                <p className="m-0 text-[13px] text-[var(--ink-2)]">
                  Signed by {finalDetermination.clinicianName} (
                  <span className="font-mono-code">
                    {finalDetermination.licenseNumber}
                  </span>
                  ) on {finalDetermination.signedAtWAT}.
                </p>
              </div>
            ) : (
              <>
                {formError ? (
                  <div
                    role="alert"
                    className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
                  >
                    {formError}
                  </div>
                ) : null}

                {draftSavedAt ? (
                  <div
                    role="status"
                    className="rounded-[6px] bg-[var(--action-tint)] px-3.5 py-2 text-[13px] font-medium text-[#1F3473]"
                  >
                    Draft saved.
                  </div>
                ) : null}

                <div
                  role="radiogroup"
                  aria-label="Determination"
                  className="flex flex-col gap-2"
                >
                  {DETERMINATION_CARDS.map((opt) => {
                    const isFitDisabled =
                      opt.value === "fit" && !dossier.policy.canSignFit;
                    const isChecked = selectedResult === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={isChecked}
                        disabled={isFitDisabled || Boolean(signedReceipt)}
                        onClick={() => {
                          setSelectedResult(opt.value);
                          setFormError(null);
                        }}
                        className={`cursor-pointer rounded-[6px] px-3.5 py-3 text-left text-[15px] text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-55 ${
                          isChecked
                            ? "border-2 border-[var(--action)] bg-[var(--action-tint)]"
                            : "border border-[var(--field-border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"
                        }`}
                      >
                        <span className="block text-[16px] font-bold">
                          {opt.label}
                        </span>
                        <span className="block text-[14px] text-[var(--ink-2)]">
                          {isFitDisabled
                            ? "Requires an MDCN-registered Psychiatrist under current clinical policy."
                            : opt.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {showOverrideWarning ? (
                  <div
                    role="alert"
                    className="rounded-[6px] border border-[var(--review-border)] bg-[var(--review-bg)] px-3.5 py-3 text-[14px] text-[#5C3B05]"
                  >
                    <p className="m-0">
                      <strong>
                        You&apos;re clearing{" "}
                        {dossier.evaluation.tier === "URGENT"
                          ? "an urgent"
                          : "a flagged"}{" "}
                        case with {dossier.evaluation.highFlags} strong{" "}
                        {dossier.evaluation.highFlags === 1 ? "flag" : "flags"}
                        {dossier.evaluation.moderateFlags > 0
                          ? ` and ${dossier.evaluation.moderateFlags} mild`
                          : ""}
                        .
                      </strong>{" "}
                      Write your clinical reasons below; they go into the audit
                      record.
                    </p>
                    <label className="mt-2.5 flex flex-col gap-1 text-[13px] font-semibold">
                      Override justification (min 20 characters)
                      <textarea
                        rows={3}
                        value={overrideJustification}
                        disabled={Boolean(signedReceipt)}
                        onChange={(e) =>
                          setOverrideJustification(e.target.value)
                        }
                        placeholder="Document clinical basis for clearing despite psychometric flags..."
                        className="w-full resize-y rounded-[6px] border border-[var(--review-border)] bg-[var(--surface)] p-2.5 text-[14px] font-normal text-[var(--ink)]"
                      />
                    </label>
                  </div>
                ) : null}

                {selectedResult !== "fit" ? (
                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Refer for
                    <select
                      value={referralPathway}
                      disabled={Boolean(signedReceipt)}
                      onChange={(e) =>
                        setReferralPathway(
                          e.target.value as ReferralPathwayOption
                        )
                      }
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    >
                      {REFERRAL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                  <span>
                    Clinical notes{" "}
                    <span className="font-normal text-[var(--ink-2)]">
                      {showOverrideWarning
                        ? "(required — you are overriding flags)"
                        : "(required)"}
                    </span>
                  </span>
                  <textarea
                    rows={5}
                    value={notes}
                    disabled={Boolean(signedReceipt)}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Enter clinical observations, interview context, and follow-up plan..."
                    className="w-full resize-y rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] p-3 text-[15px] leading-normal font-normal text-[var(--ink)]"
                  />
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-[14px]">
                  <input
                    type="checkbox"
                    checked={attested}
                    disabled={Boolean(signedReceipt)}
                    onChange={(e) => setAttested(e.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--action)]"
                  />
                  <span>
                    I reviewed this case personally and sign this decision under
                    my licence. It can&apos;t be edited after signing.
                  </span>
                </label>

                <button
                  type="button"
                  disabled={
                    signMutation.isPending || Boolean(signedReceipt)
                  }
                  onClick={handleOpenSignConfirm}
                  className="inline-flex min-h-[52px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Sign: {selectedCardMeta.signedLabel}
                </button>

                <button
                  type="button"
                  disabled={
                    draftMutation.isPending || Boolean(signedReceipt)
                  }
                  onClick={handleSaveDraft}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {draftMutation.isPending ? "Saving..." : "Save draft"}
                </button>
              </>
            )}

            <p className="m-0 text-[13px] text-[var(--ink-2)]">
              The agency sees only the outcome. A &ldquo;not cleared&rdquo;
              result opens a confidential referral, not a disciplinary case.
            </p>
          </aside>
        </div>
      )}

      {dossier ? (
        <>
          <PhotoZoomModal
            open={photoZoomOpen}
            photoUrl={dossier.assessment.photoUrl}
            officerName={dossier.officer.fullName}
            serviceNumber={dossier.officer.serviceNumber}
            checkedInAtWAT={dossier.assessment.checkedInAtWAT}
            onClose={() => setPhotoZoomOpen(false)}
          />

          <ConfirmModal
            open={confirmSignOpen}
            title={`Sign: ${selectedCardMeta.signedLabel}`}
            description={`You are signing this clinical determination for ${dossier.officer.fullName} (${dossier.officer.serviceNumber}) under licence ${user?.licenseNumber ?? "on file"}. Final determinations cannot be edited after signing.`}
            confirmLabel={`Sign ${selectedCardMeta.signedLabel}`}
            tone={selectedResult === "unfit" ? "danger" : "primary"}
            isLoading={signMutation.isPending}
            onConfirm={handleConfirmSign}
            onCancel={() => {
              if (!signMutation.isPending) setConfirmSignOpen(false);
            }}
          />
        </>
      ) : null}
    </PortalShell>
  );
}
