import {
  loginRequestSchema,
  mfaRecoveryRequestSchema,
  mfaVerifyRequestSchema,
} from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError } from "../../services/http";
import { useAuthStore } from "../../stores/authStore";
import {
  loginRequest,
  roleHomePath,
  verifyMfaCode,
  verifyMfaRecoveryCode,
} from "./authApi";

type SignInStep = "creds" | "totp" | "recovery";

export function SignInPage(): React.JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isIdleReason = searchParams.get("reason") === "idle";
  const setUser = useAuthStore((s) => s.setUser);

  const [step, setStep] = useState<SignInStep>("creds");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const loginMutation = useMutation({
    mutationFn: loginRequest,
    onSuccess: (data) => {
      setFormError(null);
      setUser(data.user);
      if (data.mfaSetupRequired) {
        navigate("/mfa-setup", { replace: true });
        return;
      }
      if (data.mfaRequired) {
        setTotpCode("");
        setRecoveryCode("");
        setStep("totp");
        return;
      }
      navigate(roleHomePath(data.user.role), { replace: true });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to sign in right now. Please try again."
      );
    },
  });

  const totpMutation = useMutation({
    mutationFn: verifyMfaCode,
    onSuccess: (data) => {
      setFormError(null);
      setUser(data.user);
      navigate(roleHomePath(data.user.role), { replace: true });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to verify authenticator code."
      );
    },
  });

  const recoveryMutation = useMutation({
    mutationFn: verifyMfaRecoveryCode,
    onSuccess: (data) => {
      setFormError(null);
      setUser(data.user);
      navigate(roleHomePath(data.user.role), { replace: true });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to verify recovery code."
      );
    },
  });

  const handleCredsSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? "Enter a valid email and password."
      );
      return;
    }
    setFormError(null);
    loginMutation.mutate(parsed.data);
  };

  const handleTotpSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = mfaVerifyRequestSchema.safeParse({ code: totpCode });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ??
          "Enter the 6-digit authenticator code."
      );
      return;
    }
    setFormError(null);
    totpMutation.mutate(parsed.data.code);
  };

  const handleRecoverySubmit = (
    event: React.FormEvent<HTMLFormElement>
  ): void => {
    event.preventDefault();
    const parsed = mfaRecoveryRequestSchema.safeParse({ recoveryCode });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? "Enter a valid recovery code."
      );
      return;
    }
    setFormError(null);
    recoveryMutation.mutate(parsed.data.recoveryCode);
  };

  const isBusy =
    loginMutation.isPending ||
    totpMutation.isPending ||
    recoveryMutation.isPending;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--paper)] px-5 py-12 text-[var(--ink)]">
      <div className="mb-8">
        <BrandLockup size="lg" />
      </div>

      <main className="w-full max-w-[420px] rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-9">
        {step === "creds" ? (
          <>
            <h1 className="m-0 text-[24px] font-bold">Staff sign in</h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Agencies, invigilators and clinicians. We open the right portal for
              your account.
            </p>

            {isIdleReason ? (
              <div
                role="status"
                className="mb-5 rounded-[6px] bg-[var(--action-tint)] px-3.5 py-3 text-[14px] text-[var(--action-hover)]"
              >
                Your session ended after 30 minutes. Sign in to pick up where you
                left off.
              </div>
            ) : null}

            {formError ? (
              <div
                role="alert"
                className="mb-5 rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] font-medium text-[var(--unfit-fg)]"
              >
                {formError}
              </div>
            ) : null}

            <form
              onSubmit={handleCredsSubmit}
              noValidate
              className="flex flex-col gap-[18px]"
            >
              <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                Work email
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  disabled={isBusy}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@agency.gov.ng"
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[16px] font-normal text-[var(--ink)]"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[14px]">
                  <label htmlFor="pw" className="font-semibold">
                    Password
                  </label>
                  <Link to="/reset-password" className="text-[14px]">
                    Forgot password?
                  </Link>
                </div>

                <div className="flex overflow-hidden rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)]">
                  <input
                    id="pw"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    disabled={isBusy}
                    onChange={(e) => setPassword(e.target.value)}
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

              <button
                type="submit"
                disabled={isBusy}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loginMutation.isPending ? "Signing in..." : "Sign in"}
              </button>
            </form>
          </>
        ) : null}

        {step === "totp" ? (
          <>
            <h1 className="m-0 text-[24px] font-bold">
              Enter your 6-digit code
            </h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Clinician and admin accounts need a second step. Open your
              authenticator app.
            </p>

            {formError ? (
              <div
                role="alert"
                className="mb-5 rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] font-medium text-[var(--unfit-fg)]"
              >
                {formError}
              </div>
            ) : null}

            <form
              onSubmit={handleTotpSubmit}
              noValidate
              className="flex flex-col gap-[18px]"
            >
              <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                Authenticator code
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  required
                  autoFocus
                  value={totpCode}
                  disabled={isBusy}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000 000"
                  className="font-mono-code h-16 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-4 text-center text-[32px] font-medium tracking-[0.2em] text-[var(--ink)]"
                />
              </label>

              <button
                type="submit"
                disabled={isBusy}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {totpMutation.isPending
                  ? "Verifying..."
                  : "Verify and continue"}
              </button>
            </form>

            <div className="mt-4 flex items-center justify-between text-[14px]">
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setStep("creds");
                }}
                className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--action)] hover:text-[var(--action-hover)]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setStep("recovery");
                }}
                className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--action)] hover:text-[var(--action-hover)]"
              >
                Use a recovery code
              </button>
            </div>
          </>
        ) : null}

        {step === "recovery" ? (
          <>
            <h1 className="m-0 text-[24px] font-bold">Use a recovery code</h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Enter one of the 8 single-use recovery codes saved when you set up
              your authenticator.
            </p>

            {formError ? (
              <div
                role="alert"
                className="mb-5 rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] font-medium text-[var(--unfit-fg)]"
              >
                {formError}
              </div>
            ) : null}

            <form
              onSubmit={handleRecoverySubmit}
              noValidate
              className="flex flex-col gap-[18px]"
            >
              <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                Recovery code
                <input
                  type="text"
                  autoComplete="off"
                  required
                  autoFocus
                  value={recoveryCode}
                  disabled={isBusy}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX"
                  className="font-mono-code h-14 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-4 text-center text-[20px] font-medium tracking-[0.12em] text-[var(--ink)] uppercase"
                />
              </label>

              <button
                type="submit"
                disabled={isBusy}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {recoveryMutation.isPending
                  ? "Verifying..."
                  : "Verify and continue"}
              </button>
            </form>

            <div className="mt-4 flex items-center justify-between text-[14px]">
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setStep("totp");
                }}
                className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--action)] hover:text-[var(--action-hover)]"
              >
                Back to 6-digit code
              </button>
            </div>
          </>
        ) : null}
      </main>

      <p className="mt-6 text-center text-[14px] text-[var(--ink-2)]">
        Checking an officer&apos;s certificate?{" "}
        <Link to="/verify">Verify it here</Link> — no sign-in needed.
      </p>
    </div>
  );
}
