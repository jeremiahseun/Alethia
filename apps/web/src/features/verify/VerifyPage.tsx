import { certIdParamSchema, type VerifyResponse } from "@alethia/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { ApiError, apiFetch } from "../../services/http";

function fetchCertificateVerification(
  certId: string,
  signal?: AbortSignal
): Promise<VerifyResponse> {
  return apiFetch<VerifyResponse>(
    `/api/verify/${encodeURIComponent(certId)}`,
    { signal, skipAuthRedirect: true }
  );
}

interface StatusBannerMeta {
  title: string;
  subtitle: string;
  bg: string;
  fg: string;
  dateLabel: string;
  dateValue: string;
}

function getStatusMeta(result: VerifyResponse): StatusBannerMeta | null {
  switch (result.status) {
    case "valid":
      return {
        title: "Valid",
        subtitle: "Fit for duty",
        bg: "#E3F1EA",
        fg: "#1E6B4E",
        dateLabel: "Valid until",
        dateValue: result.validUntilWAT ?? "—",
      };
    case "expired":
      return {
        title: "Expired",
        subtitle: "Renewal was due — not current",
        bg: "#FBF0DC",
        fg: "#7A4F08",
        dateLabel: "Expired on",
        dateValue: result.validUntilWAT ?? "—",
      };
    case "revoked":
      return {
        title: "No longer active",
        subtitle: "Withdrawn or replaced by a newer decision",
        bg: "#F7E4DE",
        fg: "#962F1D",
        dateLabel: "Withdrawn on",
        dateValue: result.revokedOnWAT ?? "—",
      };
    case "not_found":
      return null;
  }
}

function StatusBannerIcon({
  status,
  color,
}: {
  status: "valid" | "expired" | "revoked";
  color: string;
}): React.JSX.Element {
  if (status === "valid") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M7.5 12.5l3 3 6-6.5" />
      </svg>
    );
  }
  if (status === "expired") {
    return (
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6.5V12l3.5 2" />
      </svg>
    );
  }
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2.5"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M5 19L19 5" />
    </svg>
  );
}

export function VerifyPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCode = (searchParams.get("code") ?? "").trim().toUpperCase();

  const [inputCode, setInputCode] = useState(urlCode);
  const [submittedCode, setSubmittedCode] = useState(urlCode);
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (urlCode) {
      setInputCode(urlCode);
      setSubmittedCode(urlCode);
      setValidationError(null);
    }
  }, [urlCode]);

  const parsedSubmitted = submittedCode
    ? certIdParamSchema.safeParse(submittedCode)
    : null;
  const validQueryCode =
    parsedSubmitted && parsedSubmitted.success ? parsedSubmitted.data : null;

  const formatWarning =
    submittedCode && parsedSubmitted && !parsedSubmitted.success
      ? (parsedSubmitted.error.issues[0]?.message ??
        "Invalid certificate number format")
      : null;

  const verifyQuery = useQuery({
    queryKey: ["verify", validQueryCode],
    queryFn: ({ signal }) =>
      fetchCertificateVerification(validQueryCode as string, signal),
    enabled: Boolean(validQueryCode),
    retry: false,
  });

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const cleaned = inputCode.trim().toUpperCase();
    if (!cleaned) {
      setValidationError("Enter a certificate number to check.");
      return;
    }

    const parsed = certIdParamSchema.safeParse(cleaned);
    if (!parsed.success) {
      setValidationError(
        parsed.error.issues[0]?.message ??
          "Invalid certificate number format. Expected e.g. ALT-2026-9F4A2C81."
      );
      setSubmittedCode("");
      return;
    }

    setValidationError(null);
    setInputCode(parsed.data);
    setSubmittedCode(parsed.data);
    setSearchParams({ code: parsed.data }, { replace: true });
  };

  const handleReset = (): void => {
    setInputCode("");
    setSubmittedCode("");
    setValidationError(null);
    setSearchParams({}, { replace: true });
    inputRef.current?.focus();
  };

  const result = verifyQuery.data;
  const bannerMeta = result ? getStatusMeta(result) : null;
  const activeError =
    validationError ??
    formatWarning ??
    (verifyQuery.error instanceof ApiError
      ? verifyQuery.error.message
      : verifyQuery.isError
        ? "Could not check certificate right now. Please try again."
        : null);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--paper)] text-[var(--ink)]">
      <header className="border-b border-[var(--line)] bg-[var(--paper)]">
        <div className="mx-auto flex w-full max-w-[460px] items-center justify-between px-5 py-4">
          <BrandLockup size="sm" />
          <span className="text-[13px] text-[var(--ink-2)]">
            Certificate check
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[460px] flex-1 flex-col gap-4 p-5">
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-2">
          <label htmlFor="code" className="text-[14px] font-semibold">
            Certificate number
          </label>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              id="code"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
              placeholder="ALT-2026-9F4A2C81"
              className="font-mono-code h-12 min-w-0 flex-1 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-medium text-[var(--ink)] uppercase"
            />
            <button
              type="submit"
              disabled={verifyQuery.isFetching}
              className="h-12 shrink-0 cursor-pointer rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[16px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {verifyQuery.isFetching ? "Checking..." : "Check"}
            </button>
          </div>
          <p className="m-0 text-[13px] text-[var(--ink-2)]">
            Scanning the QR code on the certificate fills this in.
          </p>
        </form>

        {activeError ? (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-4 py-3 text-[14px] font-medium text-[var(--unfit-fg)]"
          >
            {activeError}
          </div>
        ) : null}

        {verifyQuery.isLoading && validQueryCode ? (
          <section
            aria-label="Result"
            aria-busy="true"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-6 text-[15px] text-[var(--ink-2)]"
          >
            Checking certificate{" "}
            <span className="font-mono-code text-[var(--ink)]">
              {validQueryCode}
            </span>
            ...
          </section>
        ) : null}

        {result && result.status !== "not_found" && bannerMeta ? (
          <section
            aria-label="Result"
            className="overflow-hidden rounded-[8px] border border-[var(--line)] bg-[var(--surface)]"
          >
            <div
              className="flex items-center gap-3 px-5 py-[18px]"
              style={{ backgroundColor: bannerMeta.bg, color: bannerMeta.fg }}
            >
              <StatusBannerIcon
                status={result.status}
                color={bannerMeta.fg}
              />
              <div>
                <p className="m-0 text-[22px] font-bold leading-tight">
                  {bannerMeta.title}
                </p>
                <p className="m-0 mt-0.5 text-[14px]">{bannerMeta.subtitle}</p>
              </div>
            </div>

            <dl className="m-0 px-5 pt-1.5 pb-3.5 text-[15px]">
              <div className="flex justify-between gap-3 border-b border-[var(--line-subtle)] py-2.5">
                <dt className="text-[var(--ink-2)]">Officer</dt>
                <dd className="m-0 text-right font-semibold">
                  {result.officerName ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-[var(--line-subtle)] py-2.5">
                <dt className="text-[var(--ink-2)]">Rank</dt>
                <dd className="m-0 text-right">{result.rank ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-[var(--line-subtle)] py-2.5">
                <dt className="text-[var(--ink-2)]">Service no.</dt>
                <dd className="font-mono-code m-0 text-right">
                  {result.serviceNumber ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-[var(--line-subtle)] py-2.5">
                <dt className="text-[var(--ink-2)]">Agency</dt>
                <dd className="m-0 text-right">{result.agencyName ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-[var(--line-subtle)] py-2.5">
                <dt className="text-[var(--ink-2)]">Issued</dt>
                <dd className="m-0 text-right">{result.issuedOnWAT ?? "—"}</dd>
              </div>
              <div
                className={`flex justify-between gap-3 py-2.5 ${
                  result.clinicianLabel
                    ? "border-b border-[var(--line-subtle)]"
                    : ""
                }`}
              >
                <dt className="text-[var(--ink-2)]">{bannerMeta.dateLabel}</dt>
                <dd className="m-0 text-right font-bold">
                  {bannerMeta.dateValue}
                </dd>
              </div>
              {result.clinicianLabel ? (
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[var(--ink-2)]">Clinician</dt>
                  <dd className="m-0 text-right text-[14px]">
                    {result.clinicianLabel}
                  </dd>
                </div>
              ) : null}
            </dl>

            <p className="m-0 border-t border-[var(--line)] bg-[var(--surface-subtle)] px-5 py-3.5 text-[13px] text-[var(--ink-2)]">
              Signed by a licensed clinician. This shows fitness-for-duty status
              only; all clinical information stays confidential.
            </p>
          </section>
        ) : null}

        {result && result.status === "not_found" ? (
          <section
            aria-label="Result"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] px-5 py-6"
          >
            <p className="m-0 text-[20px] font-bold">
              No certificate with that number
            </p>
            <p className="mt-2 mb-0 text-[15px] text-[var(--ink-2)]">
              Check each character against the printed certificate. Numbers look
              like{" "}
              <span className="font-mono-code text-[var(--ink)]">
                ALT-2026-9F4A2C81
              </span>
              .
            </p>
            <p className="mt-3 mb-0 text-[15px] text-[var(--ink-2)]">
              Do not treat the officer as cleared until a check succeeds.
            </p>
          </section>
        ) : null}

        {submittedCode || result || activeError ? (
          <button
            type="button"
            onClick={handleReset}
            className="mt-auto h-12 w-full cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] text-[16px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            Check another certificate
          </button>
        ) : null}
      </main>
    </div>
  );
}
