import { formatElapsedDuration, type PriorityTier } from "@alethia/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PortalShell } from "../../components/PortalShell";
import { StatusPill, type StatusPillVariant } from "../../components/StatusPill";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath } from "../auth/authApi";
import {
  type ClinicalPriorityFilter,
  type ClinicalQueueItem,
  fetchClinicalQueue,
} from "./clinicalApi";

const PRIORITY_PILLS: Array<{ id: ClinicalPriorityFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "URGENT", label: "Urgent" },
  { id: "ELEVATED", label: "Elevated" },
  { id: "ROUTINE", label: "Routine" },
];

function tierToVariant(tier: PriorityTier): StatusPillVariant {
  switch (tier) {
    case "URGENT":
      return "urgent";
    case "ELEVATED":
      return "elevated";
    case "ROUTINE":
    default:
      return "routine";
  }
}

function outcomeLabel(result: string | undefined): string {
  switch (result) {
    case "fit":
      return "Fit for duty";
    case "fit_monitoring":
      return "Fit (Monitoring)";
    case "needs_review":
      return "Further review";
    case "unfit":
      return "Not cleared";
    default:
      return "Signed";
  }
}

export function ClinicalQueuePage(): React.JSX.Element {
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const storedUser = useAuthStore((s) => s.user);

  const [tab, setTab] = useState<"todo" | "signed">("todo");
  const [priority, setPriority] = useState<ClinicalPriorityFilter>("ALL");
  const [search, setSearch] = useState("");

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

  const todoQuery = useQuery({
    queryKey: ["clinical", "queue", "todo"],
    queryFn: () => fetchClinicalQueue({ tab: "todo", priority: "ALL", limit: 100 }),
    enabled: isReadyClinician,
  });

  const signedQuery = useQuery({
    queryKey: ["clinical", "queue", "signed"],
    queryFn: () =>
      fetchClinicalQueue({ tab: "signed", priority: "ALL", limit: 100 }),
    enabled: isReadyClinician,
  });

  const todoItems = todoQuery.data?.items ?? [];
  const signedItems = signedQuery.data?.items ?? [];
  const activeList = tab === "todo" ? todoItems : signedItems;

  const priorityCounts = useMemo(() => {
    const counts: Record<ClinicalPriorityFilter, number> = {
      ALL: activeList.length,
      URGENT: 0,
      ELEVATED: 0,
      ROUTINE: 0,
    };
    for (const item of activeList) {
      counts[item.tier] = (counts[item.tier] ?? 0) + 1;
    }
    return counts;
  }, [activeList]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeList.filter((item: ClinicalQueueItem) => {
      if (priority !== "ALL" && item.tier !== priority) {
        return false;
      }
      if (q.length > 0) {
        const hay =
          `${item.officerName} ${item.serviceNumber} ${item.rank} ${item.agencyName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeList, priority, search]);

  const oldestWait = useMemo(() => {
    let earliestIso: string | null = null;
    let earliestMs = Infinity;
    for (const item of todoItems) {
      if (!item.submittedAt) continue;
      const ms = new Date(item.submittedAt).getTime();
      if (Number.isFinite(ms) && ms < earliestMs) {
        earliestMs = ms;
        earliestIso = item.submittedAt;
      }
    }
    return earliestIso ? formatElapsedDuration(earliestIso) : null;
  }, [todoItems]);

  const clinicianTypeLabel =
    user?.clinicianType === "psychiatrist"
      ? "Psychiatrist"
      : user?.clinicianType === "psychologist"
        ? "Clinical psychologist"
        : user?.place ?? "Clinician";

  const isLoading = tab === "todo" ? todoQuery.isLoading : signedQuery.isLoading;
  const hasError = meQuery.isError || todoQuery.isError || signedQuery.isError;
  const errorMsg =
    todoQuery.error instanceof Error
      ? todoQuery.error.message
      : signedQuery.error instanceof Error
        ? signedQuery.error.message
        : "Could not load clinical cases.";

  return (
    <PortalShell
      roleTitle="Clinical review"
      place={clinicianTypeLabel}
      userName={user?.name}
      licenseNumber={user?.licenseNumber}
      isError={hasError}
      errorMessage={errorMsg}
      onRetry={() => {
        void meQuery.refetch();
        void todoQuery.refetch();
        void signedQuery.refetch();
      }}
    >
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-serif-display text-[34px] font-semibold leading-tight">
            {tab === "todo" ? "Cases to review" : "Signed cases"}
          </h1>
          <p className="mt-1 mb-0 text-[16px] text-[var(--ink-2)]">
            {tab === "todo"
              ? oldestWait
                ? `Most urgent first, then longest waiting. The oldest case has waited ${oldestWait}.`
                : "Most urgent first, then longest waiting. No cases currently waiting."
              : "Completed clinical determinations, most recently signed first."}
          </p>
        </div>

        <nav
          aria-label="Case lists"
          className="flex overflow-hidden rounded-[6px] border border-[var(--field-border)]"
        >
          <button
            type="button"
            aria-current={tab === "todo" ? "page" : undefined}
            onClick={() => setTab("todo")}
            className={`min-h-[44px] cursor-pointer border-0 px-4 text-[15px] font-semibold ${
              tab === "todo"
                ? "bg-[var(--ink)] text-white"
                : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
            }`}
          >
            To review · {todoItems.length}
          </button>
          <button
            type="button"
            aria-current={tab === "signed" ? "page" : undefined}
            onClick={() => setTab("signed")}
            className={`min-h-[44px] cursor-pointer border-0 border-l border-[var(--field-border)] px-4 text-[15px] font-semibold ${
              tab === "signed"
                ? "bg-[var(--ink)] text-white"
                : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
            }`}
          >
            Signed · {signedItems.length}
          </button>
        </nav>
      </div>

      <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] p-4">
          <label className="min-w-[260px] flex-1">
            <span className="sr-only">Search cases</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search officer, service no. or agency"
              className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[16px] text-[var(--ink)]"
            />
          </label>

          <div
            role="group"
            aria-label="Filter by priority"
            className="flex flex-wrap gap-2"
          >
            {PRIORITY_PILLS.map((pill) => {
              const isSelected = priority === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setPriority(pill.id)}
                  className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-semibold ${
                    isSelected
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--field-border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono-code font-medium">
                    {priorityCounts[pill.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[15px]">
            <thead>
              <tr className="text-left text-[13px] text-[var(--ink-2)]">
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  Priority
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  Officer
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  Agency
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  Flags
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  Consistency
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  {tab === "todo" ? "Submitted (WAT)" : "Signed (WAT)"}
                </th>
                <th scope="col" className="px-4 py-3.5">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr className="border-t border-[var(--line-subtle)]">
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                  >
                    Loading clinical queue...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr className="border-t border-[var(--line-subtle)]">
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                  >
                    {activeList.length === 0
                      ? tab === "todo"
                        ? "No submitted cases waiting for review."
                        : "No signed determinations yet."
                      : "No cases match the current filter."}
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isUrgent = item.tier === "URGENT" && tab === "todo";
                  return (
                    <tr
                      key={item.assessmentId}
                      className="border-t border-[var(--line-subtle)] hover:bg-[var(--surface-subtle)]"
                    >
                      <td className="px-4 py-3.5">
                        <StatusPill variant={tierToVariant(item.tier)} />
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="m-0 font-semibold text-[var(--ink)]">
                          {item.officerName}
                        </p>
                        <p className="font-mono-code m-0 text-[13px] text-[var(--ink-2)]">
                          {item.serviceNumber}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-[var(--ink-2)]">
                        {item.agencyName}
                      </td>
                      <td className="px-4 py-3.5">
                        <strong className="font-bold">{item.highFlags}</strong>{" "}
                        strong · {item.moderateFlags} mild
                        {item.hasNeedsReview ? (
                          <span className="ml-2 inline-block rounded-[4px] bg-[var(--review-bg)] px-2 py-0.5 text-[12px] font-semibold text-[var(--review-fg)]">
                            Needs review
                          </span>
                        ) : null}
                      </td>
                      <td
                        className={`font-mono-code px-4 py-3.5 font-medium ${
                          item.consistencyPct < 75 ? "text-[#962F1D]" : ""
                        }`}
                      >
                        {item.consistencyPct}%
                      </td>
                      <td className="px-4 py-3.5 text-[var(--ink-2)]">
                        {tab === "todo" ? (
                          item.submittedAtWAT ?? "—"
                        ) : (
                          <div>
                            <span className="block font-medium text-[var(--ink)]">
                              {outcomeLabel(item.latestDetermination?.result)}
                            </span>
                            <span className="text-[13px]">
                              {item.latestDetermination?.signedAtWAT ??
                                item.submittedAtWAT ??
                                "—"}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <Link
                          to={`/clinical/cases/${item.assessmentId}`}
                          className={`inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-[18px] text-[15px] font-semibold no-underline whitespace-nowrap ${
                            isUrgent
                              ? "border-0 bg-[var(--action)] text-white hover:bg-[var(--action-hover)] hover:text-white"
                              : "border border-[var(--field-border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {tab === "todo" ? "Review" : "View"}
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <p className="m-0 border-t border-[var(--line)] px-4 py-3.5 text-[14px] text-[var(--ink-2)]">
          Priority and flags only sort the queue. They are not a diagnosis; the
          decision is yours.
        </p>
      </section>
    </PortalShell>
  );
}
