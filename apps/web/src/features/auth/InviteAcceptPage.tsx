import { inviteAcceptRequestSchema } from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError } from "../../services/http";
import { acceptInvite } from "./authApi";
import {
  evaluatePasswordPolicy,
  PasswordPolicyFields,
} from "./PasswordPolicyFields";

export function InviteAcceptPage(): React.JSX.Element {
  const params = useParams<{ token?: string }>();
  const [searchParams] = useSearchParams();
  const token = (params.token ?? searchParams.get("token") ?? "").trim();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [completedStatus, setCompletedStatus] = useState<
    "active" | "pending_licence" | null
  >(null);

  const acceptMutation = useMutation({
    mutationFn: acceptInvite,
    onSuccess: (data) => {
      setFormError(null);
      setCompletedStatus(data.accountStatus);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Could not activate your invitation. The link may have expired."
      );
    },
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!token) {
      setFormError("Invitation token is missing from this link.");
      return;
    }
    const policy = evaluatePasswordPolicy(password);
    if (!policy.isValid) {
      setFormError("Please meet all password requirements below.");
      return;
    }
    if (password !== confirmPassword) {
      setFormError("Passwords do not match.");
      return;
    }
    const parsed = inviteAcceptRequestSchema.safeParse({ token, password });
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? "Invalid invitation details."
      );
      return;
    }
    setFormError(null);
    acceptMutation.mutate(parsed.data);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--paper)] px-5 py-12 text-[var(--ink)]">
      <div className="mb-8">
        <BrandLockup size="lg" />
      </div>

      <main className="w-full max-w-[440px] rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-9">
        {completedStatus ? (
          <div className="flex flex-col gap-4">
            <h1 className="m-0 text-[24px] font-bold">Account activated</h1>
            <p className="m-0 text-[15px] text-[var(--ink-2)]">
              {completedStatus === "pending_licence"
                ? "Your password is set. An operations administrator will verify your clinical licence before you can review cases."
                : "Your password is set and your account is ready."}
            </p>
            <Link
              to="/auth"
              className="mt-2 inline-flex h-[52px] items-center justify-center rounded-[6px] bg-[var(--action)] px-5 text-[16px] font-semibold text-white no-underline hover:bg-[var(--action-hover)] hover:text-white"
            >
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            <h1 className="m-0 text-[24px] font-bold">Accept invitation</h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Choose a strong password to finish setting up your Alethia staff
              account.
            </p>

            {!token ? (
              <div
                role="alert"
                className="mb-5 rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] text-[var(--unfit-fg)]"
              >
                This invitation link is incomplete. Ask your administrator for a
                new invite link.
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
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col gap-5"
            >
              <PasswordPolicyFields
                password={password}
                confirmPassword={confirmPassword}
                onPasswordChange={setPassword}
                onConfirmPasswordChange={setConfirmPassword}
                passwordLabel="Create password"
                disabled={acceptMutation.isPending || !token}
              />

              <button
                type="submit"
                disabled={acceptMutation.isPending || !token}
                className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {acceptMutation.isPending
                  ? "Activating account..."
                  : "Set password and continue"}
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
