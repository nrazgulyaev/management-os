"use client";

import * as React from "react";
import {
  listCommitmentsAction,
  scanCommitmentsNowAction,
  setCommitmentStatusAction,
} from "@/features/concierge/commitments-actions";
import type { CommitmentRow } from "@/features/concierge/commitments-service";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { APP_TIME_ZONE } from "@/lib/timezone";

function fmt(iso: string | null): string {
  if (!iso) return "No time given";
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: APP_TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Promises staff made to the guest (extracted from outbound messages). Pass exactly one of bookingId / sessionId. */
export function CommitmentsPanel({ bookingId, sessionId }: { bookingId?: string; sessionId?: string }) {
  const [items, setItems] = React.useState<CommitmentRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const target = React.useMemo(() => ({ bookingId, sessionId }), [bookingId, sessionId]);

  const load = React.useCallback(async () => {
    const res = await listCommitmentsAction(target);
    if (res.ok) { setItems(res.items); setError(null); } else setError(res.error);
  }, [target]);

  React.useEffect(() => { setItems(null); void load(); }, [load]);

  async function scan() {
    setBusy("scan"); setNote(null);
    const res = await scanCommitmentsNowAction(target);
    if (res.ok) {
      setItems(res.items);
      setNote(res.aiConfigured ? "Scanned recent staff messages (AI + keyword rules)." : "Scanned recent staff messages with keyword rules (AI is not configured).");
    } else setError(res.error);
    setBusy(null);
  }
  async function setStatus(id: string, status: "open" | "done" | "dismissed") {
    setBusy(id);
    const res = await setCommitmentStatusAction({ id, status });
    if (!res.ok) setError(res.error);
    await load();
    setBusy(null);
  }

  const now = Date.now();
  return (
    <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line-soft flex items-center justify-between">
        <span className="text-label">Promises to the guest</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => void scan()}>
          {busy === "scan" ? "Scanning…" : "Scan messages"}
        </button>
      </div>
      <div className="px-5 py-4 flex flex-col gap-3">
        {error && <p className="text-xs text-danger">{error}</p>}
        {note && <p className="text-xs text-ink-3">{note}</p>}
        {items === null ? (
          <p className="text-[13px] text-ink-3">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-[13px] text-ink-3">
            No promises found in staff messages yet. Things like &ldquo;we&apos;ll send a driver at 9am&rdquo; are picked up automatically.
          </p>
        ) : (
          items.map((c) => {
            const overdue = c.status === "open" && c.dueAt !== null && new Date(c.dueAt).getTime() < now;
            return (
              <div key={c.id} className="flex items-start justify-between gap-3 border-b border-line-soft pb-3 last:border-0 last:pb-0">
                <div className="min-w-0">
                  <div className={`text-[13px] ${c.status !== "open" ? "text-ink-3 line-through" : "text-ink"}`}>{c.text}</div>
                  <div className="text-xs text-ink-3 mt-1 flex flex-wrap items-center gap-2">
                    <span>{fmt(c.dueAt)}</span>
                    {c.ownerName && <span>· {c.ownerName}</span>}
                    <span>· {c.extractedBy === "ai" ? "AI" : "keyword rule"}</span>
                    {overdue && <HandoffBadge tone="danger">Overdue</HandoffBadge>}
                    {c.status !== "open" && <HandoffBadge tone="soft">{c.status === "done" ? "Done" : "Dismissed"}</HandoffBadge>}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {c.status === "open" ? (
                    <>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => void setStatus(c.id, "done")}>Done</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => void setStatus(c.id, "dismissed")}>Dismiss</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => void setStatus(c.id, "open")}>Reopen</button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
