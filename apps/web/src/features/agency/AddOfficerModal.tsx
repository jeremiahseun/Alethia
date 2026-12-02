import { createOfficerSchema } from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../services/http";
import { createAgencyOfficer } from "./agencyApi";

export interface AddOfficerModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (officerName: string) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function AddOfficerModal({
  open,
  onClose,
  onCreated,
}: AddOfficerModalProps): React.JSX.Element | null {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [fullName, setFullName] = useState("");
  const [serviceNumber, setServiceNumber] = useState("");
  const [rank, setRank] = useState("");
  const [assignmentTrack, setAssignmentTrack] = useState<"field" | "desk">("field");
  const [firearmAuthorized, setFirearmAuthorized] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: createAgencyOfficer,
    onSuccess: (res) => {
      setFullName("");
      setServiceNumber("");
      setRank("");
      setAssignmentTrack("field");
      setFirearmAuthorized(true);
      setFormError(null);
      onCreated(res.officer.fullName);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not add officer right now."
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
      nameInputRef.current?.focus();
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

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = createOfficerSchema.safeParse({
      fullName,
      serviceNumber,
      rank,
      assignmentTrack,
      firearmAuthorized,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check all required fields.");
      return;
    }
    setFormError(null);
    mutation.mutate(parsed.data);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 px-5 py-16"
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
        className="w-full max-w-[520px] overflow-hidden rounded-[10px] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_60px_rgba(0,0,0,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
          <h2 id={titleId} className="m-0 text-[20px] font-bold">
            Add officer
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

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-4 px-6 py-5">
            {formError ? (
              <div
                role="alert"
                className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
              >
                {formError}
              </div>
            ) : null}

            <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
              Full name
              <input
                ref={nameInputRef}
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Musa Garba"
                className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                Service no.
                <input
                  type="text"
                  required
                  value={serviceNumber}
                  onChange={(e) => setServiceNumber(e.target.value)}
                  placeholder="NPF/2024/11240"
                  className="font-mono-code h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal uppercase text-[var(--ink)]"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                Rank
                <input
                  type="text"
                  required
                  value={rank}
                  onChange={(e) => setRank(e.target.value)}
                  placeholder="Sergeant"
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                />
              </label>
            </div>

            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[14px] font-semibold">
                Assignment track
              </legend>
              <div className="flex flex-wrap gap-5">
                <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-[15px]">
                  <input
                    type="radio"
                    name="assignmentTrack"
                    checked={assignmentTrack === "field"}
                    onChange={() => {
                      setAssignmentTrack("field");
                      setFirearmAuthorized(true);
                    }}
                    className="h-5 w-5 accent-[var(--action)]"
                  />
                  Field operations
                </label>
                <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-[15px]">
                  <input
                    type="radio"
                    name="assignmentTrack"
                    checked={assignmentTrack === "desk"}
                    onChange={() => {
                      setAssignmentTrack("desk");
                      setFirearmAuthorized(false);
                    }}
                    className="h-5 w-5 accent-[var(--action)]"
                  />
                  Desk / administrative
                </label>
              </div>
            </fieldset>

            <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 text-[14px]">
              <input
                type="checkbox"
                checked={firearmAuthorized}
                onChange={(e) => setFirearmAuthorized(e.target.checked)}
                className="h-[18px] w-[18px] accent-[var(--action)]"
              />
              Firearm-authorized posting
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--line)] bg-[var(--surface-subtle)] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending ? "Adding..." : "Add officer"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
