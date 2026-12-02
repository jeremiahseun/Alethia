import {
  formatCompactDayTimeWAT,
  formatShortWeekdayDateWAT,
  formatTimeWAT,
  registerStationRequestSchema,
  resolveAlertRequestSchema,
} from "@alethia/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { ConfirmModal } from "../../components/ConfirmModal";
import { PortalShell } from "../../components/PortalShell";
import { StatusPill, type StatusPillVariant } from "../../components/StatusPill";
import { ApiError } from "../../services/http";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath } from "../auth/authApi";
import {
  checkInOfficer,
  fetchProctorDashboard,
  type ProctorAlertItem,
  type ProctorQueueItem,
  regenerateOfficerPin,
  registerStation,
  resolveProctorAlert,
  revokeStation,
} from "./proctorApi";

interface IssuedPinRecord {
  pin: string;
  pinExpiresAt: string;
}

function formatPinSpaced(pin: string): string {
  const digits = pin.replace(/\s+/g, "");
  if (digits.length === 6) {
    return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  }
  return pin;
}

function formatPinSpoken(pin: string): string {
  return `PIN ${pin.replace(/\s+/g, "").split("").join(" ")}`;
}

function formatCountdown(expiresAtIso: string | null, nowMs: number): string {
  if (!expiresAtIso) return "—";
  const target = new Date(expiresAtIso).getTime();
  if (!Number.isFinite(target)) return "—";
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatMinutesSince(iso: string | null, nowMs: number): string | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return null;
  const mins = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  return `${mins} min`;
}

export function ProctorPage(): React.JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setUser = useAuthStore((s) => s.setUser);
  const clearUser = useAuthStore((s) => s.clearUser);
  const storedUser = useAuthStore((s) => s.user);

  const [view, setView] = useState<"today" | "missed">("today");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [issuedPins, setIssuedPins] = useState<Record<string, IssuedPinRecord>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionError, setActionError] = useState<string | null>(null);

  // Modals
  const [resolveTarget, setResolveTarget] = useState<ProctorAlertItem | null>(null);
  const [resolveNotes, setResolveNotes] = useState("");
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [setupStationOpen, setSetupStationOpen] = useState(false);
  const [stationLabel, setStationLabel] = useState("WS-01");
  const [stationError, setStationError] = useState<string | null>(null);

  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeStationId, setRevokeStationId] = useState("");
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: fetchCurrentUser,
    retry: false,
  });

  useEffect(() => {
    const u = meQuery.data?.user;
    if (!u) return;
    setUser(u);
    if (u.mfaEnabled && !u.mfaVerified) {
      navigate("/auth", { replace: true });
      return;
    }
    if (u.role !== "proctor") {
      navigate(roleHomePath(u.role), { replace: true });
    }
  }, [meQuery.data, navigate, setUser]);

  const user = meQuery.data?.user ?? storedUser;
  const isProctorUser = user?.role === "proctor";

  const todayQuery = useQuery({
    queryKey: ["proctor", "dashboard", "today"],
    queryFn: () => fetchProctorDashboard("today"),
    enabled: isProctorUser,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });

  const missedQuery = useQuery({
    queryKey: ["proctor", "dashboard", "missed"],
    queryFn: () => fetchProctorDashboard("missed"),
    enabled: isProctorUser,
    refetchInterval: 10000,
    refetchIntervalInBackground: false,
  });

  // Live 1-second clock for PIN countdowns & elapsed times
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const checkInMutation = useMutation({
    mutationFn: checkInOfficer,
    onSuccess: (res) => {
      setActionError(null);
      setIssuedPins((prev) => ({
        ...prev,
        [res.assessmentId]: { pin: res.pin, pinExpiresAt: res.pinExpiresAt },
      }));
      setExpandedId(res.assessmentId);
      void queryClient.invalidateQueries({ queryKey: ["proctor", "dashboard"] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiError ? err.message : "Could not check in officer."
      );
    },
  });

  const regenPinMutation = useMutation({
    mutationFn: regenerateOfficerPin,
    onSuccess: (res) => {
      setActionError(null);
      setIssuedPins((prev) => ({
        ...prev,
        [res.assessmentId]: { pin: res.pin, pinExpiresAt: res.pinExpiresAt },
      }));
      void queryClient.invalidateQueries({ queryKey: ["proctor", "dashboard"] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiError ? err.message : "Could not generate a new PIN."
      );
    },
  });

  const resolveAlertMutation = useMutation({
    mutationFn: ({ assessmentId, notes }: { assessmentId: string; notes: string }) =>
      resolveProctorAlert(assessmentId, notes),
    onSuccess: () => {
      setResolveTarget(null);
      setResolveNotes("");
      setResolveError(null);
      void queryClient.invalidateQueries({ queryKey: ["proctor", "dashboard"] });
    },
    onError: (err) => {
      setResolveError(
        err instanceof ApiError ? err.message : "Could not resolve alert."
      );
    },
  });

  const registerStationMutation = useMutation({
    mutationFn: registerStation,
    onSuccess: () => {
      setSetupStationOpen(false);
      setStationError(null);
      clearUser();
      queryClient.clear();
      navigate("/officer-station", { replace: true });
    },
    onError: (err) => {
      setStationError(
        err instanceof ApiError ? err.message : "Could not register this PC."
      );
    },
  });

  const revokeStationMutation = useMutation({
    mutationFn: revokeStation,
    onSuccess: () => {
      setRevokeModalOpen(false);
      setRevokeStationId("");
      setRevokeError(null);
      void queryClient.invalidateQueries({ queryKey: ["proctor", "dashboard"] });
    },
    onError: (err) => {
      setRevokeError(
        err instanceof ApiError ? err.message : "Could not remove station."
      );
    },
  });

  const dashboard = todayQuery.data ?? missedQuery.data;
  const todayList = todayQuery.data?.queue ?? [];
  const missedList = missedQuery.data?.queue ?? [];
  const alerts = dashboard?.alerts ?? [];
  const workstations = dashboard?.workstations ?? [];
  const liveProgress = dashboard?.liveProgress ?? [];

  const liveByAssessmentId = useMemo(
    () => new Map(liveProgress.map((lp) => [lp.assessmentId, lp])),
    [liveProgress]
  );

  const alertByAssessmentId = useMemo(
    () => new Map(alerts.map((a) => [a.assessmentId, a])),
    [alerts]
  );

  const displayedQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length > 0) {
      // Search across all days (Today + Missed)
      const combined = [...todayList, ...missedList];
      const seen = new Set<string>();
      return combined.filter((item) => {
        if (seen.has(item.assessmentId)) return false;
        seen.add(item.assessmentId);
        const hay = `${item.officerName} ${item.serviceNumber} ${item.rank} ${item.agencyName}`.toLowerCase();
        return hay.includes(q);
      });
    }
    return view === "today" ? todayList : missedList;
  }, [search, todayList, missedList, view]);

  const hallStats = useMemo(() => {
    const total = workstations.length;
    const online = workstations.filter((w) => w.online).length;
    const testing = workstations.filter((w) => Boolean(w.activeAssessmentId)).length;
    const free = workstations.filter((w) => w.online && !w.activeAssessmentId).length;
    return { total, online, testing, free };
  }, [workstations]);

  const todayDateLabel = useMemo(() => formatShortWeekdayDateWAT(new Date()), []);

  const getRowPill = (
    item: ProctorQueueItem,
    isMissedView: boolean
  ): { variant: StatusPillVariant; label: string } => {
    if (item.hasAlert) {
      return {
        variant: "review",
        label: item.workstationLabel ? `At ${item.workstationLabel}` : "Needs help",
      };
    }
    if (item.status === "submitted" || item.status === "reviewed") {
      return { variant: "fit", label: "Submitted" };
    }
    if (item.workstationLabel && item.status === "in_progress") {
      return { variant: "neutral", label: `At ${item.workstationLabel}` };
    }
    if (item.status === "checked_in") {
      return {
        variant: "info",
        label: item.workstationLabel ? `At ${item.workstationLabel}` : "PIN given",
      };
    }
    if (isMissedView) {
      return { variant: "unfit", label: "Missed" };
    }
    return { variant: "neutral", label: "Expected" };
  };

  const hasError = meQuery.isError || todayQuery.isError || missedQuery.isError;
  const errorMsg =
    todayQuery.error instanceof Error
      ? todayQuery.error.message
      : missedQuery.error instanceof Error
        ? missedQuery.error.message
        : "Could not reach the server. Hall status may be out of date.";

  const handleConfirmResolve = (): void => {
    if (!resolveTarget) return;
    const parsed = resolveAlertRequestSchema.safeParse({
      assessmentId: resolveTarget.assessmentId,
      notes: resolveNotes,
    });
    if (!parsed.success) {
      setResolveError(parsed.error.issues[0]?.message ?? "Enter a verification note.");
      return;
    }
    resolveAlertMutation.mutate(parsed.data);
  };

  const handleConfirmRegisterStation = (): void => {
    const parsed = registerStationRequestSchema.safeParse({ label: stationLabel });
    if (!parsed.success) {
      setStationError(
        parsed.error.issues[0]?.message ?? "Enter a valid station label (e.g. WS-01)."
      );
      return;
    }
    registerStationMutation.mutate(parsed.data.label);
  };

  const handleConfirmRevokeStation = (): void => {
    if (!revokeStationId) {
      setRevokeError("Select a workstation to remove.");
      return;
    }
    revokeStationMutation.mutate(revokeStationId);
  };

  return (
    <PortalShell
      roleTitle="Invigilator"
      place={dashboard?.center.name ?? user?.place}
      userName={user?.name}
      isError={hasError}
      errorMessage={errorMsg}
      onRetry={() => {
        void meQuery.refetch();
        void todayQuery.refetch();
        void missedQuery.refetch();
      }}
    >
      {alerts.map((alert) => {
        const wsName = alert.workstationLabel ?? "A station";
        const timeStr = alert.alertCreatedAt
          ? `${formatTimeWAT(alert.alertCreatedAt)} WAT.`
          : "";
        return (
          <div
            key={alert.assessmentId}
            role="alert"
            className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[8px] border border-[var(--review-border)] bg-[var(--review-bg)] px-[18px] py-3.5"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#7A4F08"
              strokeWidth="2"
              aria-hidden="true"
              className="shrink-0"
            >
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
            <p className="m-0 min-w-[260px] flex-1 text-[#5C3B05]">
              <strong>{wsName} needs you.</strong> The officer checked in as{" "}
              {alert.officerName} ({alert.serviceNumber}) reports:{" "}
              {alert.alertText ?? "assistance requested"} {timeStr}
            </p>
            <button
              type="button"
              onClick={() => {
                setResolveTarget(alert);
                setResolveNotes("");
                setResolveError(null);
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--ink)] px-[18px] text-[15px] font-semibold text-white whitespace-nowrap hover:opacity-90"
            >
              {alert.workstationLabel
                ? `Go to ${alert.workstationLabel} and resolve`
                : "Resolve alert"}
            </button>
          </div>
        );
      })}

      {actionError ? (
        <div
          role="alert"
          className="mb-5 rounded-[8px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-4 py-3 text-[14px] text-[var(--unfit-fg)]"
        >
          {actionError}
        </div>
      ) : null}

      <div className="flex flex-wrap items-start gap-6">
        <section
          aria-label="Officers"
          className="flex min-w-[300px] flex-1 basis-[380px] flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="m-0 font-serif-display text-[30px] font-semibold leading-tight">
              Officers
            </h1>

            <div
              role="tablist"
              aria-label="Which list"
              className="flex overflow-hidden rounded-[6px] border border-[var(--field-border)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={view === "today"}
                onClick={() => {
                  setView("today");
                  setExpandedId(null);
                }}
                className={`min-h-[40px] cursor-pointer border-0 px-3.5 text-[14px] font-semibold ${
                  view === "today"
                    ? "bg-[var(--ink)] text-white"
                    : "bg-[var(--surface)] text-[var(--ink)]"
                }`}
              >
                Today · {todayList.length}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "missed"}
                onClick={() => {
                  setView("missed");
                  setExpandedId(null);
                }}
                className={`min-h-[40px] cursor-pointer border-0 border-l border-[var(--field-border)] px-3.5 text-[14px] font-semibold ${
                  view === "missed"
                    ? "bg-[var(--ink)] text-white"
                    : "bg-[var(--surface)] text-[var(--ink)]"
                }`}
              >
                Missed · {missedList.length}
              </button>
            </div>
          </div>

          <label className="block">
            <span className="sr-only">Find an officer</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find by name or service no. — searches all days"
              className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[16px] text-[var(--ink)]"
            />
          </label>

          <p className="m-0 text-[14px] text-[var(--ink-2)]">
            {search.trim().length > 0
              ? `Showing matches across Today and Missed (${displayedQueue.length} found).`
              : view === "today"
                ? `${todayDateLabel} · WAT. Tap a name to check them in or see their PIN.`
                : "Booked here in the last 14 days but never arrived. After 14 days the agency has to rebook."}
          </p>

          <ul className="m-0 list-none overflow-hidden rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-0">
            {todayQuery.isLoading && !dashboard ? (
              <li className="px-4 py-6 text-center text-[15px] text-[var(--ink-2)]">
                Loading today&apos;s queue...
              </li>
            ) : displayedQueue.length === 0 ? (
              <li className="px-4 py-6 text-center text-[15px] text-[var(--ink-2)]">
                {search.trim().length > 0
                  ? "No officers match that search across any day."
                  : view === "today"
                    ? "No officers scheduled or active today."
                    : "No missed appointments in the last 14 days."}
              </li>
            ) : (
              displayedQueue.map((item, idx) => {
                const isOpen = expandedId === item.assessmentId;
                const isMissedRow =
                  item.status === "scheduled" &&
                  missedList.some((m) => m.assessmentId === item.assessmentId);
                const pill = getRowPill(item, isMissedRow);
                const issuedPin = issuedPins[item.assessmentId];
                const live = liveByAssessmentId.get(item.assessmentId);
                const whenLabel = isMissedRow
                  ? formatCompactDayTimeWAT(item.scheduledFor).replace(", ", "\n")
                  : formatTimeWAT(item.scheduledFor);

                const showPinPanel =
                  item.status === "checked_in" && !item.workstationLabel;
                const needsCheckIn = item.status === "scheduled";
                const atStation =
                  Boolean(item.workstationLabel) ||
                  item.status === "in_progress" ||
                  item.status === "submitted" ||
                  item.status === "reviewed";

                return (
                  <li
                    key={item.assessmentId}
                    className={idx > 0 ? "border-t border-[var(--line-subtle)]" : ""}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedId(isOpen ? null : item.assessmentId)
                      }
                      className={`flex w-full cursor-pointer items-center gap-3 border-0 px-4 py-3.5 text-left text-[16px] text-[var(--ink)] ${
                        isOpen ? "bg-[#F1F3FA]" : "bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"
                      }`}
                    >
                      <span className="font-mono-code w-16 shrink-0 text-[14px] whitespace-pre-line text-[var(--ink-2)]">
                        {whenLabel}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">
                          {item.officerName}
                        </span>
                        <span className="font-mono-code block text-[13px] text-[var(--ink-2)]">
                          {item.serviceNumber}
                        </span>
                      </span>
                      <StatusPill variant={pill.variant} label={pill.label} />
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#4D5257"
                        strokeWidth="2"
                        aria-hidden="true"
                        className={`shrink-0 transition-transform ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </button>

                    {isOpen ? (
                      <div className="bg-[#F1F3FA]/40 px-4 pt-1 pb-[18px] pl-[92px]">
                        {needsCheckIn ? (
                          <div>
                            <p className="mt-0 mb-1 text-[15px]">
                              {isMissedRow
                                ? `Missed ${item.scheduledForWAT}. Still open: you can check them in today.`
                                : `Booked for ${item.scheduledForWAT}.`}
                            </p>
                            <p className="mt-0 mb-3.5 text-[15px] text-[var(--ink-2)]">
                              Check their ID card shows{" "}
                              <span className="font-mono-code text-[var(--ink)]">
                                {item.serviceNumber}
                              </span>{" "}
                              before you continue.
                            </p>
                            <button
                              type="button"
                              disabled={checkInMutation.isPending}
                              onClick={() =>
                                checkInMutation.mutate(item.assessmentId)
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {checkInMutation.isPending
                                ? "Checking in..."
                                : "ID checked — check in"}
                            </button>
                          </div>
                        ) : showPinPanel ? (
                          <div>
                            <p className="m-0 text-[13px] font-semibold tracking-[0.05em] text-[var(--ink-2)] uppercase">
                              Check-in PIN
                            </p>
                            {issuedPin ? (
                              <>
                                <p
                                  aria-label={formatPinSpoken(issuedPin.pin)}
                                  className="font-mono-code mt-2 mb-1 text-[44px] leading-none font-medium tracking-[0.08em] text-[var(--ink)] sm:text-[48px]"
                                >
                                  {formatPinSpaced(issuedPin.pin)}
                                </p>
                                <p className="m-0 text-[14px] text-[var(--ink-2)]">
                                  Read it to the officer or write it on a slip.
                                  Expires in{" "}
                                  <span className="font-mono-code text-[var(--ink)]">
                                    {formatCountdown(
                                      issuedPin.pinExpiresAt,
                                      nowMs
                                    )}
                                  </span>
                                  .
                                </p>
                              </>
                            ) : (
                              <p className="mt-2 mb-0 text-[14px] text-[var(--ink-2)]">
                                Checked in at {item.checkedInAtWAT ?? "desk"}.
                                PIN already issued; expires in{" "}
                                <span className="font-mono-code text-[var(--ink)]">
                                  {formatCountdown(item.pinExpiresAt, nowMs)}
                                </span>
                                . Use New PIN if the officer needs another slip.
                              </p>
                            )}

                            <div className="mt-3.5 flex flex-wrap gap-2.5">
                              <button
                                type="button"
                                onClick={() => setExpandedId(null)}
                                className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)]"
                              >
                                Handed over
                              </button>
                              <button
                                type="button"
                                disabled={regenPinMutation.isPending}
                                onClick={() =>
                                  regenPinMutation.mutate(item.assessmentId)
                                }
                                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {regenPinMutation.isPending
                                  ? "Generating..."
                                  : "New PIN"}
                              </button>
                            </div>
                          </div>
                        ) : atStation ? (
                          <p className="m-0 text-[15px] text-[var(--ink-2)]">
                            {item.hasAlert
                              ? `Paused at ${item.workstationLabel ?? "station"}: ${
                                  alertByAssessmentId.get(item.assessmentId)
                                    ?.alertText ?? "needs assistance"
                                }. See the alert above.`
                              : item.status === "submitted" ||
                                  item.status === "reviewed"
                                ? "Assessment submitted and sent to clinical review."
                                : live
                                  ? `Answering question ${live.answeredCount} of ${live.totalQuestions}.${
                                      live.startedAtWAT
                                        ? ` Started ${live.startedAtWAT}.`
                                        : ""
                                    }`
                                  : `Assigned to ${item.workstationLabel ?? "workstation"}.`}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })
            )}
          </ul>
        </section>

        <section
          aria-label="Hall"
          className="flex min-w-0 flex-[2_1_560px] flex-col gap-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="m-0 font-serif-display text-[30px] font-semibold leading-tight">
              Hall
            </h2>
            <span className="text-[14px] text-[var(--ink-2)]">
              {hallStats.online} of {hallStats.total} stations online ·{" "}
              {hallStats.testing} testing · {hallStats.free} free
            </span>
          </div>

          {workstations.length === 0 ? (
            <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-6 text-[15px] text-[var(--ink-2)]">
              No workstations registered at this centre yet. Open Manage stations
              below on a hall PC to register one.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {workstations.map((ws) => {
                const live = ws.activeAssessmentId
                  ? liveByAssessmentId.get(ws.activeAssessmentId)
                  : undefined;
                const activeAlert = ws.activeAssessmentId
                  ? alertByAssessmentId.get(ws.activeAssessmentId)
                  : undefined;

                const isPaused = Boolean(activeAlert);
                const statusDotColor = isPaused
                  ? "#7A4F08"
                  : ws.online
                    ? "#1E6B4E"
                    : "#9A9C9E";
                const statusText = isPaused
                  ? "Paused"
                  : ws.online
                    ? "Online"
                    : "Offline";

                const progressPct = live
                  ? Math.min(
                      100,
                      Math.round((live.answeredCount / live.totalQuestions) * 100)
                    )
                  : 0;
                const elapsedLabel = formatMinutesSince(ws.lastSeenAt, nowMs);

                return (
                  <article
                    key={ws.id}
                    className={`flex min-h-[150px] flex-col rounded-[8px] bg-[var(--surface)] p-4 ${
                      isPaused
                        ? "border-2 border-[var(--review-border)]"
                        : "border border-[var(--line)]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-code font-medium text-[var(--ink)]">
                        {ws.label}
                      </span>
                      <span className="flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: statusDotColor }}
                        />
                        {statusText}
                      </span>
                    </div>

                    {isPaused && activeAlert ? (
                      <>
                        <p className="mt-2.5 mb-0 font-bold text-[var(--ink)]">
                          {activeAlert.officerName}
                        </p>
                        <p className="mt-0.5 mb-0 text-[14px] font-semibold text-[#7A4F08]">
                          {activeAlert.alertText ?? "Needs invigilator check"}
                        </p>
                        <p className="mt-auto mb-0 pt-2 text-[13px] text-[var(--ink-2)]">
                          {ws.step ?? "At identity check"}
                          {activeAlert.alertCreatedAtWAT
                            ? ` · ${activeAlert.alertCreatedAtWAT}`
                            : ""}
                        </p>
                      </>
                    ) : ws.activeOfficerName ? (
                      <>
                        <p className="mt-2.5 mb-0 font-bold text-[var(--ink)]">
                          {ws.activeOfficerName}
                        </p>
                        <p className="mt-0.5 mb-0 text-[14px] text-[var(--ink-2)]">
                          {live
                            ? `Question ${live.answeredCount} of ${live.totalQuestions}`
                            : ws.activeStatus === "checked_in"
                              ? "Checked in · at identity check"
                              : "In session"}
                        </p>
                        {live ? (
                          <div
                            aria-hidden="true"
                            className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--line-subtle)]"
                          >
                            <div
                              className="h-full bg-[var(--action)] transition-[width] duration-300"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        ) : null}
                        <p className="mt-auto mb-0 pt-2 text-[13px] text-[var(--ink-2)]">
                          {live?.startedAtWAT
                            ? `Started ${live.startedAtWAT}`
                            : ws.step ?? "Active"}
                        </p>
                      </>
                    ) : ws.online ? (
                      <>
                        <p className="mt-2.5 mb-0 text-[14px] text-[var(--ink-2)]">
                          Ready for next officer
                        </p>
                        <p className="mt-auto mb-0 pt-2 text-[13px] text-[var(--ink-2)]">
                          {elapsedLabel
                            ? `Heartbeat ${elapsedLabel} ago`
                            : "Connected"}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="mt-2.5 mb-0 text-[14px] text-[var(--ink-2)]">
                          {ws.lastSeenAt
                            ? `No signal (${elapsedLabel ?? "offline"})`
                            : "Station not connected"}
                        </p>
                        <p className="mt-auto mb-0 pt-2 text-[13px] text-[var(--ink-2)]">
                          Check power and network cable
                        </p>
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <details className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]">
            <summary className="px-[18px] py-4 font-semibold">
              Manage stations
            </summary>
            <div className="flex flex-col gap-3 px-[18px] pb-[18px] text-[15px]">
              <p className="m-0 text-[var(--ink-2)]">
                To add a hall PC, sign in on{" "}
                <strong className="text-[var(--ink)]">that PC</strong> and choose
                &ldquo;Set up this PC as a station&rdquo;. It signs you out and
                locks the browser to the assessment. Never do this on your own
                desk laptop.
              </p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setStationLabel(`WS-0${workstations.length + 1}`);
                    setStationError(null);
                    setSetupStationOpen(true);
                  }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] whitespace-nowrap hover:bg-[var(--paper)]"
                >
                  Set up this PC as a station…
                </button>
                <button
                  type="button"
                  disabled={workstations.length === 0}
                  onClick={() => {
                    setRevokeStationId(workstations[0]?.id ?? "");
                    setRevokeError(null);
                    setRevokeModalOpen(true);
                  }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[#962F1D] whitespace-nowrap hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Remove a station…
                </button>
              </div>
            </div>
          </details>
        </section>
      </div>

      {/* Resolve Alert Modal */}
      <ConfirmModal
        open={Boolean(resolveTarget)}
        title={`Resolve alert${
          resolveTarget?.workstationLabel
            ? ` · ${resolveTarget.workstationLabel}`
            : ""
        }`}
        description={
          resolveTarget
            ? `Record what you verified with ${resolveTarget.officerName} (${resolveTarget.serviceNumber}) before resuming or resetting their session.`
            : ""
        }
        confirmLabel="Mark resolved"
        isLoading={resolveAlertMutation.isPending}
        onConfirm={handleConfirmResolve}
        onCancel={() => {
          if (!resolveAlertMutation.isPending) {
            setResolveTarget(null);
          }
        }}
      >
        <div className="flex flex-col gap-2">
          {resolveError ? (
            <p role="alert" className="m-0 text-[13px] text-[var(--unfit-fg)]">
              {resolveError}
            </p>
          ) : null}
          <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
            Verification note
            <textarea
              rows={3}
              value={resolveNotes}
              onChange={(e) => setResolveNotes(e.target.value)}
              placeholder="e.g. Verified physical ID card; officer seated at correct station WS-02."
              className="w-full resize-y rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] p-2.5 text-[14px] font-normal text-[var(--ink)]"
            />
          </label>
        </div>
      </ConfirmModal>

      {/* Set up this PC as a station Modal */}
      <ConfirmModal
        open={setupStationOpen}
        title="Set up this PC as a station"
        description="This immediately signs you out as invigilator and locks this browser to the officer assessment kiosk. Only do this on a hall workstation PC."
        confirmLabel="Sign out & lock station"
        tone="danger"
        isLoading={registerStationMutation.isPending}
        onConfirm={handleConfirmRegisterStation}
        onCancel={() => {
          if (!registerStationMutation.isPending) {
            setSetupStationOpen(false);
          }
        }}
      >
        <div className="flex flex-col gap-2">
          {stationError ? (
            <p role="alert" className="m-0 text-[13px] text-[var(--unfit-fg)]">
              {stationError}
            </p>
          ) : null}
          <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
            Station label
            <input
              type="text"
              value={stationLabel}
              onChange={(e) => setStationLabel(e.target.value.toUpperCase())}
              placeholder="WS-01"
              className="font-mono-code h-11 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal uppercase text-[var(--ink)]"
            />
          </label>
        </div>
      </ConfirmModal>

      {/* Remove a station Modal */}
      <ConfirmModal
        open={revokeModalOpen}
        title="Remove a station"
        description="Revoking a station immediately invalidates its kiosk token so it can no longer run assessments until re-registered."
        confirmLabel="Remove station"
        tone="danger"
        isLoading={revokeStationMutation.isPending}
        onConfirm={handleConfirmRevokeStation}
        onCancel={() => {
          if (!revokeStationMutation.isPending) {
            setRevokeModalOpen(false);
          }
        }}
      >
        <div className="flex flex-col gap-2">
          {revokeError ? (
            <p role="alert" className="m-0 text-[13px] text-[var(--unfit-fg)]">
              {revokeError}
            </p>
          ) : null}
          <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
            Workstation
            <select
              value={revokeStationId}
              onChange={(e) => setRevokeStationId(e.target.value)}
              className="h-11 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
            >
              {workstations.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.label} ({ws.online ? "Online" : "Offline"})
                </option>
              ))}
            </select>
          </label>
        </div>
      </ConfirmModal>
    </PortalShell>
  );
}
