"use client";

import { humanize } from "@/lib/display";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  addConversationNoteAction,
  assignConversationAction,
  loadConversationAction,
  replyToConversationAction,
  setConversationStatusAction,
  type ConversationDetail,
} from "@/features/inbox/inbox-actions";
import { CommitmentsPanel } from "@/components/concierge/commitments-panel";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { ContextPanel, GuestComposer, GuestMessage, LinkBookingModal, SMALL, TaskModal } from "./_guest-ui";

const POLL_MS = 30_000;

/** Realtime is not built: the list and the open conversation refresh every 30 seconds. */
export function InboxAutoRefresh() {
  const router = useRouter();
  React.useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [router]);
  return null;
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const FROM_LABEL: Record<string, string> = { guest: "Guest", staff: "Staff", ai: "AI concierge", owner: "Owner", system: "Automatic", note: "Internal note" };
const FROM_STYLE: Record<string, string> = {
  guest: "bg-canvas border-line-soft",
  owner: "bg-canvas border-line-soft",
  staff: "bg-surface border-line-strong",
  ai: "bg-surface border-line-soft",
  system: "bg-surface border-line-soft",
  note: "bg-[#fff8e1] border-[#e8d9a0]",
};

export function ConversationPane({
  kind,
  id,
  staff,
  viewerId,
}: {
  kind: string;
  id: string;
  staff: { id: string; name: string }[];
  viewerId: string | null;
}) {
  const router = useRouter();
  const [detail, setDetail] = React.useState<ConversationDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [text, setText] = React.useState("");
  const [note, setNote] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);
  const [sheet, setSheet] = React.useState(false);
  const [linking, setLinking] = React.useState(false);
  const [taskFor, setTaskFor] = React.useState<string | null>(null);
  const bottom = React.useRef<HTMLDivElement>(null);

  const load = React.useCallback(async () => {
    const res = await loadConversationAction({ kind, id });
    if (res.ok) { setDetail(res.detail); setError(null); } else setError(res.error);
  }, [kind, id]);

  React.useEffect(() => {
    void load();
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [detail?.timeline.length]);

  async function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: string) {
    setBusy(true); setMsg(null);
    const res = await fn().catch(() => ({ ok: false as const, error: "That did not work. Check your connection and try again." }));
    if (!res.ok) setError(res.error); else { setError(null); if (done) setMsg(done); }
    await load();
    router.refresh();
    setBusy(false);
    return res.ok;
  }

  if (error && !detail) {
    return <div className="rounded-lg border border-line-soft bg-surface px-5 py-4 text-sm text-danger">{error}</div>;
  }
  if (!detail) {
    return <div className="rounded-lg border border-line-soft bg-surface px-5 py-4 text-sm text-ink-3">Loading conversation…</div>;
  }

  const commitTarget = detail.bookingId ? { bookingId: detail.bookingId } : detail.kind === "concierge" ? { sessionId: detail.id } : null;

  const guest = detail.guest;
  const link = () => { setSheet(false); setLinking(true); };
  // With the guest inbox on, buttons are big enough to tap.
  const tap = guest ? "max-lg:min-h-11" : "";

  return (
    <div className={guest ? "grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px] items-start" : undefined}>
    <div className="flex min-w-0 flex-col gap-4">
      <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line-soft flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <div className="row-title truncate">{detail.personName ?? detail.title}</div>
            <div className="text-xs text-ink-3 flex flex-wrap gap-2 items-center">
              {detail.title !== detail.personName && <span>{detail.title}</span>}
              {detail.bookingCode && detail.bookingId && (
                <Link href={`/dashboard/bookings/${detail.bookingId}`} className="underline">{detail.bookingCode}</Link>
              )}
              {detail.villaName && <span>{detail.villaName}</span>}
              {detail.status !== "open" && <HandoffBadge tone="gold">{humanize(detail.status)}{detail.snoozedUntil ? ` until ${fmt(detail.snoozedUntil)}` : ""}</HandoffBadge>}
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {guest && (
              <span className="xl:hidden"><button type="button" data-testid="inbox-context-edit-trigger" className={SMALL} onClick={() => setSheet(true)}>Booking &amp; tasks</button></span>
            )}
            <label className="text-xs text-ink-3" htmlFor="assignee">Assignee</label>
            <select
              id="assignee"
              disabled={busy}
              value={detail.assignedToUserId ?? ""}
              onChange={(e) => void run(() => assignConversationAction({ kind, id, userId: e.target.value || null }))}
              className={`h-8 rounded-sm border border-line-soft bg-canvas px-2 text-xs ${tap}`}
            >
              <option value="">Unassigned</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === viewerId ? " (me)" : ""}</option>)}
            </select>
            {viewerId && detail.assignedToUserId !== viewerId && (
              <button type="button" disabled={busy} className={`h-8 rounded-sm border border-line-soft px-3 text-xs ${tap}`}
                onClick={() => void run(() => assignConversationAction({ kind, id, userId: viewerId }))}>Assign to me</button>
            )}
            {detail.status === "open" ? (
              <>
                <select
                  aria-label="Snooze"
                  disabled={busy}
                  value=""
                  onChange={(e) => e.target.value && void run(() => setConversationStatusAction({ kind, id, status: "snoozed", snooze: e.target.value }))}
                  className={`h-8 rounded-sm border border-line-soft bg-canvas px-2 text-xs ${tap}`}
                >
                  <option value="">Snooze…</option>
                  <option value="1h">1 hour</option>
                  <option value="4h">4 hours</option>
                  <option value="tomorrow">Tomorrow 08:00</option>
                  <option value="3d">3 days</option>
                </select>
                <button type="button" disabled={busy} className={`h-8 rounded-sm border border-line-soft px-3 text-xs ${tap}`}
                  onClick={() => void run(() => setConversationStatusAction({ kind, id, status: "closed" }))}>Close</button>
              </>
            ) : (
              <button type="button" disabled={busy} className={`h-8 rounded-sm border border-line-soft px-3 text-xs ${tap}`}
                onClick={() => void run(() => setConversationStatusAction({ kind, id, status: "open" }))}>Reopen</button>
            )}
          </div>
        </div>

        <div className="px-5 py-4 flex flex-col gap-2.5 max-h-[50vh] overflow-y-auto" aria-live="polite">
          {detail.timeline.length === 0 && <p className="empty-note">No messages in this conversation yet.</p>}
          {detail.timeline.map((e) => {
            if (guest && e.guest) {
              return <GuestMessage key={e.id} entry={e} fromLabel={FROM_LABEL[e.from]} detail={detail} busy={busy} act={run} onTask={setTaskFor} />;
            }
            const mine = e.from === "staff" || e.from === "ai";
            return (
              <div key={e.id} className={`max-w-[85%] rounded-md border px-3 py-2 ${FROM_STYLE[e.from] ?? ""} ${mine ? "self-end" : "self-start"}`}>
                <div className="text-[11px] text-ink-3 flex gap-2">
                  <span>{e.authorName ? `${FROM_LABEL[e.from]} - ${e.authorName}` : FROM_LABEL[e.from]}</span>
                  <span className="num">{fmt(e.at)}</span>
                  {e.deliveryStatus && e.deliveryStatus !== "sent" && e.deliveryStatus !== "delivered" && e.deliveryStatus !== "read" && (
                    <span className={e.deliveryStatus === "failed" ? "text-danger" : ""}>{humanize(e.deliveryStatus)}</span>
                  )}
                </div>
                <div className="text-sm whitespace-pre-wrap break-words">{e.text}</div>
              </div>
            );
          })}
          <div ref={bottom} />
        </div>

        <div className="px-5 py-4 border-t border-line-soft flex flex-col gap-2">
          {guest?.thread ? (
            <GuestComposer detail={detail} busy={busy} act={run} />
          ) : detail.reply.canReply ? (
            <>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder={`Reply via ${detail.reply.via}…`}
                className="px-3 py-2 rounded-sm border border-line-soft bg-canvas text-sm resize-none"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={busy || text.trim() === ""}
                  className="h-9 rounded-sm bg-accent px-4 text-sm text-white disabled:opacity-50"
                  onClick={async () => { if (await run(() => replyToConversationAction({ kind, id, text }), "Reply sent.")) setText(""); }}
                >
                  Send via {detail.reply.via}
                </button>
                {detail.reply.note && <span className="text-xs text-ink-3">{detail.reply.note}</span>}
              </div>
            </>
          ) : (
            <p className="m-0 text-sm text-ink-3">{detail.reply.note ?? "Replies are not available for this conversation."}</p>
          )}
          {error && <p className="m-0 text-xs text-danger">{error}</p>}
          {msg && <p className="m-0 text-xs text-ok">{msg}</p>}
        </div>
      </div>

      <div className="rounded-lg border border-line-soft bg-surface px-5 py-4 flex flex-col gap-2">
        <span className="text-label">Internal note</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Only your team sees this - never sent to the guest or owner."
          className="px-3 py-2 rounded-sm border border-line-soft bg-canvas text-sm resize-none"
        />
        <div>
          <button
            type="button"
            disabled={busy || note.trim() === ""}
            className={`h-8 rounded-sm border border-line-soft px-3 text-xs disabled:opacity-50 ${tap}`}
            onClick={async () => { if (await run(() => addConversationNoteAction({ kind, id, body: note }), "Note saved.")) setNote(""); }}
          >
            Add note
          </button>
        </div>
      </div>

      {commitTarget ? (
        <CommitmentsPanel {...commitTarget} />
      ) : (
        <div className="rounded-lg border border-line-soft bg-surface px-5 py-4 text-sm text-ink-3">
          Promises to the guest are tracked per booking; this conversation is not linked to a booking.
        </div>
      )}
    </div>
    {guest && (
      <aside className="hidden xl:block rounded-lg border border-line-soft bg-surface px-4 py-4">
        <ContextPanel extras={guest} onLink={link} />
      </aside>
    )}
    {guest && sheet && (
      <Modal open onOpenChange={setSheet} ariaLabel="Booking and tasks">
        <ModalHeader title="Booking & tasks" onClose={() => setSheet(false)} />
        <ModalBody><ContextPanel extras={guest} onLink={link} /></ModalBody>
      </Modal>
    )}
    {linking && <LinkBookingModal threadId={detail.id} onClose={() => setLinking(false)} act={run} />}
    {taskFor && <TaskModal threadId={detail.id} messageId={taskFor} onClose={() => setTaskFor(null)} act={run} />}
    </div>
  );
}
