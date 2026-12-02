import { mfaSetupConfirmSchema } from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError } from "../../services/http";
import { useAuthStore } from "../../stores/authStore";
import {
  confirmMfaSetup,
  requestMfaSetup,
  roleHomePath,
  type MfaSetupResponse,
} from "./authApi";

export function MfaSetupPage(): React.JSX.Element {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const [setupData, setSetupData] = useState<MfaSetupResponse | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setIsInitializing(true);
    requestMfaSetup()
      .then((data) => {
        if (cancelled) return;
        setSetupError(null);
        setSetupData(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSetupError(
          err instanceof ApiError
            ? err.message
            : "Could not start authenticator setup."
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsInitializing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const confirmMutation = useMutation({
    mutationFn: confirmMfaSetup,
    onSuccess: (data) => {
      setConfirmError(null);
      if (data.user) {
        setUser(data.user);
      }
      setRecoveryCodes(data.recoveryCodes);
    },
    onError: (err) => {
      setConfirmError(
        err instanceof ApiError
          ? err.message
          : "Could not verify the 6-digit code."
      );
    },
  });

  const handleCopySecret = async (): Promise<void> => {
    if (!setupData) return;
    try {
      await navigator.clipboard.writeText(setupData.secret);
      setCopiedSecret(true);
    } catch {
      setCopiedSecret(false);
    }
  };

  const handleCopyRecoveryCodes = async (): Promise<void> => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopiedCodes(true);
    } catch {
      setCopiedCodes(false);
    }
  };

  const handleConfirmSubmit = (
    event: React.FormEvent<HTMLFormElement>
  ): void => {
    event.preventDefault();
    if (!setupData) return;
    const parsed = mfaSetupConfirmSchema.safeParse({
      secret: setupData.secret,
      code,
    });
    if (!parsed.success) {
      setConfirmError(
        parsed.error.issues[0]?.message ??
          "Enter the 6-digit code from your authenticator app."
      );
      return;
    }
    setConfirmError(null);
    confirmMutation.mutate(parsed.data);
  };

  const handleContinueToPortal = (): void => {
    if (user) {
      navigate(roleHomePath(user.role), { replace: true });
      return;
    }
    navigate("/auth", { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--paper)] px-5 py-12 text-[var(--ink)]">
      <div className="mb-8">
        <BrandLockup size="lg" />
      </div>

      <main className="w-full max-w-[480px] rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-9">
        {!recoveryCodes ? (
          <>
            <h1 className="m-0 text-[24px] font-bold">
              Set up two-step verification
            </h1>
            <p className="mt-1.5 mb-6 text-[15px] text-[var(--ink-2)]">
              Clinician and admin accounts require an authenticator app before
              opening clinical records or governance tools.
            </p>

            {setupError ? (
              <div
                role="alert"
                className="mb-5 rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] text-[var(--unfit-fg)]"
              >
                {setupError}
              </div>
            ) : null}

            {isInitializing && !setupData ? (
              <p className="m-0 text-[15px] text-[var(--ink-2)]">
                Generating your authenticator key...
              </p>
            ) : null}

            {setupData ? (
              <div className="flex flex-col gap-5">
                <div className="rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
                  <p className="m-0 text-[13px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-2)]">
                    1. Add key to your authenticator app
                  </p>
                  <p className="mt-2 mb-3 text-[14px] text-[var(--ink-2)]">
                    Enter this setup key manually in Google Authenticator,
                    1Password, or Microsoft Authenticator:
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5">
                    <code className="font-mono-code break-all text-[15px] font-medium text-[var(--ink)]">
                      {setupData.secret}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopySecret()}
                      className="min-h-[36px] cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
                    >
                      {copiedSecret ? "Copied" : "Copy key"}
                    </button>
                  </div>

                  <details className="mt-3 text-[13px] text-[var(--ink-2)]">
                    <summary className="cursor-pointer font-semibold text-[var(--action)]">
                      Show otpauth URI
                    </summary>
                    <p className="font-mono-code mt-2 mb-0 break-all rounded-[6px] border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[12px]">
                      {setupData.otpauthUri}
                    </p>
                  </details>
                </div>

                {confirmError ? (
                  <div
                    role="alert"
                    className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-3 text-[14px] font-medium text-[var(--unfit-fg)]"
                  >
                    {confirmError}
                  </div>
                ) : null}

                <form
                  onSubmit={handleConfirmSubmit}
                  noValidate
                  className="flex flex-col gap-4"
                >
                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    2. Enter the 6-digit code to confirm
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={7}
                      required
                      value={code}
                      disabled={confirmMutation.isPending}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="000 000"
                      className="font-mono-code h-16 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-4 text-center text-[32px] font-medium tracking-[0.2em] text-[var(--ink)]"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={confirmMutation.isPending}
                    className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {confirmMutation.isPending
                      ? "Confirming..."
                      : "Enable two-step verification"}
                  </button>
                </form>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex flex-col gap-5">
            <div>
              <h1 className="m-0 text-[24px] font-bold">
                Save your recovery codes
              </h1>
              <p className="mt-1.5 mb-0 text-[15px] text-[var(--ink-2)]">
                Store these 8 one-time recovery codes somewhere safe. Each code
                can be used once if you lose access to your authenticator app.
              </p>
            </div>

            <div className="rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-4">
              <div className="grid grid-cols-2 gap-2.5">
                {recoveryCodes.map((rc) => (
                  <div
                    key={rc}
                    className="font-mono-code rounded-[6px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-center text-[15px] font-medium text-[var(--ink)]"
                  >
                    {rc}
                  </div>
                ))}
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleCopyRecoveryCodes()}
                  className="min-h-[36px] cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
                >
                  {copiedCodes ? "Copied all codes" : "Copy all codes"}
                </button>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-[14px] text-[var(--ink)]">
              <input
                type="checkbox"
                checked={savedConfirmed}
                onChange={(e) => setSavedConfirmed(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--action)]"
              />
              <span>
                I have saved these 8 recovery codes in a safe place.
              </span>
            </label>

            <button
              type="button"
              disabled={!savedConfirmed}
              onClick={handleContinueToPortal}
              className="h-[52px] cursor-pointer rounded-[6px] border-0 bg-[var(--action)] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Continue to portal
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
