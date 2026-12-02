import type { AgencyOfficerRow } from "@alethia/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { PortalShell } from "../../components/PortalShell";
import { StatusPill, type StatusPillVariant } from "../../components/StatusPill";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath } from "../auth/authApi";
import { AddOfficerModal } from "./AddOfficerModal";
import {
  type AgencyFilter,
  fetchAgencyOverview,
  fetchAgencyRoster,
} from "./agencyApi";
import { BookAssessmentModal } from "./BookAssessmentModal";
import { ImportCsvModal } from "./ImportCsvModal";

const FILTER_PILLS: Array<{ id: AgencyFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "needs_booking", label: "Needs booking" },
  { id: "booked_or_testing", label: "Booked or testing" },
  { id: "awaiting_result", label: "Awaiting result" },
  { id: "fit", label: "Fit" },
  { id: "not_cleared", label: "Not cleared" },
];

function rowToPillVariant(row: AgencyOfficerRow): StatusPillVariant {
  switch (row.displayCategory) {
    case "fit":
      return "fit";
    case "awaiting_result":
      return "review";
    case "not_cleared":
      return "unfit";
    case "booked_or_testing":
      return "info";
    case "needs_booking":
    default:
      return "neutral";
  }
}

export function AgencyPage(): React.JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setUser = useAuthStore((s) => s.setUser);
  const storedUser = useAuthStore((s) => s.user);

  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<AgencyFilter>("all");
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookOfficerId, setBookOfficerId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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
    if (u.role !== "agency") {
      navigate(roleHomePath(u.role), { replace: true });
    }
  }, [meQuery.data, navigate, setUser]);

  const user = meQuery.data?.user ?? storedUser;
  const isAgencyUser = user?.role === "agency";

  const overviewQuery = useQuery({
    queryKey: ["agency", "overview"],
    queryFn: fetchAgencyOverview,
    enabled: isAgencyUser,
  });

  const rosterQuery = useQuery({
    queryKey: ["agency", "officers", "all"],
    queryFn: () => fetchAgencyRoster({ filter: "all", limit: 100 }),
    enabled: isAgencyUser,
  });

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const allOfficers = rosterQuery.data?.items ?? [];

  const counts = useMemo(() => {
    const map: Record<AgencyFilter, number> = {
      all: allOfficers.length,
      needs_booking: 0,
      booked_or_testing: 0,
      awaiting_result: 0,
      fit: 0,
      not_cleared: 0,
    };
    for (const row of allOfficers) {
      map[row.displayCategory] = (map[row.displayCategory] ?? 0) + 1;
    }
    return map;
  }, [allOfficers]);

  const filteredOfficers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allOfficers.filter((row) => {
      if (activeFilter !== "all" && row.displayCategory !== activeFilter) {
        return false;
      }
      if (q.length > 0) {
        const hay = `${row.fullName} ${row.serviceNumber} ${row.rank}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allOfficers, activeFilter, search]);

  const armedCount = useMemo(
    () => allOfficers.filter((o) => o.firearmAuthorized).length,
    [allOfficers]
  );

  const expiringCount = overviewQuery.data?.kpis.expiringWithin30Days ?? 0;
  const agencyName =
    overviewQuery.data?.agency.name ??
    rosterQuery.data?.agency.name ??
    user?.place;

  const refreshAll = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["agency"] });
  };

  const hasError = meQuery.isError || overviewQuery.isError || rosterQuery.isError;
  const errorMsg =
    overviewQuery.error instanceof Error
      ? overviewQuery.error.message
      : rosterQuery.error instanceof Error
        ? rosterQuery.error.message
        : "Could not reach the server. Data shown may be out of date.";

  const openBookingFor = (officerId: string | null): void => {
    setBookOfficerId(officerId);
    setBookModalOpen(true);
    setToastMessage(null);
  };

  return (
    <PortalShell
      roleTitle="Agency"
      place={agencyName}
      userName={user?.name}
      isError={hasError}
      errorMessage={errorMsg}
      onRetry={() => {
        void meQuery.refetch();
        void overviewQuery.refetch();
        void rosterQuery.refetch();
      }}
    >
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-serif-display text-[34px] font-semibold leading-tight">
            Personnel
          </h1>
          <p className="mt-1 mb-0 text-[16px] text-[var(--ink-2)]">
            {rosterQuery.isLoading
              ? "Loading personnel roster..."
              : `${armedCount} armed ${armedCount === 1 ? "officer" : "officers"}${
                  allOfficers.length !== armedCount
                    ? ` (${allOfficers.length} total)`
                    : ""
                } · ${expiringCount} ${
                  expiringCount === 1
                    ? "certificate expires"
                    : "certificates expire"
                } in the next 30 days`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] whitespace-nowrap hover:bg-[var(--surface-subtle)]"
          >
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] whitespace-nowrap hover:bg-[var(--surface-subtle)]"
          >
            Add officer
          </button>
          <button
            type="button"
            onClick={() => openBookingFor(null)}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white whitespace-nowrap hover:bg-[var(--action-hover)]"
          >
            Book assessment
          </button>
        </div>
      </div>

      <section
        aria-label="Officers"
        className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]"
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] p-4">
          <label className="flex min-w-[240px] flex-1">
            <span className="sr-only">Search officers</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, service no. or rank"
              className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--ink)]"
            />
          </label>

          <div
            role="group"
            aria-label="Filter officers by status"
            className="flex flex-wrap gap-2"
          >
            {FILTER_PILLS.map((pill) => {
              const isSelected = activeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveFilter(pill.id)}
                  className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-semibold transition-colors ${
                    isSelected
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--field-border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono-code font-medium">
                    {counts[pill.id]}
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
                <th scope="col" className="px-4 py-3 font-semibold">
                  Officer
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Service no.
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Detail
                </th>
                <th scope="col" className="px-4 py-3">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rosterQuery.isLoading ? (
                <tr className="border-t border-[var(--line-subtle)]">
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                  >
                    Loading officers...
                  </td>
                </tr>
              ) : filteredOfficers.length === 0 ? (
                <tr className="border-t border-[var(--line-subtle)]">
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                  >
                    {allOfficers.length === 0
                      ? "No officers added yet. Add an officer or import a CSV roster to begin."
                      : "No officers match the current filter."}
                  </td>
                </tr>
              ) : (
                filteredOfficers.map((row) => (
                  <tr
                    key={row.id}
                    className="border-t border-[var(--line-subtle)] hover:bg-[var(--surface-subtle)]"
                  >
                    <td className="px-4 py-3">
                      <p className="m-0 font-semibold text-[var(--ink)]">
                        {row.fullName}
                      </p>
                      <p className="m-0 text-[13px] text-[var(--ink-2)]">
                        {row.rank}
                      </p>
                    </td>
                    <td className="font-mono-code px-4 py-3 text-[14px]">
                      {row.serviceNumber}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill
                        variant={rowToPillVariant(row)}
                        label={row.statusLabel}
                      />
                    </td>
                    <td className="px-4 py-3 text-[14px] text-[var(--ink-2)]">
                      {row.detailLabel}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {row.displayCategory === "needs_booking" ? (
                        <button
                          type="button"
                          onClick={() => openBookingFor(row.id)}
                          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] whitespace-nowrap hover:bg-[var(--paper)]"
                        >
                          Book
                        </button>
                      ) : row.certificateUrl ? (
                        <a
                          href={row.certificateUrl}
                          download
                          className="inline-flex min-h-[40px] items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] no-underline whitespace-nowrap hover:bg-[var(--paper)] hover:text-[var(--ink)]"
                        >
                          Certificate
                        </a>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <p className="m-0 border-t border-[var(--line)] px-4 py-3.5 text-[14px] text-[var(--ink-2)]">
          You see booking status and outcomes only. Officers&apos; answers,
          recordings and clinical notes stay with the reviewing clinician.
        </p>
      </section>

      {toastMessage ? (
        <div
          role="status"
          className="fixed bottom-8 left-1/2 z-40 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-[8px] bg-[var(--ink)] px-5 py-3.5 text-[15px] text-white shadow-[0_8px_24px_rgba(0,0,0,0.2)]"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="cursor-pointer border-0 bg-transparent px-1 text-[14px] font-semibold text-white/80 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <BookAssessmentModal
        open={bookModalOpen}
        officers={allOfficers}
        initialOfficerId={bookOfficerId}
        onClose={() => setBookModalOpen(false)}
        onBooked={(summary, keepOpen) => {
          setToastMessage(summary);
          refreshAll();
          if (!keepOpen) {
            setBookModalOpen(false);
          }
        }}
      />

      <AddOfficerModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={(name) => {
          setAddModalOpen(false);
          setToastMessage(`Added ${name} to personnel roster.`);
          refreshAll();
        }}
      />

      <ImportCsvModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImported={() => {
          refreshAll();
        }}
      />
    </PortalShell>
  );
}
