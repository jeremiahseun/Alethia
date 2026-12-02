import { useEffect, useState } from "react";

export interface KioskDoneStepProps {
  answeredCount: number;
  totalQuestions: number;
  voiceCount: number;
  totalVoicePrompts: number;
  onFinish: () => void;
}

const AUTO_CLEAR_SECONDS = 15;

export function KioskDoneStep({
  answeredCount,
  totalQuestions,
  voiceCount,
  totalVoicePrompts,
  onFinish,
}: KioskDoneStepProps): React.JSX.Element {
  const [secondsLeft, setSecondsLeft] = useState(AUTO_CLEAR_SECONDS);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onFinish();
      return;
    }

    const timer = window.setTimeout(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [secondsLeft, onFinish]);

  return (
    <section className="flex w-full max-w-[720px] flex-col items-center gap-5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-center sm:p-14">
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#E8ECF7]">
        <svg
          width="40"
          height="40"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#2B4596"
          strokeWidth="2.5"
          aria-hidden="true"
        >
          <path d="M5 12l5 5L20 7" />
        </svg>
      </span>

      <h1 className="m-0 font-serif-display text-[38px] font-semibold leading-tight text-[#1A1C1E] sm:text-[44px]">
        Thank you. You&apos;re done.
      </h1>

      <p className="m-0 max-w-[560px] text-[22px] text-[#4D5257]">
        Your answers have gone securely to a licensed clinician. Please take off
        the headset and leave it on the desk.
      </p>

      <p className="m-0 text-[18px] text-[#4D5257]">
        {answeredCount} of {totalQuestions} questions · {voiceCount} of{" "}
        {totalVoicePrompts} spoken answers
      </p>

      <button
        type="button"
        onClick={onFinish}
        className="mt-3 inline-flex h-[64px] min-w-[260px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473]"
      >
        Finish
      </button>

      <p role="status" className="m-0 text-[16px] text-[#4D5257]">
        This screen clears itself in{" "}
        <span className="font-mono-code text-[#1A1C1E]">{secondsLeft}</span>{" "}
        seconds.
      </p>
    </section>
  );
}
