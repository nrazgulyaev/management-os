"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import {
  resendInvitationAction,
  revokeAccessAction,
} from "@/features/team/actions";

interface InvitationProps {
  kind: "invitation";
  invitationId: string;
}
interface UserProps {
  kind: "user";
  userId: string;
  currentStatus: string;
}
type Props = InvitationProps | UserProps;

export function TeamRowActions(props: Props) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handle(action: () => Promise<{ ok: boolean; error?: string }>): void {
    setFeedback(null);
    setError(null);
    startTransition(async () => {
      const r = await action();
      if (r.ok) setFeedback("✓");
      else setError(r.error ?? "Failed.");
    });
  }

  if (props.kind === "invitation") {
    return (
      <div className="inline-flex items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setFeedback(null);
            setError(null);
            startTransition(async () => {
              const r = await resendInvitationAction(props.invitationId);
              if (!r.ok) {
                setError(r.error ?? "Failed.");
                return;
              }
              setFeedback(r.emailDelivered ? "Sent ✓" : "Saved, but email is not set up");
            });
          }}
          className="btn btn-sm"
        >
          {pending ? "…" : "Send again"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            if (!(await askConfirm("Take this invitation back? The link will stop working.", "Take back", { danger: true }))) return;
            handle(async () => {
              const r = await revokeAccessAction({
                invitationId: props.invitationId,
              });
              return r.ok ? { ok: true } : { ok: false, error: r.error };
            });
          }}
          className="btn btn-sm"
        >
          Take back
        </button>
        {feedback && <span className="text-xs text-success">{feedback}</span>}
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    );
  }

  // user kind
  if (props.currentStatus !== "active") return null;
  return (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          if (
            !(await askConfirm("Close access for this person? Their roles will be switched off and they will not be able to sign in.", "Close access", { danger: true }))
          )
            return;
          handle(async () => {
            const r = await revokeAccessAction({ userId: props.userId });
            return r.ok ? { ok: true } : { ok: false, error: r.error };
          });
        }}
        className="btn btn-sm"
      >
        Close access
      </button>
      {feedback && <span className="text-xs text-success">{feedback}</span>}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
