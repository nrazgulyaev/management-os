"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "@/components/ui/ask";
import { draftReviewReplyAction, sendReviewReplyAction } from "@/features/owner-intelligence/review-reply-actions";
import { REPLY_MAX } from "@/features/owner-intelligence/review-reply-limits";

const FAILED = "That did not work. Try again.";

export function ReviewReplyForm({
  reviewId,
  platform,
  status,
  sentText,
  draft,
  error,
  blocked,
  canDraft,
  canPublish,
}: {
  reviewId: string;
  platform: string;
  status: "none" | "sending" | "sent" | "failed";
  sentText: string | null;
  draft: string | null;
  error: string | null;
  blocked: string | null;
  canDraft: boolean;
  canPublish: boolean;
}) {
  const router = useRouter();
  const [text, setText] = React.useState(draft ?? "");
  const [note, setNote] = React.useState<{ bad: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();

  if (status === "sent" || status === "sending") {
    return (
      <div className="answer" role={status === "sending" ? "status" : undefined}>
        <b>{status === "sent" ? `Our answer on ${platform}` : `Sending the answer to ${platform}`}</b>
        {status === "sent" ? sentText : draft}
        {status === "sending" && blocked && <small>It is waiting: {blocked}</small>}
      </div>
    );
  }

  const suggest = () =>
    start(async () => {
      setNote(null);
      const res = await draftReviewReplyAction({ id: reviewId }).catch(() => ({ ok: false as const, error: FAILED }));
      if (!res.ok) return setNote({ bad: true, text: res.error });
      setText(res.draft);
      setNote({ bad: false, text: res.removed ? "Draft ready. Sentences we could not check were left out. Read it before publishing." : "Draft ready. Read it before publishing." });
    });
  const publish = async () => {
    if (!(await askConfirm(`Publish this answer on ${platform}? Everyone sees it there, and you may not be able to change or delete it later.`, "Publish"))) return;
    start(async () => {
      setNote(null);
      const res = await sendReviewReplyAction({ id: reviewId, text, confirmed: true }).catch(() => ({ ok: false, error: FAILED }));
      if (!res.ok) setNote({ bad: true, text: res.error ?? FAILED });
      router.refresh();
    });
  };

  return (
    <div className="reply">
      {status === "failed" && (
        <p role="alert" data-bad>
          The answer was not published: {(error ?? "no reason given").replace(/\.+$/, "")}. Look at {platform} before you try again.
        </p>
      )}
      {blocked ? (
        <p>{blocked}</p>
      ) : !canDraft && !canPublish ? null : (
        <>
          <label>
            <span>Your public answer</span>
            <textarea
              className="textarea"
              rows={3}
              maxLength={REPLY_MAX}
              value={text}
              disabled={busy}
              onChange={(e) => {
                setText(e.target.value);
                setNote(null);
              }}
            />
          </label>
          <div className="acts">
            {canPublish ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || !text.trim()} onClick={publish}>
                {busy ? "Working…" : status === "failed" ? "Try again" : "Publish"}
              </button>
            ) : (
              <span>Your manager publishes it.</span>
            )}
            {canDraft && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={suggest}>
                Suggest a draft
              </button>
            )}
          </div>
        </>
      )}
      {note && (
        <p role={note.bad ? "alert" : "status"} data-bad={note.bad || undefined}>
          {note.text}
        </p>
      )}
    </div>
  );
}
