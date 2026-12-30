"use client";

import * as React from "react";
import { useActionState } from "react";
import {
  adminMarkThreadReadAction,
  adminQueueGuestNotificationAction,
  adminReplyToGuestBookingThreadAction,
  adminSetGuestThreadStatusAction,
  rebuildDirectBookingGuestStatusAction,
} from "@/features/direct-booking/guest-status-actions";
import { ActButton } from "./act-button";

type Result = { ok: boolean; error?: string } | null;

export const RebuildSnapshotButton = ({ holdId }: { holdId: string }) => (
  <ActButton action={rebuildDirectBookingGuestStatusAction} values={{ holdId }} label="Refresh the page" done={() => "The guest sees the latest state"} />
);

export const AdminSetThreadStatusButton = ({ threadId, status, label }: { threadId: string; status: "open" | "closed" | "archived"; label: string }) => (
  <ActButton action={adminSetGuestThreadStatusAction} values={{ threadId, status }} label={label} />
);

export const AdminMarkReadButton = ({ threadId }: { threadId: string }) => <ActButton action={adminMarkThreadReadAction} values={{ threadId }} label="Mark as read" look="btn-ghost" />;

/** Sends a form, clears it when it went through and keeps the text when it did not. */
function useSend(action: (prev: never, form: FormData) => Promise<NonNullable<Result>>) {
  const form = React.useRef<HTMLFormElement>(null);
  const [state, dispatch, busy] = useActionState(async (_: Result, data: FormData): Promise<Result> => {
    const res = await action(null as never, data).catch(() => ({ ok: false, error: "It did not go out. Try again." }));
    if (res.ok) form.current?.reset();
    return res;
  }, null);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => dispatch(data));
  };
  return { form, state, busy, onSubmit };
}

const Said = ({ state, ok }: { state: Result; ok: string }) =>
  state && (
    <p role={state.ok ? "status" : "alert"} className="said" data-bad={!state.ok || undefined}>
      {state.ok ? ok : state.error}
    </p>
  );

export function AdminReplyForm({ threadId }: { threadId: string }) {
  const { form, state, busy, onSubmit } = useSend(adminReplyToGuestBookingThreadAction);
  return (
    <form ref={form} onSubmit={onSubmit} className="sheet-form say-form">
      <input type="hidden" name="threadId" value={threadId} />
      <textarea name="body" rows={3} required aria-label="Your answer" placeholder="Write an answer" />
      <div className="go">
        <select name="visibility" defaultValue="guest_visible" aria-label="Who sees it">
          <option value="guest_visible">The guest sees it</option>
          <option value="internal_only">Only the team sees it</option>
        </select>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
      <Said state={state} ok="Sent." />
    </form>
  );
}

/** A note on the guest's own page of the stay. */
export function AdminQueueNotificationForm({ holdId }: { holdId: string }) {
  const { form, state, busy, onSubmit } = useSend((prev, data) => {
    data.set("dedupeKey", `team:${holdId}:${Date.now()}`);
    for (const k of ["publicActionLabel", "publicActionHref"]) if (!data.get(k)) data.delete(k);
    return adminQueueGuestNotificationAction(prev, data);
  });
  return (
    <form ref={form} onSubmit={onSubmit} className="sheet-form say-form">
      <input type="hidden" name="holdId" value={holdId} />
      <input type="hidden" name="notificationKey" value="concierge_message" />
      <input type="hidden" name="severity" value="info" />
      <label>
        <span className="text-label">Title</span>
        <input name="publicTitle" required minLength={2} maxLength={120} />
      </label>
      <label>
        <span className="text-label">Text</span>
        <textarea name="publicBody" required minLength={2} maxLength={2000} rows={3} />
      </label>
      <div className="two">
        <label>
          <span className="text-label">Button, if you need one</span>
          <input name="publicActionLabel" maxLength={60} placeholder="See the house guide" />
        </label>
        <label>
          <span className="text-label">Where the button leads</span>
          <input name="publicActionHref" maxLength={500} placeholder="https://" />
        </label>
      </div>
      <div className="go">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending…" : "Show to the guest"}
        </button>
      </div>
      <Said state={state} ok="The guest sees it on the page of the stay." />
    </form>
  );
}
