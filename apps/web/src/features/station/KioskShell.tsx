import { SUPPORTED_LANGUAGES, type LanguageCode } from "@alethia/shared";
import type { ReactNode } from "react";
import { BrandLockup } from "../../components/BrandLockup";

export type StepperStage = "get_ready" | "questions" | "speak" | "done";

export interface KioskShellProps {
  workstationLabel?: string | null;
  centerName?: string | null;
  activeStage: StepperStage;
  showStepper?: boolean;
  cameraLive?: boolean;
  language: LanguageCode;
  onLanguageChange: (language: LanguageCode) => void;
  languageDisabled?: boolean;
  onOpenStaffExit: () => void;
  isOnline: boolean;
  pendingDraftCount?: number;
  children: ReactNode;
}

const STAGES: ReadonlyArray<{ key: StepperStage; label: string }> = [
  { key: "get_ready", label: "Get ready" },
  { key: "questions", label: "Questions" },
  { key: "speak", label: "Speak" },
  { key: "done", label: "Done" },
];

export function KioskShell({
  workstationLabel,
  centerName,
  activeStage,
  showStepper = true,
  cameraLive = false,
  language,
  onLanguageChange,
  languageDisabled = false,
  onOpenStaffExit,
  isOnline,
  pendingDraftCount = 0,
  children,
}: KioskShellProps): React.JSX.Element {
  const activeIdx = STAGES.findIndex((s) => s.key === activeStage);
  const stationMeta = [workstationLabel, centerName].filter(Boolean).join(" · ");

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F3EE] text-[#1A1C1E]">
      <header className="flex min-h-[76px] shrink-0 flex-wrap items-center gap-4 border-b border-[#DEDAD1] bg-[#FFFFFF] px-6 py-3 lg:flex-nowrap lg:gap-6 lg:px-8 lg:py-0">
        <div className="flex items-center gap-5">
          <BrandLockup size="md" />
          {stationMeta ? (
            <span className="font-mono-code text-[15px] text-[#4D5257]">
              {stationMeta}
            </span>
          ) : null}
        </div>

        {showStepper ? (
          <ol
            aria-label="Progress"
            className="mx-auto hidden list-none items-center gap-2.5 p-0 text-[17px] xl:flex"
          >
            {STAGES.map((stage, index) => {
              const isCompleted = index < activeIdx;
              const isCurrent = index === activeIdx;

              return (
                <li
                  key={stage.key}
                  className="flex items-center gap-2.5"
                  aria-current={isCurrent ? "step" : undefined}
                >
                  {index > 0 ? (
                    <span
                      aria-hidden="true"
                      className="h-[2px] w-7 bg-[#DEDAD1]"
                    />
                  ) : null}
                  <span
                    className={`flex items-center gap-2 ${
                      isCurrent
                        ? "font-bold text-[#1A1C1E]"
                        : isCompleted
                          ? "font-medium text-[#4D5257]"
                          : "font-medium text-[#63686D]"
                    }`}
                  >
                    {isCompleted ? (
                      <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#2B4596]">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth="4"
                          aria-hidden="true"
                        >
                          <path d="M5 12l5 5L20 7" />
                        </svg>
                      </span>
                    ) : isCurrent ? (
                      <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-[#2B4596]">
                        <span className="h-2 w-2 rounded-full bg-[#2B4596]" />
                      </span>
                    ) : (
                      <span className="inline-block h-[22px] w-[22px] rounded-full border-2 border-[#9A9C9E]" />
                    )}
                    {stage.label}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="mx-auto" />
        )}

        <div className="ml-auto flex items-center gap-4 lg:ml-0">
          {cameraLive ? (
            <span
              role="status"
              className="inline-flex items-center gap-2 rounded-full bg-[#F5F3EE] px-3 py-1.5 text-[14px] font-semibold text-[#1A1C1E]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#1A1C1E"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="3" y="7" width="13" height="10" rx="2" />
                <path d="M16 11l5-3v8l-5-3" />
              </svg>
              Camera on
            </span>
          ) : null}

          <label className="flex items-center gap-2 text-[15px] text-[#4D5257]">
            <span>Language</span>
            <select
              aria-label="Assessment language"
              value={language}
              disabled={languageDisabled}
              onChange={(event) =>
                onLanguageChange(event.target.value as LanguageCode)
              }
              className="h-[44px] cursor-pointer rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-2.5 text-[16px] font-semibold text-[#1A1C1E] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {SUPPORTED_LANGUAGES.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.nativeLabel}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={onOpenStaffExit}
            className="h-[44px] cursor-pointer rounded-[6px] border-0 bg-transparent px-3.5 text-[15px] font-medium text-[#4D5257] hover:bg-[#F5F3EE] hover:text-[#1A1C1E]"
          >
            Staff
          </button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 items-center justify-center px-6 py-6 lg:px-8">
        {children}
      </main>

      <footer className="flex min-h-[56px] shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#DEDAD1] bg-[#FFFFFF] px-6 py-2.5 text-[16px] text-[#4D5257] lg:px-8 lg:py-0">
        <span>
          Need help? Raise your hand. Someone from the desk will come to you.
        </span>

        <span role="status" className="inline-flex items-center gap-2">
          {isOnline && pendingDraftCount === 0 ? (
            <>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#1E6B4E]"
              />
              <span>Connected · answers saved as you go</span>
            </>
          ) : isOnline && pendingDraftCount > 0 ? (
            <>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#B8791F]"
              />
              <span>Saving buffered answers…</span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#B8791F]"
              />
              <span>
                Offline · answers saved on this station
                {pendingDraftCount > 0 ? ` (${pendingDraftCount})` : ""}
              </span>
            </>
          )}
        </span>
      </footer>
    </div>
  );
}
