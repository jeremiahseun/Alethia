import {
  addDays,
  formatShortWeekdayDateWAT,
  watDateKey,
  type AgencyOfficerRow,
} from "@alethia/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ApiError } from "../../services/http";
import {
  type ActiveCenterOption,
  createAgencyAssessment,
  fetchActiveCenters,
  fetchCenterSlots,
} from "./agencyApi";

export interface BookAssessmentModalProps {
  open: boolean;
  officers: AgencyOfficerRow[];
  initialOfficerId?: string | null;
  onClose: () => void;
  onBooked: (summaryText: string, keepOpen: boolean) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

type AssessmentReason = "initial" | "renewal" | "post_incident";

const REASON_OPTIONS: Array<{ value: AssessmentReason; label: string }> = [
  { value: "initial", label: "First assessment" },
  { value: "renewal", label: "Yearly renewal" },
  { value: "post_incident", label: "After an incident" },
];

export function BookAssessmentModal({
  open,
  officers,
  initialOfficerId = null,
  onClose,
  onBooked,
}: BookAssessmentModalProps): React.JSX.Element | null {
  const titleId = useId();
  const officerListId = useId();
  const centerListId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const todayWat = useMemo(() => watDateKey(new Date()), []);
  const defaultDateWat = useMemo(
    () => watDateKey(addDays(new Date(), 1)),
    []
  );

  const [selectedOfficerId, setSelectedOfficerId] = useState<string | null>(
    initialOfficerId
  );
  const [officerSearch, setOfficerSearch] = useState("");
  const [selectedCenterId, setSelectedCenterId] = useState<string | null>(null);
  const [centerSearch, setCenterSearch] = useState("");
  const [dateKey, setDateKey] = useState(defaultDateWat);
  const [selectedSlotUtc, setSelectedSlotUtc] = useState("");
  const [reason, setReason] = useState<AssessmentReason>("initial");
  const [bookAnother, setBookAnother] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedOfficerId(initialOfficerId);
    setOfficerSearch("");
    setFormError(null);
    if (initialOfficerId) {
      const target = officers.find((o) => o.id === initialOfficerId);
      if (target && target.latestAssessmentStatus === "reviewed") {
        setReason("renewal");
      } else {
        setReason("initial");
      }
    }
  }, [open, initialOfficerId, officers]);

  const centersQuery = useQuery({
    queryKey: ["agency", "centers"],
    queryFn: fetchActiveCenters,
    enabled: open,
  });

  const slotsQuery = useQuery({
    queryKey: ["agency", "center-slots", selectedCenterId, dateKey],
    queryFn: () => fetchCenterSlots(selectedCenterId!, dateKey),
    enabled: open && Boolean(selectedCenterId) && /^\d{4}-\d{2}-\d{2}$/.test(dateKey),
  });

  useEffect(() => {
    const slots = slotsQuery.data?.slots ?? [];
    if (slots.length === 0) {
      setSelectedSlotUtc("");
      return;
    }
    const stillValid = slots.some(
      (s) => s.scheduledForUtc === selectedSlotUtc && s.available
    );
    if (!stillValid) {
      const firstOpen = slots.find((s) => s.available);
      setSelectedSlotUtc(firstOpen?.scheduledForUtc ?? "");
    }
  }, [slotsQuery.data, selectedSlotUtc]);

  const selectedOfficer = useMemo(
    () => officers.find((o) => o.id === selectedOfficerId) ?? null,
    [officers, selectedOfficerId]
  );

  const allCenters = centersQuery.data?.items ?? [];
  const selectedCenter = useMemo(
    () => allCenters.find((c) => c.id === selectedCenterId) ?? null,
    [allCenters, selectedCenterId]
  );

  const matchingOfficers = useMemo(() => {
    const q = officerSearch.trim().toLowerCase();
    const list = officers.filter((o) => {
      if (!q) return true;
      return `${o.fullName} ${o.serviceNumber} ${o.rank}`
        .toLowerCase()
        .includes(q);
    });
    return list.slice(0, 8);
  }, [officers, officerSearch]);

  const matchingCenters = useMemo(() => {
    const q = centerSearch.trim().toLowerCase();
    return allCenters.filter((c) => {
      if (!q) return true;
      return `${c.name} ${c.address} ${c.state}`.toLowerCase().includes(q);
    });
  }, [allCenters, centerSearch]);

  const mutation = useMutation({
    mutationFn: createAgencyAssessment,
    onSuccess: (res) => {
      const whoName = selectedOfficer?.fullName ?? "Officer";
      const summary = `Booked: ${whoName} · ${res.assessment.centerName} · ${res.assessment.scheduledForWAT}`;
      setFormError(null);
      if (bookAnother) {
        setSelectedOfficerId(null);
        setOfficerSearch("");
        onBooked(summary, true);
      } else {
        onBooked(summary, false);
      }
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Could not schedule assessment right now."
      );
    },
  });

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const timer = window.requestAnimationFrame(() => {
      const firstInput =
        dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstInput?.focus();
    });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (!mutation.isPending) {
          event.preventDefault();
          onClose();
        }
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, mutation.isPending, onClose]);

  if (!open) return null;

  const isOfficerOpenAssessment = (o: AgencyOfficerRow): boolean =>
    o.displayCategory === "booked_or_testing" ||
    o.displayCategory === "awaiting_result";

  const handleConfirmBook = (): void => {
    if (!selectedOfficer) {
      setFormError("Select an officer to book.");
      return;
    }
    if (isOfficerOpenAssessment(selectedOfficer)) {
      setFormError(
        `${selectedOfficer.fullName} already has an open assessment or pending clinical review.`
      );
      return;
    }
    if (!selectedCenter) {
      setFormError("Select a CBT centre.");
      return;
    }
    if (!selectedSlotUtc) {
      setFormError("Choose an available WAT time slot.");
      return;
    }
    setFormError(null);
    mutation.mutate({
      officerId: selectedOfficer.id,
      centerId: selectedCenter.id,
      scheduledFor: selectedSlotUtc,
      assessmentType: reason,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 px-5 py-12"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !mutation.isPending) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[540px] overflow-hidden rounded-[10px] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_60px_rgba(0,0,0,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
          <h2 id={titleId} className="m-0 text-[20px] font-bold">
            Book an assessment
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={mutation.isPending}
            aria-label="Close"
            className="flex h-11 w-11 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--ink)]"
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

        <div className="flex flex-col gap-4 px-6 py-5">
          {formError ? (
            <div
              role="alert"
              className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
            >
              {formError}
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="book-officer-input" className="text-[14px] font-semibold">
              Officer
            </label>
            {selectedOfficer ? (
              <div className="flex items-center gap-3 rounded-[6px] border border-[var(--field-border)] px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="m-0 font-semibold">{selectedOfficer.fullName}</p>
                  <p className="font-mono-code m-0 text-[13px] text-[var(--ink-2)]">
                    {selectedOfficer.serviceNumber} · {selectedOfficer.rank}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOfficerId(null);
                    setOfficerSearch("");
                  }}
                  className="min-h-[44px] cursor-pointer border-0 bg-transparent px-2 text-[14px] font-semibold text-[var(--action)] hover:text-[var(--action-hover)]"
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  id="book-officer-input"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={officerListId}
                  value={officerSearch}
                  onChange={(e) => setOfficerSearch(e.target.value)}
                  placeholder="Search by name, service no. or rank"
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--ink)]"
                />
                <ul
                  id={officerListId}
                  role="listbox"
                  aria-label="Matching officers"
                  className="m-0 max-h-48 list-none overflow-y-auto rounded-[6px] border border-[var(--line)] p-1"
                >
                  {matchingOfficers.length === 0 ? (
                    <li className="px-3 py-2 text-[14px] text-[var(--ink-2)]">
                      No officers match that search.
                    </li>
                  ) : (
                    matchingOfficers.map((officer, idx) => {
                      const unavailable = isOfficerOpenAssessment(officer);
                      return (
                        <li key={officer.id}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={false}
                            disabled={unavailable}
                            onClick={() => {
                              setSelectedOfficerId(officer.id);
                              setFormError(null);
                              if (officer.latestAssessmentStatus === "reviewed") {
                                setReason("renewal");
                              }
                            }}
                            className={`w-full cursor-pointer rounded-[4px] border-0 px-2.5 py-2 text-left text-[15px] text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-55 ${
                              idx === 0 && !unavailable
                                ? "bg-[#F1F3FA] hover:bg-[var(--action-tint)]"
                                : "bg-transparent hover:bg-[var(--surface-subtle)]"
                            }`}
                          >
                            <span className="font-semibold">{officer.fullName}</span>{" "}
                            · {officer.rank} ·{" "}
                            <span className="font-mono-code text-[13px]">
                              {officer.serviceNumber}
                            </span>
                            <span className="block text-[13px] text-[var(--ink-2)]">
                              {unavailable
                                ? `${officer.statusLabel} (${officer.detailLabel})`
                                : officer.statusLabel}
                            </span>
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              </>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="book-center-input" className="text-[14px] font-semibold">
              CBT centre
            </label>
            {selectedCenter ? (
              <div className="flex items-center gap-3 rounded-[6px] border border-[var(--field-border)] px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="m-0 font-semibold">{selectedCenter.name}</p>
                  <p className="m-0 text-[13px] text-[var(--ink-2)]">
                    {selectedCenter.address}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCenterId(null);
                    setCenterSearch("");
                  }}
                  className="min-h-[44px] cursor-pointer border-0 bg-transparent px-2 text-[14px] font-semibold text-[var(--action)] hover:text-[var(--action-hover)]"
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  id="book-center-input"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={centerListId}
                  value={centerSearch}
                  onChange={(e) => setCenterSearch(e.target.value)}
                  placeholder="Search by centre name, area or state"
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--ink)]"
                />
                <ul
                  id={centerListId}
                  role="listbox"
                  aria-label="Accredited CBT centres"
                  className="m-0 max-h-44 list-none overflow-y-auto rounded-[6px] border border-[var(--line)] p-1"
                >
                  {centersQuery.isLoading ? (
                    <li className="px-3 py-2 text-[14px] text-[var(--ink-2)]">
                      Loading accredited centres...
                    </li>
                  ) : matchingCenters.length === 0 ? (
                    <li className="px-3 py-2 text-[14px] text-[var(--ink-2)]">
                      No active centres with an invigilator match.
                    </li>
                  ) : (
                    matchingCenters.map((center: ActiveCenterOption, idx: number) => (
                      <li key={center.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={false}
                          onClick={() => {
                            setSelectedCenterId(center.id);
                            setFormError(null);
                          }}
                          className={`flex w-full cursor-pointer justify-between gap-3 rounded-[4px] border-0 px-2.5 py-2 text-left text-[15px] text-[var(--ink)] ${
                            idx === 0
                              ? "bg-[#F1F3FA] hover:bg-[var(--action-tint)]"
                              : "bg-transparent hover:bg-[var(--surface-subtle)]"
                          }`}
                        >
                          <span>
                            <strong className="font-semibold">{center.name}</strong>
                            <span className="block text-[13px] text-[var(--ink-2)]">
                              {center.address}
                            </span>
                          </span>
                          <span className="shrink-0 text-right text-[13px] whitespace-nowrap text-[var(--ink-2)]">
                            {center.workstationCount} stations · {center.state}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
                <p className="m-0 text-[13px] text-[var(--ink-2)]">
                  {matchingCenters.length} of {allCenters.length} matches · only
                  centres with an invigilator on duty are listed
                </p>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
              Date
              <input
                type="date"
                min={todayWat}
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
              />
              <span className="text-[12px] font-normal text-[var(--ink-2)]">
                {dateKey ? formatShortWeekdayDateWAT(`${dateKey}T12:00:00Z`) : ""}
              </span>
            </label>

            <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
              Time (WAT)
              <select
                value={selectedSlotUtc}
                onChange={(e) => setSelectedSlotUtc(e.target.value)}
                disabled={!selectedCenterId || slotsQuery.isLoading}
                className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)] disabled:bg-[var(--surface-subtle)]"
              >
                {!selectedCenterId ? (
                  <option value="">Select a centre first</option>
                ) : slotsQuery.isLoading ? (
                  <option value="">Checking slots...</option>
                ) : slotsQuery.data?.slots.length ? (
                  slotsQuery.data.slots.map((slot) => (
                    <option
                      key={slot.timeWAT}
                      value={slot.scheduledForUtc}
                      disabled={!slot.available}
                    >
                      {slot.timeWAT} · {slot.availableCount}{" "}
                      {slot.availableCount === 1 ? "seat" : "seats"} free
                    </option>
                  ))
                ) : (
                  <option value="">No slots available</option>
                )}
              </select>
            </label>
          </div>

          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 text-[14px] font-semibold">Reason</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {REASON_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className="flex min-h-[40px] cursor-pointer items-center gap-2 text-[15px]"
                >
                  <input
                    type="radio"
                    name="bookingReason"
                    checked={reason === opt.value}
                    onChange={() => setReason(opt.value)}
                    className="h-5 w-5 accent-[var(--action)]"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--line)] bg-[var(--surface-subtle)] px-6 py-4">
          <label className="flex cursor-pointer items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              checked={bookAnother}
              onChange={(e) => setBookAnother(e.target.checked)}
              className="h-[18px] w-[18px] accent-[var(--action)]"
            />
            Book another after this
          </label>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmBook}
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending ? "Booking..." : "Book"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
