"use client";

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
import { WorkCard } from "@/components/dashboard/work-page";
import { Problem } from "@/components/finance/finance-form";
import { SENT } from "@/components/inbox/words";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { stayMoment } from "@/lib/stay-dates";
import { ContextPanel, GuestComposer, GuestMessage, LinkBookingModal, TaskModal } from "./_guest-ui";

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

const FROM: Record<string, string> = { guest: "Guest", staff: "Our team", ai: "Assistant", owner: "Owner", system: "By itself", note: "Only for us" };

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
  const talk = React.useRef<HTMLUListElement>(null);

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
    if (talk.current) talk.current.scrollTop = talk.current.scrollHeight;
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

  if (!detail) {
    return (
      <section className="work-card chat-open">
        <Problem>{error}</Problem>
        {!error && <p className="case-none">Opening the letters…</p>}
      </section>
    );
  }

  const promises = detail.bookingId ? { bookingId: detail.bookingId } : detail.kind === "concierge" ? { sessionId: detail.id } : null;
  const guest = detail.guest;
  const link = () => {
    setSheet(false);
    setLinking(true);
  };
  const name = detail.personName ?? detail.title;

  return (
    <>
      <section className="work-card chat-open" aria-label={name}>
        <div className="head">
          <h2>{name}</h2>
          <p>
            {detail.bookingCode && detail.bookingId && <Link href={`/dashboard/bookings/${detail.bookingId}`}>{detail.bookingCode}</Link>}
            {detail.bookingCode && detail.villaName && ", "}
            {detail.villaName}
            {!detail.bookingCode && !detail.villaName && detail.title !== name && detail.title}
          </p>
          <div className="aside talk-tools">
            {guest && (
              <button type="button" data-testid="inbox-context-edit-trigger" className="btn btn-ghost btn-sm talk-sheet" onClick={() => setSheet(true)}>
                Booking &amp; tasks
              </button>
            )}
            <select aria-label="Who answers" className="later-pick" disabled={busy} value={detail.assignedToUserId ?? ""} onChange={(e) => void run(() => assignConversationAction({ kind, id, userId: e.target.value || null }))}>
              <option value="">Nobody answers yet</option>
              {staff.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.id === viewerId ? "I answer" : x.name}
                </option>
              ))}
            </select>
            {detail.status === "open" ? (
              <>
                <select
                  aria-label="Remind me later"
                  className="later-pick"
                  disabled={busy}
                  value=""
                  onChange={(e) => e.target.value && void run(() => setConversationStatusAction({ kind, id, status: "snoozed", snooze: e.target.value }))}
                >
                  <option value="">Later</option>
                  <option value="1h">In an hour</option>
                  <option value="4h">In 4 hours</option>
                  <option value="tomorrow">Tomorrow at 08:00</option>
                  <option value="3d">In 3 days</option>
                </select>
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => setConversationStatusAction({ kind, id, status: "closed" }))}>
                  Close
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => setConversationStatusAction({ kind, id, status: "open" }))}>
                Open again
              </button>
            )}
          </div>
        </div>

        <ul className="talk" ref={talk} aria-live="polite">
          {detail.timeline.length === 0 && <li data-note="">Nothing is written here yet.</li>}
          {detail.timeline.map((e) => {
            if (guest && e.guest) return <GuestMessage key={e.id} entry={e} fromLabel={FROM[e.from] ?? ""} detail={detail} busy={busy} act={run} onTask={setTaskFor} />;
            if (e.from === "system") {
              return (
                <li key={e.id} data-note="">
                  {e.text}
                </li>
              );
            }
            const them = e.from === "guest" || e.from === "owner";
            return (
              <li key={e.id} data-them={them ? "" : undefined} data-ours={e.from === "note" ? "" : undefined}>
                <small>
                  <b>{them ? (e.authorName ?? name) : e.from === "note" ? `${FROM.note}, ${e.authorName ?? "our team"}` : (e.authorName ?? FROM[e.from])}</b> {stayMoment(e.at)}
                </small>
                <p>{e.from === "note" ? <NoteText text={e.text} /> : e.text}</p>
                {e.deliveryStatus && SENT[e.deliveryStatus] && (
                  <small className="after" data-bad={e.deliveryStatus === "failed" || undefined}>
                    {SENT[e.deliveryStatus]}
                  </small>
                )}
              </li>
            );
          })}
          {detail.status === "snoozed" && detail.snoozedUntil && <li data-note="">{`Put off until ${stayMoment(detail.snoozedUntil)}`}</li>}
        </ul>

        {guest?.thread ? (
          <GuestComposer detail={detail} busy={busy} act={run} />
        ) : detail.reply.canReply ? (
          <form
            className="chat-write"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!busy && text.trim() && (await run(() => replyToConversationAction({ kind, id, text }), "Sent."))) setText("");
            }}
          >
            <textarea aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={`Answer ${name} through ${detail.reply.via}`} />
            <div className="acts">
              <button type="submit" className="btn btn-primary" disabled={busy || text.trim() === ""}>
                Send
              </button>
              {detail.reply.note && <span className="case-none">{detail.reply.note}</span>}
            </div>
          </form>
        ) : (
          <p className="case-none">{detail.reply.note ?? "You cannot answer this one from here."}</p>
        )}
        <Problem>{error}</Problem>
        {msg && (
          <p role="status" className="talk-done">
            {msg}
          </p>
        )}
      </section>

      <div className="talk-more">
        {guest && (
          <WorkCard title="Booking and tasks">
            <ContextPanel extras={guest} onLink={link} />
          </WorkCard>
        )}
        <WorkCard title="Note for the team">
          <form
            className="chat-write"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!busy && note.trim() && (await run(() => addConversationNoteAction({ kind, id, body: note }), "The note is saved."))) setNote("");
            }}
          >
            <textarea aria-label="Note for the team" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="The guest and the owner never see it" />
            <div className="acts">
              <button type="submit" className="btn btn-ghost btn-sm" disabled={busy || note.trim() === ""}>
                Add the note
              </button>
            </div>
          </form>
        </WorkCard>
        {promises && <CommitmentsPanel {...promises} />}
      </div>

      {guest && sheet && (
        <Modal open onOpenChange={setSheet} ariaLabel="Booking and tasks">
          <ModalHeader title="Booking & tasks" onClose={() => setSheet(false)} />
          <ModalBody>
            <ContextPanel extras={guest} onLink={link} />
          </ModalBody>
        </Modal>
      )}
      {linking && <LinkBookingModal threadId={detail.id} onClose={() => setLinking(false)} act={run} />}
      {taskFor && <TaskModal threadId={detail.id} messageId={taskFor} onClose={() => setTaskFor(null)} act={run} />}
    </>
  );
}

/** A note about a task ends with the task's address: show it as a link. */
function NoteText({ text }: { text: string }) {
  const task = /^(.*?)\s*\((\/dashboard\/operations\/tasks\/[\w-]+)\)$/s.exec(text);
  if (!task) return text;
  return (
    <>
      {task[1]}{" "}
      <Link href={task[2]!}>
        Open the task
      </Link>
    </>
  );
}
