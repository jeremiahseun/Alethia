import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../services/http";
import { submitStaffExit } from "./stationApi";

export interface StaffExitModalProps {
  open: boolean;
  onClose: () => void;
  onExited: () => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function StaffExitModal({
  open,
  onClose,
  onExited,
}: StaffExitModalProps): React.JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;

    setCode("");
    setErrorMessage(null);
    setIsSubmitting(false);

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const timer = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (!isSubmitting) {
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

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(timer);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, isSubmitting, onClose]);

  if (!open) return null;

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>
  ): Promise<void> {
    event.preventDefault();
    const cleaned = code.replace(/\s+/g, "");
    if (!/^\d{4,12}$/.test(cleaned)) {
      setErrorMessage("Enter the 4–12 digit centre staff exit code.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await submitStaffExit(cleaned);
      onExited();
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError
          ? err.message
          : "Unable to verify staff exit code right now."
      );
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full max-w-[480px] rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-[#1A1C1E]"
      >
        <h2
          id={titleId}
          className="m-0 font-serif-display text-[28px] font-semibold leading-tight"
        >
          Staff exit
        </h2>
        <p id={descId} className="mt-2.5 text-[17px] text-[#4D5257]">
          Enter the CBT centre staff exit code to close kiosk mode and return to
          the invigilator console.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-5">
          <div>
            <label
              htmlFor={inputId}
              className="block text-[16px] font-semibold text-[#1A1C1E]"
            >
              Centre exit code
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={12}
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/[^\d]/g, ""))
              }
              placeholder="••••••"
              className="mt-2 h-[56px] w-full rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-4 font-mono-code text-[22px] tracking-[0.2em] text-[#1A1C1E]"
            />
          </div>

          {errorMessage ? (
            <p
              role="alert"
              className="m-0 rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-3 text-[16px] font-medium text-[#962F1D]"
            >
              {errorMessage}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="h-[52px] cursor-pointer rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-5 text-[17px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[#2B4596] px-6 text-[17px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Checking…" : "Exit kiosk"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
