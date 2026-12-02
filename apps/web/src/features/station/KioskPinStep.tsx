import { useEffect, useId, useRef, useState } from "react";

export interface KioskPinStepProps {
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmitPin: (pin: string) => void;
  onClearError: () => void;
}

export function KioskPinStep({
  isSubmitting,
  errorMessage,
  onSubmitPin,
  onClearError,
}: KioskPinStepProps): React.JSX.Element {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pin, setPin] = useState("");
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleChange(raw: string): void {
    const digitsOnly = raw.replace(/\D/g, "").slice(0, 6);
    setPin(digitsOnly);
    if (errorMessage) {
      onClearError();
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (pin.length !== 6 || isSubmitting) return;
    onSubmitPin(pin);
  }

  const activeIndex = Math.min(pin.length, 5);

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-[640px] flex-col items-center rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-center sm:p-14"
    >
      <div className="mb-7">
        <h1 className="m-0 font-serif-display text-[40px] font-semibold leading-[1.15] text-[#1A1C1E]">
          Welcome.
        </h1>
        <p className="mt-3 mb-0 text-[22px] text-[#4D5257]">
          Type the 6-digit PIN you were given at the desk.
        </p>
      </div>

      <label
        htmlFor={inputId}
        className="sr-only"
      >
        Check-in PIN
      </label>

      <div
        className="relative mb-7 inline-flex cursor-text gap-2.5"
        onClick={() => inputRef.current?.focus()}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          maxLength={6}
          value={pin}
          disabled={isSubmitting}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          aria-label={`Check-in PIN, ${pin.length} of 6 digits entered`}
          className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
        />

        {Array.from({ length: 6 }, (_, idx) => {
          const digit = pin[idx] ?? "";
          const isCurrent = isFocused && idx === activeIndex;
          return (
            <span
              key={idx}
              aria-hidden="true"
              className={`flex h-20 w-12 items-center justify-center rounded-[6px] bg-[#FFFFFF] font-mono-code text-[40px] font-medium text-[#1A1C1E] sm:w-16 ${
                isCurrent
                  ? "border-2 border-[#2B4596]"
                  : "border border-[#9A9C9E]"
              }`}
            >
              {digit}
            </span>
          );
        })}
      </div>

      {errorMessage ? (
        <p
          role="alert"
          className="mb-5 w-full rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-3 text-[17px] font-medium text-[#962F1D]"
        >
          {errorMessage}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pin.length !== 6 || isSubmitting}
        className="inline-flex h-[64px] w-full cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-45"
      >
        {isSubmitting ? "Checking PIN…" : "Continue"}
      </button>

      <p className="mt-7 mb-0 text-[17px] text-[#4D5257]">
        PIN not working? It lasts 30 minutes. Raise your hand for a new one.
      </p>
    </form>
  );
}
