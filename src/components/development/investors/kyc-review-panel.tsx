"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  approveInvestorKycAction,
  clearInvestorKycOverrideAction,
  grantInvestorKycOverrideAction,
  rejectInvestorKycAction,
} from "@/lib/development/server/investor-kyc-actions";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Operator controls for the investor KYC (manual review). All decisions are
 * server-enforced + audited; this component only collects the reason text.
 */
export function KycReviewPanel({
  investorId,
  status,
  hasOverride,
}: {
  investorId: string;
  status: "not_started" | "submitted" | "approved" | "rejected";
  hasOverride: boolean;
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    setBusy(key);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else {
        setReason("");
        setOverrideReason("");
        router.refresh();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      {status === "submitted" ? (
        <div className="space-y-2">
          <div className="font-medium">Manual review</div>
          <div className="flex flex-wrap items-start gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run("approve", () => approveInvestorKycAction(investorId))}
              className="rounded-sm bg-accent px-3 py-1.5 text-xs text-ink-inverse disabled:opacity-50"
            >
              {busy === "approve" ? "Approving…" : "Approve KYC"}
            </button>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Rejection reason (required to reject)"
              className="min-w-[260px] flex-1 rounded-sm border border-line-soft bg-surface px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busy !== null || reason.trim().length < 3}
              onClick={() => run("reject", () => rejectInvestorKycAction(investorId, reason))}
              className="rounded-sm border border-line-soft px-3 py-1.5 text-xs disabled:opacity-50"
            >
              {busy === "reject" ? "Rejecting…" : "Reject"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="font-medium">Gate override</div>
        <p className="text-xs text-ink-3">
          KYC must be approved before a commitment is marked signed or capital is called. An
          override lets a specific investor proceed anyway (e.g. pre-existing investors verified
          offline). A reason is required and the decision is audited.
        </p>
        {hasOverride ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => run("clear", () => clearInvestorKycOverrideAction(investorId))}
            className="rounded-sm border border-line-soft px-3 py-1.5 text-xs disabled:opacity-50"
          >
            {busy === "clear" ? "Removing…" : "Remove override"}
          </button>
        ) : (
          <div className="flex flex-wrap items-start gap-2">
            <input
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Override reason (min 10 characters)"
              className="min-w-[320px] flex-1 rounded-sm border border-line-soft bg-surface px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={busy !== null || overrideReason.trim().length < 10}
              onClick={() => run("grant", () => grantInvestorKycOverrideAction(investorId, overrideReason))}
              className="rounded-sm border border-line-soft px-3 py-1.5 text-xs disabled:opacity-50"
            >
              {busy === "grant" ? "Saving…" : "Record override"}
            </button>
          </div>
        )}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
