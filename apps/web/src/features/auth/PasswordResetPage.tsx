import { resetConfirmSchema, resetRequestSchema } from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError } from "../../services/http";
import { confirmPasswordReset, requestPasswordReset } from "./authApi";
import {
  evaluatePasswordPolicy,
  PasswordPolicyFields,
} from "./PasswordPolicyFields";

export function PasswordResetPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get("token") ?? "").trim();

  const [email, setEmail] = useState("");
  const [requestDoneMessage, setRequestDoneMessage] = useState<string | null>(
    null
  );

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmDone, setConfirmDone] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);

  const requestMutation = useMutation({
    mutationFn: requestPasswordReset,
    onSuccess: (data) => {
      setFormError(null);
      setRequestDoneMessage(data.message);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Could not send password reset instructions."
      );
    },
  });

  const confirmMutation = useMutation({
    mutationFn: confirmPasswordReset,
    onSuccess: () => {
      setFormError(null);
      setConfirmDone(true);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Could not reset password. The link may have expired."
      );
    },
  });

  const handleRequestSubmit = (
    event: React.FormEvent<HTMLFormElement>
  ): void => {
    event.preventDefault();
    const parsed = resetRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? "Enter your work email address."
      );
      return;
    }
    setFormError(null);
    requestMutation.mutate(parsed.data.email);
  };

  const handleConfirmSubmit = (
    event: React.FormEvent<HTMLFormElement>
  ): void => {
    event.preventDefault();
    const policy = evaluatePasswordPolicy(password);
    if (!policy.isValid) {
      setFormError("Please meet all password requirements below.");
      return;
    }
    if (password !== confirmPassword) {
      setFormError("Passwords do not match.");
      return;
    }
    const parsed = resetConfirmSchema.safeParse({ token, password });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? "Invalid password reset token."
      );
      return;
    }
    setFormError(null);
    confirmMutation.mutate(parsed.data);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--paper)] px-5 py-12 text-[var(--ink)]">
      <div className="mb-8">
        <BrandLockup size="lg" />
      </div>

      <main className="w-full max-w-[440px] rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-9">
        {token ? (
          confirmDone ? (
            <div className="flex flex-col gap-4">
              <h1 className="m-0 text-[24px] font-bold">Password updated</h1>
              <p className="m-0 text-[15px] text-[var(--ink-2)]">
                Your password has been reset and previous sessions were closed.
              </p>
              <Link
                to="/auth"
                className="mt-2 inline-flex h-[52px] items-center justify-center rounded-[6px] bg-[var(--action)] px-5 text-[16px] font-semibold text-white no-underline hover:bg-[var(--action-hover)] hover:text-white"
              >
                Sign in
              </Link>
            </div>
          ) : (
            <>
              <h1 className="m-0 text-[24px] font-bold">Set a new password</h1>
              <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
                Choose a new password for your Alethia account.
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
                onSubmit={handleConfirmSubmit}
                noValidate
                className="flex flex-col gap-5"
              >
                <PasswordPolicyFields
                  password={password}
                  confirmPassword={confirmPassword}
                  onPasswordChange={setPassword}
                  onConfirmPasswordChange={setConfirmPassword}
                  disabled={confirmMutation.isPending}
                />

                <button
                  type="submit"
                  disabled={confirmMutation.isPending}
                  className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {confirmMutation.isPending
                    ? "Updating password..."
                    : "Update password"}
                </button>
              </form>
            </>
          )
        ) : requestDoneMessage ? (
          <div className="flex flex-col gap-4">
            <h1 className="m-0 text-[24px] font-bold">Check your email</h1>
            <p className="m-0 text-[15px] text-[var(--ink-2)]">
              {requestDoneMessage}
            </p>
            <Link
              to="/auth"
              className="mt-2 inline-flex h-[48px] items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-5 text-[15px] font-semibold text-[var(--ink)] no-underline hover:bg-[var(--paper)]"
            >
              Back to sign in
            </Link>
          </div>
        ) : (
          <>
            <h1 className="m-0 text-[24px] font-bold">Reset password</h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Enter your work email and we will issue a 15-minute password reset
              link if your account is active.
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
              onSubmit={handleRequestSubmit}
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
                  disabled={requestMutation.isPending}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@agency.gov.ng"
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[16px] font-normal text-[var(--ink)]"
                />
              </label>

              <button
                type="submit"
                disabled={requestMutation.isPending}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {requestMutation.isPending
                  ? "Sending reset link..."
                  : "Send reset link"}
              </button>
            </form>

            <div className="mt-4 text-[14px]">
              <Link to="/auth">Back to sign in</Link>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
