"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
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
  const [confirming, setConfirming] = React.useState(false);
  const [note, setNote] = React.useState<{ bad: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();

  if (status === "sent") {
    return (
      <div className="text-[13px]">
        <div className="font-medium">✓ Reply published on {platform}</div>
        <p className="text-ink-2 whitespace-pre-line break-words">{sentText}</p>
      </div>
    );
  }
  if (status === "sending") {
    return (
      <div className="text-[13px]" role="status">
        <div className="font-medium">… Sending the reply to {platform}</div>
        <p className="text-ink-2 whitespace-pre-line break-words">{draft}</p>
        {blocked && <p className="text-ink-3">It is waiting: {blocked}</p>}
      </div>
    );
  }

  const suggest = () =>
    start(async () => {
      setNote(null);
      const res = await draftReviewReplyAction({ id: reviewId }).catch(() => ({ ok: false as const, error: FAILED }));
      if (!res.ok) return setNote({ bad: true, text: res.error });
      setText(res.draft);
      setConfirming(false);
      setNote({ bad: false, text: res.removed ? "Draft ready. Sentences we could not check were left out. Read it before publishing." : "Draft ready. Read it before publishing." });
    });
  const publish = () =>
    start(async () => {
      setNote(null);
      const res = await sendReviewReplyAction({ id: reviewId, text, confirmed: true }).catch(() => ({ ok: false, error: FAILED }));
      setConfirming(false);
      if (!res.ok) setNote({ bad: true, text: res.error ?? FAILED });
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-2">
      {status === "failed" && (
        <p className="text-[13px] text-danger" role="alert">
          ✕ The reply was not published: {(error ?? "no reason given").replace(/\.+$/, "")}. Check on {platform} before trying again.
        </p>
      )}
      {blocked ? (
        <p className="text-[13px] text-ink-3">{blocked}</p>
      ) : !canDraft && !canPublish ? null : (
        <>
          <label className="flex flex-col gap-1 text-xs text-ink-3">
            Your public reply
            <textarea
              className="textarea w-full text-sm"
              rows={3}
              maxLength={REPLY_MAX}
              value={text}
              disabled={busy}
              onChange={(e) => {
                setText(e.target.value);
                setConfirming(false);
              }}
            />
          </label>
          {confirming ? (
            <div className="flex flex-col gap-2 text-[13px]" role="alertdialog" aria-label="Confirm publishing">
              <p>This reply will be public on {platform}. You may not be able to edit or delete it afterwards.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-accent btn-sm min-h-11" disabled={busy} onClick={publish}>
                  {busy ? "Sending…" : `Publish on ${platform}`}
                </button>
                <button type="button" className="btn btn-ghost btn-sm min-h-11" disabled={busy} onClick={() => setConfirming(false)}>
                  Keep editing
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canDraft && (
                <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={busy} onClick={suggest}>
                  {busy ? "Working…" : "Suggest a draft"}
                </button>
              )}
              {canPublish ? (
                <button type="button" className="btn btn-accent btn-sm min-h-11" disabled={busy || !text.trim()} onClick={() => setConfirming(true)}>
                  {status === "failed" ? "Try again…" : "Publish…"}
                </button>
              ) : (
                <span className="self-center text-[12px] text-ink-3">A manager publishes replies.</span>
              )}
            </div>
          )}
        </>
      )}
      {note && (
        <p className={`text-[13px] ${note.bad ? "text-danger" : "text-ink-3"}`} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </div>
  );
}
