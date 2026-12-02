import { useState } from "react";

export interface PasswordPolicyFieldsProps {
  password: string;
  confirmPassword: string;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  passwordLabel?: string;
  confirmLabel?: string;
  disabled?: boolean;
}

export function evaluatePasswordPolicy(password: string): {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  isValid: boolean;
} {
  const minLength = password.length >= 10 && password.length <= 128;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  return {
    minLength,
    hasUpper,
    hasLower,
    hasDigit,
    isValid: minLength && hasUpper && hasLower && hasDigit,
  };
}

export function PasswordPolicyFields({
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  passwordLabel = "New password",
  confirmLabel = "Confirm password",
  disabled = false,
}: PasswordPolicyFieldsProps): React.JSX.Element {
  const [showPassword, setShowPassword] = useState(false);
  const checks = evaluatePasswordPolicy(password);
  const mismatch =
    confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="new-password" className="text-[14px] font-semibold">
          {passwordLabel}
        </label>
        <div className="flex overflow-hidden rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)]">
          <input
            id="new-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            disabled={disabled}
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            className="h-[46px] min-w-0 flex-1 border-0 px-3.5 text-[16px] text-[var(--ink)] focus:outline-none"
          />
          <button
            type="button"
            aria-pressed={showPassword}
            onClick={() => setShowPassword((prev) => !prev)}
            className="cursor-pointer border-0 border-l border-[var(--line)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--action)] hover:bg-[var(--paper)]"
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>
      </div>

      <ul
        aria-label="Password requirements"
        className="m-0 grid list-none grid-cols-1 gap-1.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--ink-2)]"
      >
        <li className={checks.minLength ? "font-semibold text-[#1E6B4E]" : ""}>
          {checks.minLength ? "✓" : "○"} At least 10 characters
        </li>
        <li className={checks.hasUpper ? "font-semibold text-[#1E6B4E]" : ""}>
          {checks.hasUpper ? "✓" : "○"} One uppercase letter (A–Z)
        </li>
        <li className={checks.hasLower ? "font-semibold text-[#1E6B4E]" : ""}>
          {checks.hasLower ? "✓" : "○"} One lowercase letter (a–z)
        </li>
        <li className={checks.hasDigit ? "font-semibold text-[#1E6B4E]" : ""}>
          {checks.hasDigit ? "✓" : "○"} One number (0–9)
        </li>
      </ul>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="confirm-password" className="text-[14px] font-semibold">
          {confirmLabel}
        </label>
        <input
          id="confirm-password"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          required
          disabled={disabled}
          value={confirmPassword}
          onChange={(e) => onConfirmPasswordChange(e.target.value)}
          className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[16px] text-[var(--ink)]"
        />
        {mismatch ? (
          <p className="m-0 text-[13px] font-medium text-[#962F1D]">
            Passwords do not match.
          </p>
        ) : null}
      </div>
    </div>
  );
}
