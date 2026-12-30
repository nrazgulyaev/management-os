"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askText } from "@/components/ui/ask";
import { regenerateStatementAction, requestStatementChangesAction } from "@/features/finance/statement-actions";

/**
 * "Count again" rebuilds a draft from its sources; "Ask for changes" sends the
 * statement back with a note. The server actions check the organization and the
 * status again, so what is shown here is convenience, not permission.
 */
export function StatementWorkflowButtons({ statementId, status }: { statementId: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const draft = status === "draft" || status === "draft_revised";
  if (!draft && status !== "approved") return null;

  const run = (action: typeof regenerateStatementAction, notes?: string) => {
    setError(null);
    start(async () => {
      const fd = new FormData();
      fd.set("statementId", statementId);
      if (notes) fd.set("notes", notes);
      const res = await action(null, fd);
      if (!res.ok) setError(res.error ?? "That did not work. Try again.");
      else router.refresh();
    });
  };

  return (
    <>
      {draft && (
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(regenerateStatementAction)}>
          {pending ? "Working…" : "Count again"}
        </button>
      )}
      <button
        type="button"
        className="btn btn-sm"
        disabled={pending}
        onClick={async () => {
          const notes = await askText("Ask for changes? The statement waits until it is corrected.", {
            label: "What should be changed",
            type: "note",
            min: 1,
            confirmLabel: "Send back",
          });
          if (notes) run(requestStatementChangesAction, notes);
        }}
      >
        Ask for changes
      </button>
      {error && <span role="alert" className="text-sm text-danger">{error}</span>}
    </>
  );
}
