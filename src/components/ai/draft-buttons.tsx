"use client";

import * as React from "react";
import { ActButton } from "@/components/finance/finance-form";
import { approveAiDraftAction, rejectAiDraftAction } from "@/features/ai-drafts/actions";

/** `reply` is the text of a proposed reply: it is only copied, never sent from here. */
export function DraftButtons({ id, reply }: { id: string; reply: string | null }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="chat-press">
      <ActButton label={reply === null ? "Yes, make the repair" : "The text is good"} className="btn btn-primary" act={() => approveAiDraftAction(id)} />
      {reply !== null && (
        <button type="button" className="btn btn-ghost" onClick={() => navigator.clipboard.writeText(reply).then(() => setCopied(true), () => setCopied(false))}>
          {copied ? "Copied" : "Copy the text"}
        </button>
      )}
      <ActButton label="No" className="btn btn-ghost" act={() => rejectAiDraftAction(id)} />
      {reply !== null && <p className="case-none">It is not sent from here: copy it into the inbox.</p>}
    </div>
  );
}
