import { formatDateTimeWAT } from "@alethia/shared";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError } from "../../services/http";
import {
  type AdminDirectoryAgency,
  type AdminDirectoryCenter,
  type AdminDirectoryUser,
  updateAdminCenter,
  updateAdminUser,
} from "./adminApi";

export type ManageTarget =
  | { kind: "user"; user: AdminDirectoryUser }
  | { kind: "center"; center: AdminDirectoryCenter }
  | { kind: "agency"; agency: AdminDirectoryAgency; adminUser: AdminDirectoryUser | null };

export interface ManageModalProps {
  target: ManageTarget | null;
  onClose: () => void;
  onUpdated: (message: string) => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function ManageModal({
  target,
  onClose,
  onUpdated,
}: ManageModalProps): React.JSX.Element | null {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [licenseInput, setLicenseInput] = useState("");
  const [exitCodeInput, setExitCodeInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setFormError(null);
    setExitCodeInput("");
    if (target.kind === "user") {
      setLicenseInput(target.user.licenseNumber ?? "");
    } else {
      setLicenseInput("");
    }
  }, [target]);

  const userMutation = useMutation({
    mutationFn: ({
      userId,
      payload,
    }: {
      userId: string;
      payload: Parameters<typeof updateAdminUser>[1];
      msg: string;
    }) => updateAdminUser(userId, payload),
    onSuccess: (_res, vars) => {
      setFormError(null);
      onUpdated(vars.msg);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not update account."
      );
    },
  });

  const centerMutation = useMutation({
    mutationFn: ({
      centerId,
      payload,
    }: {
      centerId: string;
      payload: Parameters<typeof updateAdminCenter>[1];
      msg: string;
    }) => updateAdminCenter(centerId, payload),
    onSuccess: (_res, vars) => {
      setFormError(null);
      onUpdated(vars.msg);
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not update CBT centre."
      );
    },
  });

  const isBusy = userMutation.isPending || centerMutation.isPending;

  useEffect(() => {
    if (!target) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const timer = window.requestAnimationFrame(() => {
      const first =
        dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      first?.focus();
    });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (!isBusy) {
          event.preventDefault();
          onClose();
        }
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [target, isBusy, onClose]);

  if (!target) return null;

  const title =
    target.kind === "center"
      ? `Manage ${target.center.name}`
      : target.kind === "agency"
        ? `Manage ${target.agency.name}`
        : `Manage ${target.user.name}`;

  const renderUserControls = (u: AdminDirectoryUser): React.JSX.Element => {
    const isSuspended = !u.isActive || u.accountStatus === "suspended";
    const isClinician = u.role === "clinician";
    const isLicenceVerified = Boolean(u.licenceVerifiedAt);

    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-[6px] bg-[var(--surface-subtle)] p-3.5 text-[14px]">
          <p className="m-0 font-semibold text-[var(--ink)]">{u.name}</p>
          <p className="mt-0.5 mb-0 text-[var(--ink-2)]">{u.email}</p>
          <p className="mt-1 mb-0 text-[13px] text-[var(--ink-2)]">
            Status: <strong className="text-[var(--ink)]">{u.accountStatus}</strong> ·
            2FA: <strong className="text-[var(--ink)]">{u.mfaEnabled ? "On" : "Off"}</strong>
          </p>
        </div>

        {isClinician ? (
          <div className="flex flex-col gap-2.5 rounded-[6px] border border-[var(--line)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold">
                Licence verification ({u.licensingBody ?? "MDCN/NACCP"})
              </span>
              <span className="text-[13px] text-[var(--ink-2)]">
                {isLicenceVerified
                  ? `Verified ${formatDateTimeWAT(u.licenceVerifiedAt)}`
                  : "Pending verification"}
              </span>
            </div>
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Licence number
              <input
                type="text"
                value={licenseInput}
                onChange={(e) => setLicenseInput(e.target.value)}
                className="font-mono-code h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[14px] font-normal text-[var(--ink)]"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isBusy || licenseInput.trim().length < 4}
                onClick={() =>
                  userMutation.mutate({
                    userId: u.id,
                    payload: {
                      verifyLicence: true,
                      licenseNumber: licenseInput.trim(),
                    },
                    msg: `Verified licence for ${u.name}.`,
                  })
                }
                className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-4 text-[14px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isLicenceVerified ? "Re-verify & save licence" : "Verify licence now"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--line)] p-3.5">
          <div>
            <p className="m-0 text-[14px] font-semibold">
              {isSuspended ? "Reactivate account" : "Suspend account"}
            </p>
            <p className="m-0 text-[13px] text-[var(--ink-2)]">
              {isSuspended
                ? "Restore sign-in access for this user."
                : "Immediately revokes active sessions and blocks sign-in."}
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              userMutation.mutate({
                userId: u.id,
                payload: { isActive: isSuspended },
                msg: isSuspended
                  ? `Reactivated ${u.name}.`
                  : `Suspended ${u.name}.`,
              })
            }
            className={`inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] px-4 text-[14px] font-semibold disabled:cursor-not-allowed disabled:opacity-55 ${
              isSuspended
                ? "border-0 bg-[#1E6B4E] text-white"
                : "border border-[#962F1D] bg-[var(--surface)] text-[#962F1D] hover:bg-[var(--unfit-bg)]"
            }`}
          >
            {isSuspended ? "Reactivate" : "Suspend"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 px-5 py-16"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[520px] overflow-hidden rounded-[10px] bg-[var(--surface)] text-[var(--ink)] shadow-[0_20px_60px_rgba(0,0,0,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-5">
          <h2 id={titleId} className="m-0 text-[20px] font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            className="flex h-11 w-11 cursor-pointer items-center justify-center border-0 bg-transparent text-[var(--ink)]"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="flex flex-col gap-4 px-6 py-5">
          {formError ? (
            <div
              role="alert"
              className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
            >
              {formError}
            </div>
          ) : null}

          {target.kind === "user" ? (
            renderUserControls(target.user)
          ) : target.kind === "agency" ? (
            <div className="flex flex-col gap-4">
              <div className="rounded-[6px] bg-[var(--surface-subtle)] p-3.5 text-[14px]">
                <p className="m-0 font-semibold">{target.agency.name}</p>
                <p className="mt-0.5 mb-0 text-[var(--ink-2)]">
                  {target.agency.serviceType} · {target.agency.state} ·{" "}
                  <span className="font-mono-code">{target.agency.code}</span> ·{" "}
                  {target.agency.officerCount} officers
                </p>
              </div>
              {target.adminUser ? (
                renderUserControls(target.adminUser)
              ) : (
                <p className="m-0 text-[14px] text-[var(--ink-2)]">
                  No agency administrator user linked yet.
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="rounded-[6px] bg-[var(--surface-subtle)] p-3.5 text-[14px]">
                <p className="m-0 font-semibold">{target.center.name}</p>
                <p className="mt-0.5 mb-0 text-[var(--ink-2)]">
                  {target.center.address} · {target.center.state} ·{" "}
                  {target.center.workstationCount} workstations
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-[6px] border border-[var(--line)] p-3.5">
                <div>
                  <p className="m-0 text-[14px] font-semibold">
                    Accreditation status
                  </p>
                  <p className="m-0 text-[13px] text-[var(--ink-2)]">
                    {target.center.isActive
                      ? "Centre is accredited and visible for booking."
                      : "Centre is suspended from new bookings."}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    centerMutation.mutate({
                      centerId: target.center.id,
                      payload: { isActive: !target.center.isActive },
                      msg: target.center.isActive
                        ? `Deactivated ${target.center.name}.`
                        : `Accredited ${target.center.name}.`,
                    })
                  }
                  className={`inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] px-4 text-[14px] font-semibold ${
                    target.center.isActive
                      ? "border border-[#962F1D] bg-[var(--surface)] text-[#962F1D] hover:bg-[var(--unfit-bg)]"
                      : "border-0 bg-[#1E6B4E] text-white"
                  }`}
                >
                  {target.center.isActive ? "Deactivate" : "Reactivate"}
                </button>
              </div>

              <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--line)] p-3.5">
                <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                  Rotate kiosk staff exit code (6–12 digits)
                  <input
                    type="text"
                    inputMode="numeric"
                    value={exitCodeInput}
                    onChange={(e) => setExitCodeInput(e.target.value)}
                    placeholder="e.g. 482910"
                    className="font-mono-code h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                  />
                </label>
                <div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (!/^\d{6,12}$/.test(exitCodeInput.trim())) {
                        setFormError("Staff exit code must be 6–12 digits.");
                        return;
                      }
                      centerMutation.mutate({
                        centerId: target.center.id,
                        payload: { staffExitCode: exitCodeInput.trim() },
                        msg: `Rotated staff exit code for ${target.center.name}.`,
                      });
                    }}
                    className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-4 text-[14px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
                  >
                    Update exit code
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-[var(--line)] bg-[var(--surface-subtle)] px-6 py-4">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-[18px] text-[15px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
