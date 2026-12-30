"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Problem } from "@/components/finance/finance-form";
import { MAX_ATTACHMENTS_PER_REPLY } from "@/features/guest-ai-concierge/attachments-pure";
import { createStaffHandoffReplyAction } from "@/features/guest-ai-concierge/replies-actions";
import { redactionWouldChange } from "@/features/guest-ai-concierge/replies-pure";
import { StaffAttachmentUploader } from "./staff-attachment-uploader";

type To = "guest_visible" | "internal_only";

export function StaffReplyForm({ handoffId, canAttach = true }: { handoffId: string; canAttach?: boolean }) {
  const router = useRouter();
  const [to, setTo] = React.useState<To>("guest_visible");
  const [body, setBody] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  /** The message just sent: files can be added to it. */
  const [sent, setSent] = React.useState<{ id: string; to: To } | null>(null);
  const [attached, setAttached] = React.useState(0);
  const [busy, start] = React.useTransition();
  const hides = to === "guest_visible" ? redactionWouldChange(body) : null;

  function send(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      setError(null);
      const data = new FormData();
      data.set("handoffId", handoffId);
      data.set("visibility", to);
      data.set("body", body);
      const res = await createStaffHandoffReplyAction(null, data).catch(() => null);
      if (!res?.ok) return setError(res?.error ?? "That did not work. Try again.");
      setBody("");
      setAttached(0);
      setSent(res.replyId ? { id: res.replyId, to } : null);
      router.refresh();
    });
  }

  return (
    <form className="chat-write" onSubmit={send}>
      <div className="chat-who" role="group" aria-label="Who reads it">
        <button type="button" aria-pressed={to === "guest_visible"} onClick={() => setTo("guest_visible")}>
          To the guest
        </button>
        <button type="button" aria-pressed={to === "internal_only"} onClick={() => setTo("internal_only")}>
          Note for the team
        </button>
      </div>
      <textarea
        aria-label={to === "guest_visible" ? "Your answer" : "Your note"}
        rows={3}
        required
        maxLength={2000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={to === "guest_visible" ? "The guest reads this on the stay page" : "Only your team sees this"}
      />
      {hides?.changed && (
        <p className="chat-hides">
          Phone numbers, codes and emails are hidden from guests. The guest will read: <q>{hides.preview}</q>
        </p>
      )}
      <Problem>{error}</Problem>
      <div className="acts">
        <button type="submit" className="btn btn-primary" disabled={busy || !body.trim()}>
          {busy ? "Sending…" : to === "guest_visible" ? "Send to the guest" : "Save the note"}
        </button>
        {sent && canAttach && (
          <StaffAttachmentUploader
            key={sent.id}
            handoffId={handoffId}
            replyId={sent.id}
            visibility={sent.to}
            remainingSlots={MAX_ATTACHMENTS_PER_REPLY - attached}
            onUploaded={() => {
              setAttached((n) => n + 1);
              router.refresh();
            }}
          />
        )}
      </div>
    </form>
  );
}
