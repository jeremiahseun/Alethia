import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmModal } from "../../components/ConfirmModal";
import { ApiError } from "../../services/http";
import { revokeAdminCertificate } from "./adminApi";

export interface RevokeCertModalProps {
  open: boolean;
  onClose: () => void;
  onRevoked: (message: string) => void;
}

export function RevokeCertModal({
  open,
  onClose,
  onRevoked,
}: RevokeCertModalProps): React.JSX.Element {
  const [certNumber, setCertNumber] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: ({ idOrCert, why }: { idOrCert: string; why: string }) =>
      revokeAdminCertificate(idOrCert, why),
    onSuccess: (res) => {
      setCertNumber("");
      setReason("");
      setFormError(null);
      onRevoked(
        `Revoked certificate ${res.certificateNumber} (${res.revokedAtWAT}).`
      );
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiError ? err.message : "Could not revoke certificate."
      );
    },
  });

  const handleConfirm = (): void => {
    const trimmedCert = certNumber.trim();
    const trimmedReason = reason.trim();
    if (!trimmedCert) {
      setFormError("Enter the certificate number or determination ID.");
      return;
    }
    if (trimmedReason.length < 5) {
      setFormError("Enter a revocation reason (at least 5 characters).");
      return;
    }
    setFormError(null);
    mutation.mutate({ idOrCert: trimmedCert, why: trimmedReason });
  };

  return (
    <ConfirmModal
      open={open}
      title="Revoke fitness certificate"
      description="Revoking a certificate immediately marks it invalid on the public verification portal and in the agency roster. This action is logged."
      confirmLabel="Revoke certificate"
      tone="danger"
      isLoading={mutation.isPending}
      onConfirm={handleConfirm}
      onCancel={() => {
        if (!mutation.isPending) {
          setFormError(null);
          onClose();
        }
      }}
    >
      <div className="flex flex-col gap-3">
        {formError ? (
          <p role="alert" className="m-0 text-[13px] text-[var(--unfit-fg)]">
            {formError}
          </p>
        ) : null}

        <label className="flex flex-col gap-1 text-[14px] font-semibold">
          Certificate number
          <input
            type="text"
            value={certNumber}
            onChange={(e) => setCertNumber(e.target.value)}
            placeholder="e.g. ALT-2026-000142"
            className="font-mono-code h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[14px] font-normal uppercase text-[var(--ink)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-[14px] font-semibold">
          Reason for revocation
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Issued in error or superseded following incident review."
            className="w-full resize-y rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] p-2.5 text-[14px] font-normal text-[var(--ink)]"
          />
        </label>
      </div>
    </ConfirmModal>
  );
}
