import { useEffect, useId, useRef, useState } from "react";
import type { ConsentPayload } from "./stationApi";

export interface KioskConsentStepProps {
  consent: ConsentPayload;
  isSubmitting: boolean;
  errorMessage: string | null;
  onConfirmConsent: () => void;
}

export function KioskConsentStep({
  consent,
  isSubmitting,
  errorMessage,
  onConfirmConsent,
}: KioskConsentStepProps): React.JSX.Element {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const noticeTitleId = useId();

  useEffect(() => {
    if (!noticeOpen) return;
    const timer = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setNoticeOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [noticeOpen]);

  return (
    <>
      <section className="w-full max-w-[1080px] rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 lg:px-12 lg:py-10">
        <h1 className="m-0 font-serif-display text-[40px] font-semibold leading-tight text-[#1A1C1E]">
          Before you start
        </h1>

        <ul className="mt-4 mb-7 grid list-none grid-cols-1 gap-x-10 p-0 md:grid-cols-2">
          <li className="flex gap-5 border-t border-[#ECEAE4] py-5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E8ECF7]">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#2B4596"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="5" y="11" width="14" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            </span>
            <div>
              <p className="m-0 text-[22px] font-bold text-[#1A1C1E]">
                Your answers are private.
              </p>
              <p className="mt-1 mb-0 text-[19px] text-[#4D5257]">
                Only a licensed psychiatrist or psychologist sees them. Your
                commander only learns your final result.
              </p>
            </div>
          </li>

          <li className="flex gap-5 border-t border-[#ECEAE4] py-5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E8ECF7]">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#2B4596"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="7" width="13" height="10" rx="2" />
                <path d="M16 11l5-3v8l-5-3" />
              </svg>
            </span>
            <div>
              <p className="m-0 text-[22px] font-bold text-[#1A1C1E]">
                The camera stays on throughout.
              </p>
              <p className="mt-1 mb-0 text-[19px] text-[#4D5257]">
                It shows the session was taken fairly. Only the reviewing
                clinician can watch it.
              </p>
            </div>
          </li>

          <li className="flex gap-5 border-t border-[#ECEAE4] py-5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E8ECF7]">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#2B4596"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            </span>
            <div>
              <p className="m-0 text-[22px] font-bold text-[#1A1C1E]">
                Take your time. Answer honestly.
              </p>
              <p className="mt-1 mb-0 text-[19px] text-[#4D5257]">
                There is no timer and no trick questions. You can go back and
                change an answer.
              </p>
            </div>
          </li>

          <li className="flex gap-5 border-t border-[#ECEAE4] py-5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E8ECF7]">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#2B4596"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 11V5a2 2 0 0 1 4 0v5" />
                <path d="M11 10V4a2 2 0 0 1 4 0v6" />
                <path d="M15 10V6a2 2 0 0 1 4 0v8a7 7 0 0 1-14 0v-3a2 2 0 0 1 4 0" />
              </svg>
            </span>
            <div>
              <p className="m-0 text-[22px] font-bold text-[#1A1C1E]">
                Help is a hand away.
              </p>
              <p className="mt-1 mb-0 text-[19px] text-[#4D5257]">
                Raise your hand at any point and someone from the desk will come
                to you.
              </p>
            </div>
          </li>
        </ul>

        {errorMessage ? (
          <p
            role="alert"
            className="mb-5 rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-3 text-[17px] font-medium text-[#962F1D]"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setNoticeOpen(true)}
            className="min-h-[44px] cursor-pointer border-0 bg-transparent p-0 text-left text-[17px] font-medium text-[#2B4596] underline hover:text-[#1F3473]"
          >
            Read the full privacy notice (NDPA 2023)
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onConfirmConsent}
            className="inline-flex h-[64px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Saving…" : "I understand — continue"}
          </button>
        </div>
      </section>

      {noticeOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setNoticeOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={noticeTitleId}
            className="flex max-h-[85vh] w-full max-w-[720px] flex-col rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-[#1A1C1E]"
          >
            <h2
              id={noticeTitleId}
              className="m-0 font-serif-display text-[28px] font-semibold"
            >
              Privacy notice (NDPA 2023)
            </h2>
            <div className="mt-4 overflow-y-auto whitespace-pre-line rounded-[6px] border border-[#ECEAE4] bg-[#FAF9F6] p-5 text-[17px] leading-[1.6] text-[#1A1C1E]">
              {consent.bodyText}
            </div>
            <div className="mt-6 flex justify-end">
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => setNoticeOpen(false)}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[#2B4596] px-6 text-[18px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473]"
              >
                Close notice
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
