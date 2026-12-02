import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../services/http";
import { type CsvImportResponse, importAgencyOfficersCsv } from "./agencyApi";

export interface ImportCsvModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: CsvImportResponse) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const SAMPLE_CSV = `fullName,serviceNumber,rank,assignmentTrack,firearmAuthorized
Musa Garba,NPF/2023/11240,Sergeant,field,true
Blessing Okon,NPF/2023/11302,Corporal,field,true`;

export function ImportCsvModal({
  open,
  onClose,
  onImported,
}: ImportCsvModalProps): React.JSX.Element | null {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [csvText, setCsvText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<CsvImportResponse | null>(
    null
  );

  const mutation = useMutation({
    mutationFn: importAgencyOfficersCsv,
    onSuccess: (res) => {
      setFormError(null);
      setImportResult(res);
      onImported(res);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not import CSV."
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
      textareaRef.current?.focus();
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

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      setFormError(null);
      setImportResult(null);
    } catch {
      setFormError("Unable to read the selected file.");
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!csvText.trim()) {
      setFormError("Upload a CSV file or paste officer rows before importing.");
      return;
    }
    setFormError(null);
    mutation.mutate(csvText);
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
        className="w-full max-w-[580px] overflow-hidden rounded-[10px] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_60px_rgba(0,0,0,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
          <h2 id={titleId} className="m-0 text-[20px] font-bold">
            Import officers from CSV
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
            <p className="m-0 text-[14px] text-[var(--ink-2)]">
              Up to 500 rows per batch. Columns:{" "}
              <span className="font-mono-code text-[13px] text-[var(--ink)]">
                fullName, serviceNumber, rank, assignmentTrack (field/desk),
                firearmAuthorized (true/false)
              </span>
              . Duplicate service numbers are skipped automatically.
            </p>

            {formError ? (
              <div
                role="alert"
                className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
              >
                {formError}
              </div>
            ) : null}

            {importResult ? (
              <div
                role="status"
                className="rounded-[6px] border border-[#1E6B4E] bg-[var(--fit-bg)] px-3.5 py-3 text-[14px] text-[var(--fit-fg)]"
              >
                <p className="m-0 font-semibold">
                  Import complete: {importResult.createdCount} added ·{" "}
                  {importResult.skippedCount} skipped ·{" "}
                  {importResult.errors.length} errors
                </p>
                {importResult.errors.length > 0 ? (
                  <ul className="mt-2 mb-0 max-h-32 overflow-y-auto pl-5 text-[13px] text-[var(--unfit-fg)]">
                    {importResult.errors.slice(0, 20).map((e) => (
                      <li key={`${e.row}-${e.error}`}>
                        Row {e.row}: {e.error}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex min-h-[40px] cursor-pointer items-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]">
                Choose CSV file
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={(e) => void handleFileChange(e)}
                  className="sr-only"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  setCsvText(SAMPLE_CSV);
                  setFormError(null);
                  setImportResult(null);
                }}
                className="cursor-pointer border-0 bg-transparent text-[13px] font-semibold text-[var(--action)] hover:text-[var(--action-hover)]"
              >
                Load sample template
              </button>
            </div>

            <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
              CSV rows
              <textarea
                ref={textareaRef}
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={SAMPLE_CSV}
                className="font-mono-code w-full resize-y rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] p-3 text-[13px] font-normal leading-relaxed text-[var(--ink)]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--line)] bg-[var(--surface-subtle)] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {importResult ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending ? "Importing..." : "Import CSV"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
