import type { ChoiceAnswer, LanguageCode } from "@alethia/shared";
import { useId } from "react";
import type { StationQuestion } from "./stationApi";

export interface KioskQuestionsStepProps {
  questions: StationQuestion[];
  currentIndex: number;
  answers: Record<number, string>;
  language: LanguageCode;
  isSaving: boolean;
  errorMessage: string | null;
  onSelectChoice: (questionId: number, value: ChoiceAnswer) => void;
  onChangeText: (questionId: number, value: string) => void;
  onBack: () => void;
  onNext: () => void;
}

const CHOICE_OPTIONS: readonly ChoiceAnswer[] = ["Yes", "Sometimes", "No"];

const CHOICE_LABELS: Record<LanguageCode, Record<ChoiceAnswer, string>> = {
  en: { Yes: "Yes", Sometimes: "Sometimes", No: "No" },
  pcm: { Yes: "Yes", Sometimes: "Sometimes", No: "No" },
  yo: {
    Yes: "Bẹ́ẹ̀ ni (Yes)",
    Sometimes: "Nígbà míì (Sometimes)",
    No: "Rárá (No)",
  },
  ha: {
    Yes: "Eh (Yes)",
    Sometimes: "Wani lokaci (Sometimes)",
    No: "A'a (No)",
  },
  ig: {
    Yes: "Ee (Yes)",
    Sometimes: "Mgbe ụfọdụ (Sometimes)",
    No: "Mba (No)",
  },
};

export function KioskQuestionsStep({
  questions,
  currentIndex,
  answers,
  language,
  isSaving,
  errorMessage,
  onSelectChoice,
  onChangeText,
  onBack,
  onNext,
}: KioskQuestionsStepProps): React.JSX.Element {
  const textareaId = useId();
  const question = questions[currentIndex];

  if (!question) {
    return (
      <div className="rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-10 text-[20px] text-[#4D5257]">
        Loading questions…
      </div>
    );
  }

  const total = questions.length;
  const currentValue = answers[question.id] ?? "";
  const isAnswered = currentValue.trim().length > 0;
  const progressPct = total > 0 ? Math.round(((currentIndex + 1) / total) * 100) : 0;
  const localizedChoices = CHOICE_LABELS[language];

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-5">
      <div className="flex items-center gap-5">
        <p className="m-0 whitespace-nowrap text-[19px] font-semibold text-[#1A1C1E]">
          Question {currentIndex + 1} of {total}
        </p>
        <div
          role="progressbar"
          aria-valuenow={currentIndex + 1}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-label="Questions answered"
          className="h-2 flex-1 overflow-hidden rounded-full bg-[#DEDAD1]"
        >
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full bg-[#2B4596] transition-[width] duration-200"
          />
        </div>
      </div>

      {question.questionType === "text" ? (
        <div className="flex flex-col gap-4 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] px-8 py-7 sm:px-10 sm:py-8">
          <label
            htmlFor={textareaId}
            className="text-[26px] font-semibold leading-[1.35] text-[#1A1C1E] sm:text-[30px]"
          >
            {question.prompt}
          </label>
          <textarea
            id={textareaId}
            rows={5}
            value={currentValue}
            onChange={(event) =>
              onChangeText(question.id, event.target.value)
            }
            placeholder="Type your answer here…"
            className="w-full resize-none rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-[18px] py-4 text-[22px] leading-[1.5] text-[#1A1C1E]"
          />
          <div className="flex justify-between text-[16px] text-[#4D5257]">
            <span>A few sentences is enough. Spelling doesn&apos;t matter.</span>
          </div>
        </div>
      ) : (
        <>
          <div className="rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] px-8 py-7 sm:px-10 sm:py-8">
            <p className="m-0 text-[28px] font-semibold leading-[1.35] text-[#1A1C1E] sm:text-[32px]">
              {question.prompt}
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Your answer"
            className="flex flex-col gap-2.5"
          >
            {CHOICE_OPTIONS.map((optionValue) => {
              const selected = currentValue === optionValue;
              return (
                <button
                  key={optionValue}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onSelectChoice(question.id, optionValue)}
                  className={`flex min-h-[64px] cursor-pointer items-center justify-between rounded-[6px] px-7 text-left text-[24px] font-semibold text-[#1A1C1E] ${
                    selected
                      ? "border-2 border-[#2B4596] bg-[#E8ECF7]"
                      : "border border-[#9A9C9E] bg-[#FFFFFF] hover:bg-[#FAF9F6]"
                  }`}
                >
                  <span>{localizedChoices[optionValue]}</span>
                  {selected ? (
                    <svg
                      width="28"
                      height="28"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#2B4596"
                      strokeWidth="2.5"
                      aria-hidden="true"
                    >
                      <path d="M5 12l5 5L20 7" />
                    </svg>
                  ) : null}
                </button>
              );
            })}
          </div>
        </>
      )}

      {errorMessage ? (
        <p
          role="alert"
          className="m-0 rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-3 text-[17px] font-medium text-[#962F1D]"
        >
          {errorMessage}
        </p>
      ) : null}

      <div className="flex justify-between gap-4">
        <button
          type="button"
          disabled={currentIndex === 0 || isSaving}
          onClick={onBack}
          className="inline-flex h-[64px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-8 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Back
        </button>

        <button
          type="button"
          disabled={!isAnswered || isSaving}
          onClick={onNext}
          className="inline-flex h-[64px] min-w-[200px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSaving ? "Saving…" : "Next"}
        </button>
      </div>
    </div>
  );
}
