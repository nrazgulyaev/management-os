"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Problem } from "@/components/finance/finance-form";
import { askConfirm } from "@/components/ui/ask";
import { postDisputeReplyAction } from "@/features/finance/dispute-mgmt-actions";
import { resolveDisputeAndReissue } from "@/features/finance/statement-actions";

export function DisputeReplyForm({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  return (
    <form
      className="sheet-form say-form"
      onSubmit={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        const data = new FormData(el);
        setError(null);
        start(async () => {
          const res = await postDisputeReplyAction(null, data).catch(() => null);
          if (!res?.ok) return setError(res?.error ?? "That did not work. Try again.");
          el.reset();
          router.refresh();
        });
      }}
    >
      <input type="hidden" name="threadId" value={threadId} />
      <textarea name="body" rows={3} required maxLength={4000} aria-label="Your answer" placeholder="Write to the owner" />
      <div className="go">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
      <Problem>{error}</Problem>
    </form>
  );
}

export function NewStatementButton({ statementId }: { statementId: string }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const press = async () => {
    const sure = await askConfirm("Make a new statement instead of this one? The new one starts as a copy for you to correct. The old one stops counting and this talk is closed.", "Make a new statement");
    if (!sure) return;
    setError(null);
    start(async () => {
      const res = await resolveDisputeAndReissue(statementId).catch(() => null);
      if (!res?.ok) return setError(res?.error ?? "That did not work. Try again.");
      router.push(res.newStatementId ? `/dashboard/finance/statements/${res.newStatementId}` : "/dashboard/finance/disputes");
    });
  };
  return (
    <span className="fin-act">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={press}>
        {busy ? "Making it…" : "Make a new statement"}
      </button>
      <Problem>{error}</Problem>
    </span>
  );
}
