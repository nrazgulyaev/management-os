"use client";

import { askConfirm } from "@/components/ui/ask";
import { humanize, showDate } from "@/lib/display";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  purgeIdentityDocAction,
  reviewIdentityDocAction,
  viewIdentityDocAction,
} from "@/lib/identity-docs/staff-actions";
import {
  IDENTITY_DOC_TYPE_LABEL,
  IDENTITY_STATUS_LABEL,
  identitySlotLabel,
  type IdentityDocType,
  type IdentityStatus,
  type IdentitySubjectType,
} from "@/lib/identity-docs/rules";

export interface PanelDoc {
  id: string;
  slot: number;
  docType: string;
  country: string | null;
  expiryDate: string | null;
  numberMasked: string | null;
  fileName: string | null;
  effectiveStatus: IdentityStatus;
  reviewReason: string | null;
  submittedAt: string | null;
}

const TONE: Record<IdentityStatus, string> = {
  uploaded: "text-ink-2",
  submitted: "text-warning",
  verified: "text-success",
  rejected: "text-danger",
  expired: "text-danger",
  purged: "text-ink-3",
};

/** Staff review of identity documents: audited view, verify / reject, delete. */
export function IdentityDocsPanel({
  subjectType,
  docs,
  storageReady,
  canReview,
}: {
  subjectType: IdentitySubjectType;
  docs: PanelDoc[];
  storageReady: boolean;
  canReview: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});

  async function view(id: string) {
    setError(null);
    setBusy(`view:${id}`);
    const w = window.open("", "_blank");
    try {
      const res = await viewIdentityDocAction(id);
      if (!res.ok) {
        w?.close();
        return setError(res.error);
      }
      if (w) {
        w.opener = null;
        w.location.href = res.url;
      } else {
        setError("Allow pop-ups to open the file.");
      }
    } finally {
      setBusy(null);
    }
  }

  async function run(key: string, fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    setBusy(key);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (docs.length === 0) {
    return <p className="text-sm text-ink-3">No identity document uploaded yet.</p>;
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line-soft">
        {docs.map((d) => {
          const reason = reasons[d.id] ?? "";
          return (
            <li key={d.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <div className="font-medium text-ink">
                    {identitySlotLabel(subjectType, d.slot)} ·{" "}
                    {IDENTITY_DOC_TYPE_LABEL[d.docType as IdentityDocType] ?? d.docType}
                  </div>
                  <div className="text-xs text-ink-3">
                    {d.country ?? "country n/a"}
                    {d.expiryDate ? ` · expires ${showDate(d.expiryDate)}` : " · no expiry"}
                    {d.numberMasked ? ` · ${d.numberMasked}` : ""}
                    {d.fileName ? ` · ${d.fileName}` : ""}
                  </div>
                  {d.reviewReason && d.effectiveStatus === "rejected" ? (
                    <div className="text-xs text-danger">Rejected: {humanize(d.reviewReason)}</div>
                  ) : null}
                </div>
                <span className={`text-xs ${TONE[d.effectiveStatus]}`}>
                  {IDENTITY_STATUS_LABEL[d.effectiveStatus]}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy !== null || !storageReady}
                  onClick={() => void view(d.id)}
                  className="rounded-sm border border-line-soft px-3 py-1 text-xs disabled:opacity-50"
                  title="Opens a link that expires in 60 seconds. The view is logged."
                >
                  {busy === `view:${d.id}` ? "Opening…" : "View file (logged)"}
                </button>
                {canReview && subjectType !== "investor" && d.effectiveStatus === "submitted" ? (
                  <>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => run(`v:${d.id}`, () => reviewIdentityDocAction(d.id, "verify"))}
                      className="rounded-sm bg-accent px-3 py-1 text-xs text-ink-inverse disabled:opacity-50"
                    >
                      Verify
                    </button>
                    <input
                      value={reason}
                      onChange={(e) => setReasons((r) => ({ ...r, [d.id]: e.target.value }))}
                      placeholder="Rejection reason"
                      className="min-w-[180px] flex-1 rounded-sm border border-line-soft bg-surface px-2 py-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy !== null || reason.trim().length < 3}
                      onClick={() => run(`r:${d.id}`, () => reviewIdentityDocAction(d.id, "reject", reason))}
                      className="rounded-sm border border-line-soft px-3 py-1 text-xs disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </>
                ) : null}
                {canReview ? (
                  <button
                    type="button"
                    disabled={busy !== null || !storageReady}
                    onClick={async () => {
                      if ((await askConfirm("Permanently delete this file? This cannot be undone.", "Delete file", { danger: true }))) {
                        void run(`p:${d.id}`, () => purgeIdentityDocAction(d.id, "deleted by staff"));
                      }
                    }}
                    className="ml-auto text-xs text-ink-3 underline disabled:opacity-50"
                  >
                    Delete file
                  </button>
                ) : null}
              </div>
              {subjectType === "investor" && d.effectiveStatus === "submitted" ? (
                <p className="mt-1 text-[11px] text-ink-3">
                  Reviewed together with the rest of the investor KYC - use Approve / Reject KYC above.
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!storageReady ? (
        <p className="text-xs text-ink-3">Secure file storage is not configured - files cannot be opened or deleted.</p>
      ) : null}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
