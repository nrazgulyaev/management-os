"use client";

import { humanize, showDate } from "@/lib/display";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { approveAiDraftAction, rejectAiDraftAction } from "@/features/ai-drafts/actions";
import { AI_DRAFT_KIND_LABEL, type AiDraftKind } from "@/lib/ai/drafts/kinds";

export interface DraftView {
  id: string;
  kind: string;
  status: string;
  summary: string;
  lines: { label: string; value: string }[];
  createdAt: string;
  reviewedAt: string | null;
}

const TONE: Record<string, "warn" | "ok" | "soft"> = { pending: "warn", approved: "ok", rejected: "soft" };

export function AiDraftsList({ drafts }: { drafts: DraftView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else setNotice(r.message ?? "Done.");
      router.refresh();
    });
  };

  if (drafts.length === 0) {
    return (
      <div className="card p-6 text-[13px] text-ink-3">
        No AI drafts yet. Drafts appear here when an AI assistant connected with the draft scope proposes a change. Nothing is applied until you approve it.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {error ? <div className="text-[13px] text-danger">{error}</div> : null}
      {notice ? <div className="text-[13px] text-ok">{notice}</div> : null}
      {drafts.map((d) => (
        <section key={d.id} className="card p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <HandoffBadge tone={TONE[d.status] ?? "soft"}>{humanize(d.status)}</HandoffBadge>
            <span className="label">{AI_DRAFT_KIND_LABEL[d.kind as AiDraftKind] ?? d.kind}</span>
            <span className="text-[12px] text-ink-3 ml-auto">{showDate(d.createdAt)}</span>
          </div>
          <div className="row-title">{d.summary}</div>
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1 text-[13px]">
            {d.lines.map((l) => (
              <div key={l.label} className="contents">
                <dt className="text-ink-3">{l.label}</dt>
                <dd className="whitespace-pre-wrap break-words">{l.value}</dd>
              </div>
            ))}
          </dl>
          {d.status === "pending" ? (
            <div className="flex gap-2 pt-1">
              <Button size="sm" disabled={pending} onClick={() => run(() => approveAiDraftAction(d.id))}>
                {d.kind === "thread_reply" ? "Mark as accepted" : "Approve and create"}
              </Button>
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => rejectAiDraftAction(d.id))}>
                Reject
              </Button>
              {d.kind === "thread_reply" ? (
                <span className="text-[12px] text-ink-3 self-center">Text only: copy it into the inbox and send it yourself.</span>
              ) : null}
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
