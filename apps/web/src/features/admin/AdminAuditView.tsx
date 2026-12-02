import { formatDateTimeWAT } from "@alethia/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "../../services/http";
import {
  type AuditVerifyResponse,
  fetchAdminAuditLog,
  verifyAuditHashChain,
} from "./adminApi";

export function AdminAuditView(): React.JSX.Element {
  const [actionFilter, setActionFilter] = useState("");
  const [page, setPage] = useState(1);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResponse | null>(
    null
  );
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const auditQuery = useQuery({
    queryKey: ["admin", "audit", actionFilter, page],
    queryFn: () =>
      fetchAdminAuditLog({ action: actionFilter, page, limit: 25 }),
  });

  const verifyMutation = useMutation({
    mutationFn: verifyAuditHashChain,
    onSuccess: (res) => {
      setVerifyError(null);
      setVerifyResult(res);
    },
    onError: (err) => {
      setVerifyError(
        err instanceof ApiError
          ? err.message
          : "Could not verify audit hash chain."
      );
    },
  });

  const items = auditQuery.data?.items ?? [];
  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 25));

  return (
    <section
      aria-label="Audit log"
      className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[14px] font-semibold">
            Filter action
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. clinical.sign"
              className="font-mono-code h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[14px] font-normal text-[var(--ink)]"
            />
          </label>
        </div>

        <button
          type="button"
          disabled={verifyMutation.isPending}
          onClick={() => verifyMutation.mutate()}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {verifyMutation.isPending
            ? "Verifying hash chain..."
            : "Verify hash chain"}
        </button>
      </div>

      {verifyError ? (
        <div
          role="alert"
          className="border-b border-[var(--line)] bg-[var(--unfit-bg)] px-4 py-3 text-[14px] text-[var(--unfit-fg)]"
        >
          {verifyError}
        </div>
      ) : null}

      {verifyResult ? (
        <div
          role="status"
          className={`border-b border-[var(--line)] px-4 py-3 text-[14px] ${
            verifyResult.valid
              ? "bg-[var(--fit-bg)] text-[var(--fit-fg)]"
              : "bg-[var(--unfit-bg)] text-[var(--unfit-fg)]"
          }`}
        >
          {verifyResult.valid ? (
            <p className="m-0">
              <strong>Hash chain intact.</strong> {verifyResult.checkedCount}{" "}
              entries verified.{" "}
              {verifyResult.latestHash ? (
                <span className="font-mono-code text-[13px]">
                  Latest: {verifyResult.latestHash.slice(0, 16)}…
                </span>
              ) : null}
            </p>
          ) : (
            <p className="m-0">
              <strong>Hash chain mismatch detected</strong> at sequence{" "}
              <span className="font-mono-code">
                #{verifyResult.brokenAtSeq}
              </span>{" "}
              ({verifyResult.checkedCount} entries scanned).
            </p>
          )}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[14px]">
          <thead>
            <tr className="text-left text-[13px] text-[var(--ink-2)]">
              <th scope="col" className="px-4 py-3 font-semibold">
                Seq
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Time (WAT)
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Actor
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Action
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Resource
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Entry hash
              </th>
            </tr>
          </thead>
          <tbody>
            {auditQuery.isLoading ? (
              <tr className="border-t border-[var(--line-subtle)]">
                <td
                  colSpan={6}
                  className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                >
                  Loading audit entries...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr className="border-t border-[var(--line-subtle)]">
                <td
                  colSpan={6}
                  className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                >
                  No audit log entries match that filter.
                </td>
              </tr>
            ) : (
              items.map((row) => (
                <tr
                  key={row.id}
                  className="border-t border-[var(--line-subtle)] hover:bg-[var(--surface-subtle)]"
                >
                  <td className="font-mono-code px-4 py-3 text-[var(--ink-2)]">
                    #{row.seq}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-[var(--ink-2)]">
                    {formatDateTimeWAT(row.createdAt)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-[var(--ink)]">
                      {row.actorRole ?? "system"}
                    </span>
                    {row.actorUserId ? (
                      <span className="font-mono-code block text-[12px] text-[var(--ink-2)]">
                        {row.actorUserId.slice(0, 8)}…
                      </span>
                    ) : null}
                  </td>
                  <td className="font-mono-code px-4 py-3 font-medium">
                    {row.action}
                  </td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">
                    {row.resourceType}
                    {row.resourceId ? (
                      <span className="font-mono-code block text-[12px]">
                        {row.resourceId.slice(0, 18)}
                        {row.resourceId.length > 18 ? "…" : ""}
                      </span>
                    ) : null}
                  </td>
                  <td className="font-mono-code px-4 py-3 text-[12px] text-[var(--ink-2)]">
                    {row.entryHash.slice(0, 14)}…
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] px-4 py-3 text-[14px] text-[var(--ink-2)]">
        <span>
          Page {page} of {totalPages} · {total} entries
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-[38px] cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-[38px] cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
