"use client";

import * as React from "react";
import Link from "next/link";
import { StateDot } from "@/components/dashboard/work-page";
import { Problem, Row } from "@/components/finance/finance-form";
import { askConfirm } from "@/components/ui/ask";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { ConversationDetail, TimelineEntryDto } from "@/features/inbox/inbox-actions";
import {
  archiveSavedReplyAction,
  cancelScheduledAction,
  createTaskFromMessageAction,
  draftReplyAction,
  linkBookingAction,
  listLinkCandidatesAction,
  listSavedRepliesAction,
  proposeTaskAction,
  queueReplyAction,
  renderSavedReplyAction,
  retryMessageAction,
  saveSavedReplyAction,
  translateMessageAction,
  translateReplyAction,
  type TaskProposal,
} from "@/features/inbox/guest-actions";
import type { ConversationExtras, LinkCandidate, SavedReply } from "@/features/inbox/guest-queries";
import type { ReplyDraft } from "@/features/guest-replies/draft";
import { baliInput, LANGUAGES, REPLY_FIELDS, TASK_CATEGORY_LABEL } from "@/features/inbox/guest-pure";
import { stayDay, stayMoment } from "@/lib/stay-dates";

/** What the guest inbox adds to a conversation, once the company switched it on. */

const LOST = "That did not work. Check your connection and try again.";

type Done = { ok: true } | { ok: false; error: string };
/** Runs one action of the pane: shows its error, reloads the conversation. */
export type Act = (work: () => Promise<Done>, done?: string) => Promise<boolean>;

const languageOf = (code: string | null | undefined) => (code ? (LANGUAGES[code] ?? code) : "");

// --------------------------------------------------------------------------------------------
// One message
// --------------------------------------------------------------------------------------------

export function GuestMessage({
  entry,
  fromLabel,
  detail,
  busy,
  act,
  onTask,
}: {
  entry: TimelineEntryDto;
  fromLabel: string;
  detail: ConversationDetail;
  busy: boolean;
  act: Act;
  onTask: (messageId: string) => void;
}) {
  const [original, setOriginal] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const meta = entry.guest!;
  const extras = detail.guest!;
  const ids = { threadId: detail.id, messageId: entry.id };

  if (meta.contentType === "system") {
    return (
      <li data-note="">
        {entry.text} <span>{stayMoment(entry.at)}</span>
      </li>
    );
  }
  const guest = entry.from === "guest";
  const translated = meta.translatedText;
  const who =
    meta.origin === "auto_reply" ? "Answered by itself" : meta.origin === "automation" ? "By our rule" : meta.origin === "platform" ? "Sent on the platform" : (entry.authorName ?? (guest ? (detail.personName ?? fromLabel) : fromLabel));
  const status = entry.deliveryStatus;
  // Incoming: the translation first. Outgoing: what was really sent first.
  const shown = guest && translated && !original ? translated : entry.text;

  return (
    <li data-them={guest ? "" : undefined} data-off={status === "cancelled" || undefined}>
      <small>
        <b>{who}</b> {stayMoment(entry.at)}
      </small>
      <p>{shown}</p>
      {!guest && translated && original && <p className="typed">{translated}</p>}
      <div className="under">
        {status === "pending" && <span>Leaves in a minute</span>}
        {status === "sent" && <span>Sent</span>}
        {status === "delivered" && <span>Delivered</span>}
        {status === "read" && <span>Read</span>}
        {status === "cancelled" && <span>Cancelled, not sent</span>}
        {status === "scheduled" && (
          <>
            <span>{meta.sendAfter ? `Goes on ${stayMoment(meta.sendAfter)}` : "Goes later"}</span>
            <button type="button" disabled={busy} onClick={() => void act(() => cancelScheduledAction(ids), "Cancelled.")}>
              Cancel
            </button>
          </>
        )}
        {status === "failed" && (
          <>
            <span role="alert" data-bad="">
              Not sent. {meta.error}
            </span>
            <button type="button" disabled={busy} onClick={() => void act(() => retryMessageAction(ids), "Sending again.")}>
              Send again
            </button>
          </>
        )}
        {translated && (
          <button type="button" aria-pressed={original} onClick={() => setOriginal((v) => !v)}>
            {guest ? (original ? `Show in ${languageOf(meta.translatedLanguage)}` : "Translated, show as written") : original ? "Hide what was typed" : `Typed in ${languageOf(meta.translatedLanguage)}, show`}
          </button>
        )}
        {guest && !translated && extras.thread && extras.aiReady && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const r = await translateMessageAction(ids);
                if (r.ok) setNote(r.same ? `It is already in ${languageOf(extras.teamLanguage)}.` : null);
                return r;
              })
            }
          >
            Translate
          </button>
        )}
        {guest && extras.canTask && (
          <button type="button" data-testid="inbox-task-create-trigger" disabled={busy} onClick={() => onTask(entry.id)}>
            Make a task
          </button>
        )}
        {note && <span>{note}</span>}
      </div>
    </li>
  );
}

// --------------------------------------------------------------------------------------------
// Composer
// --------------------------------------------------------------------------------------------

/** One draft per guest message, however often the conversation is opened in this tab. */
const drafts = new Map<string, ReplyDraft>();

export function GuestComposer({ detail, busy, act }: { detail: ConversationDetail; busy: boolean; act: Act }) {
  const extras = detail.guest!;
  const [text, setText] = React.useState("");
  const [draft, setDraft] = React.useState<ReplyDraft | null>(null);
  const [drafting, setDrafting] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const lastGuest = [...detail.timeline].reverse().find((e) => e.from === "guest");
  const guestLanguage = lastGuest?.guest?.language ?? draft?.language ?? "en";
  const [to, setTo] = React.useState<string | null>(null);
  const target = to ?? (LANGUAGES[guestLanguage] ? guestLanguage : "en");
  const [translation, setTranslation] = React.useState<{ text: string; of: string; language: string } | null>(null);
  const [later, setLater] = React.useState<string | null>(null);
  const [replies, setReplies] = React.useState(false);

  const askDraft = React.useCallback(
    async (messageId: string | undefined, again: boolean) => {
      setDrafting(true);
      setProblem(null);
      let reply = !again && messageId ? drafts.get(messageId) : undefined;
      if (!reply) {
        const r = await draftReplyAction({ threadId: detail.id }).catch(() => ({ ok: false as const, error: LOST }));
        if (!r.ok) {
          setProblem(r.error);
          setDrafting(false);
          return;
        }
        reply = r.reply;
        if (messageId) drafts.set(messageId, reply);
      }
      const ready = reply;
      setDraft(ready);
      // Never over typed words.
      setText((now) => (now.trim() === "" ? ready.draft.slice(0, 2000) : now));
      setDrafting(false);
    },
    [detail.id],
  );

  // Prepared on opening when the guest is waiting; it is never sent by itself.
  const waiting = detail.timeline.filter((e) => e.from !== "note" && e.guest?.contentType !== "system" && e.deliveryStatus !== "cancelled").at(-1);
  const prepare = extras.aiReady && detail.reply.canReply && waiting?.from === "guest" ? waiting.id : null;
  React.useEffect(() => {
    if (prepare) void askDraft(prepare, false);
  }, [prepare, askDraft]);

  const usable = translation && translation.of === text ? translation : null;

  async function send(sendAt: string | null) {
    const ok = await act(
      () =>
        queueReplyAction({
          threadId: detail.id,
          text: usable ? usable.text : text,
          sendAt,
          language: usable ? usable.language : draft && text === draft.draft ? draft.language : null,
          original: usable ? { text, language: extras.teamLanguage } : null,
        }),
      sendAt ? "Scheduled." : detail.guest!.platform ? "Queued. It leaves within a minute." : "Reply sent.",
    );
    if (ok) {
      setText("");
      setDraft(null);
      setTranslation(null);
      setLater(null);
    }
  }

  async function translateText() {
    setWorking(true);
    setProblem(null);
    const r = await translateReplyAction({ threadId: detail.id, text, to: target }).catch(() => ({ ok: false as const, error: LOST }));
    if (r.ok) setTranslation({ text: r.text, of: text, language: target });
    else setProblem(r.error);
    setWorking(false);
  }

  if (!detail.reply.canReply) {
    return <p className="case-none">{detail.reply.note ?? "You cannot answer this one from here."}</p>;
  }
  const empty = text.trim() === "";
  const byAi = draft !== null && text === draft.draft.slice(0, 2000);

  return (
    <form
      className="chat-write"
      data-draft={byAi || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && !empty) void send(null);
      }}
    >
      {byAi && <span className="by-ai">Written by the assistant. Read it before you send.</span>}
      <textarea aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={`Answer through ${detail.reply.via}`} />
      <Problem>{problem}</Problem>
      {draft && <DraftNotes draft={draft} used={byAi} onUse={() => setText(draft.draft.slice(0, 2000))} />}
      {usable && (
        <div className="talk-will">
          <small>{`The guest gets this, in ${languageOf(usable.language)}`}</small>
          <p>{usable.text}</p>
          <button type="button" onClick={() => setTranslation(null)}>
            Send what I typed instead
          </button>
        </div>
      )}
      <div className="acts">
        <button type="submit" className="btn btn-primary" disabled={busy || empty}>
          {usable ? "Send the translation" : "Send"}
        </button>
        {later === null ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => setLater(baliInput(new Date(Date.now() + 3_600_000)))}>
            Send later
          </button>
        ) : (
          <span className="pick-days">
            <label>
              Time in Bali
              <input type="datetime-local" value={later} min={baliInput(new Date())} onChange={(e) => setLater(e.target.value)} />
            </label>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy || empty || !later} onClick={() => void send(later)}>
              Send then
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLater(null)}>
              Not later
            </button>
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" data-testid="inbox-saved-replies-edit-trigger" onClick={() => setReplies(true)}>
          Ready answers
        </button>
        {extras.aiReady && lastGuest && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={drafting || busy} onClick={() => void askDraft(lastGuest.id, true)}>
            {drafting ? "Writing…" : draft ? "Write another" : "Let the assistant write"}
          </button>
        )}
        {extras.aiReady && (
          <span className="talk-lang">
            <button type="button" className="btn btn-ghost btn-sm" disabled={empty || working || busy} onClick={() => void translateText()}>
              {working ? "Translating…" : "Translate to"}
            </button>
            <select
              aria-label="Language of the guest"
              className="later-pick"
              value={target}
              onChange={(e) => {
                setTo(e.target.value);
                setTranslation(null);
              }}
            >
              {Object.entries(LANGUAGES).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
      {detail.reply.note && <span className="case-none">{detail.reply.note}</span>}
      {replies && (
        <SavedRepliesModal
          threadId={detail.id}
          onClose={() => setReplies(false)}
          onInsert={(value) => {
            setText((now) => (now.trim() === "" ? value : `${now.trimEnd()}\n${value}`).slice(0, 2000));
            setReplies(false);
          }}
        />
      )}
    </form>
  );
}

function DraftNotes({ draft, used, onUse }: { draft: ReplyDraft; used: boolean; onUse: () => void }) {
  if (used && draft.removed === 0 && draft.missing.length === 0 && draft.sources.length === 0) return null;
  return (
    <div className="talk-will">
      {!used && (
        <>
          <small>The assistant suggests</small>
          <p>{draft.draft}</p>
          <button type="button" onClick={onUse}>
            Put it in place of my text
          </button>
        </>
      )}
      {draft.missing.length > 0 && <small>{`We do not know: ${draft.missing.join("; ")}`}</small>}
      {draft.removed > 0 && <small>{`${draft.removed} ${draft.removed === 1 ? "sentence was" : "sentences were"} taken out: our records do not say it.`}</small>}
      {draft.sources.length > 0 && (
        <details>
          <summary>{`Where it is from, ${draft.sources.length}`}</summary>
          <ul>
            {draft.sources.map((x, i) => (
              <li key={i}>
                {x.href ? <Link href={x.href}>{x.label}</Link> : <b>{x.label}</b>}: {x.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------------------------
// Saved replies
// --------------------------------------------------------------------------------------------

function SavedRepliesModal({ threadId, onClose, onInsert }: { threadId: string; onClose: () => void; onInsert: (text: string) => void }) {
  const [list, setList] = React.useState<SavedReply[] | null>(null);
  const [editing, setEditing] = React.useState<{ id: string | null; name: string; text: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const r = await listSavedRepliesAction({ threadId }).catch(() => ({ ok: false as const, error: LOST }));
    if (r.ok) setList(r.replies);
    else setError(r.error);
  }, [threadId]);
  React.useEffect(() => void load(), [load]);

  async function run(work: () => Promise<Done>) {
    setBusy(true);
    setError(null);
    const r = await work().catch(() => ({ ok: false as const, error: LOST }));
    if (!r.ok) setError(r.error);
    setBusy(false);
    return r.ok;
  }

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} ariaLabel="Saved replies">
      <ModalHeader title={editing ? (editing.id ? editing.name : "New ready answer") : "Saved replies"} description="Names in double brackets are filled in from the letter: the guest, the villa, the dates." onClose={onClose} />
      <ModalBody>
        <Problem>{error}</Problem>
        {editing ? (
          <div className="fin-form">
            <Row label="Name" wide>
              <input value={editing.name} maxLength={120} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Row>
            <Row label="Text" wide>
              <textarea rows={5} maxLength={2000} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
            </Row>
            <div className="chips-line wide">
              {Object.entries(REPLY_FIELDS).map(([field, meaning]) => (
                <button key={field} type="button" onClick={() => setEditing({ ...editing, text: `${editing.text}{{${field}}}` })}>
                  {meaning}
                </button>
              ))}
            </div>
          </div>
        ) : list === null ? (
          !error && <p className="case-none">Opening…</p>
        ) : list.length === 0 ? (
          <p className="case-none">Nothing yet. Write what you answer often, and put it in with one press.</p>
        ) : (
          <ul className="stays ready-texts">
            {list.map((r) => (
              <li key={r.id}>
                <div className="who">
                  <b>{r.name}</b>
                  <p>{r.text}</p>
                </div>
                <div className="acts">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await renderSavedReplyAction({ threadId, templateId: r.id });
                        if (res.ok) onInsert(res.text);
                        return res;
                      })
                    }
                  >
                    Use
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setError(null);
                      setEditing(r);
                    }}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      if ((await askConfirm(`Put away “${r.name}”? Nobody in your team sees it after that.`, "Put away")) && (await run(() => archiveSavedReplyAction({ templateId: r.id })))) await load();
                    }}
                  >
                    Put away
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ModalBody>
      <ModalFooter>
        {editing ? (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setEditing(null);
                setError(null);
              }}
            >
              Back
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                if (await run(() => saveSavedReplyAction({ templateId: editing.id, name: editing.name, text: editing.text }))) {
                  setEditing(null);
                  await load();
                }
              }}
            >
              Save
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setError(null);
                setEditing({ id: null, name: "", text: "" });
              }}
            >
              New answer
            </button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}

// --------------------------------------------------------------------------------------------
// Beside the conversation
// --------------------------------------------------------------------------------------------

const PAYMENT: Record<string, string> = {
  paid: "Paid in full",
  part: "Paid in part",
  due: "Not paid",
  platform: "The platform takes the money",
  none: "No price in the booking",
};
const STAY: Record<string, string> = { tentative: "Not confirmed", confirmed: "Confirmed", checked_in: "Guests are in", checked_out: "Guests have left", cancelled: "Cancelled", no_show: "Did not come" };
const TASK: Record<string, string> = { open: "Not started", scheduled: "Planned", in_progress: "In work", blocked: "Stopped", done: "Done" };

export function ContextPanel({ extras, onLink }: { extras: ConversationExtras; onLink: () => void }) {
  const b = extras.booking;
  const pay = b?.payment;
  return (
    <>
      <dl className="case-facts chat-facts">
        <div>
          <dt>Booking</dt>
          <dd>
            {b ? (
              <>
                <Link href={`/dashboard/bookings/${b.id}`}>{b.code}</Link>, {(STAY[b.status] ?? b.status.replace("_", " ")).toLowerCase()}
                <br />
                {`${stayDay(b.checkIn)} to ${stayDay(b.checkOut)}, ${b.nights} ${b.nights === 1 ? "night" : "nights"}`}
              </>
            ) : (
              "Not linked to a booking"
            )}
          </dd>
        </div>
        {b && b.adults !== null && (
          <div>
            <dt>Guests</dt>
            <dd>{`${b.adults} ${b.adults === 1 ? "adult" : "adults"}${b.children ? `, ${b.children} ${b.children === 1 ? "child" : "children"}` : ""}`}</dd>
          </div>
        )}
        {pay && (
          <div>
            <dt>Payment</dt>
            <dd>
              <StateDot tone={pay.state === "paid" ? "ok" : pay.state === "due" || pay.state === "part" ? "warn" : "quiet"}>{PAYMENT[pay.state]}</StateDot>
              {(pay.state === "part" || pay.state === "due") && <span>{` ${pay.due} of ${pay.total} to receive`}</span>}
            </dd>
          </div>
        )}
        <div>
          <dt>Villa</dt>
          <dd>{extras.villaId ? <Link href={`/dashboard/villas/${extras.villaId}`}>{extras.villaName ?? "Open the villa"}</Link> : "Not known"}</dd>
        </div>
        <div>
          <dt>Open tasks</dt>
          <dd>
            {extras.tasks.length === 0
              ? "None"
              : extras.tasks.map((t) => (
                  <span key={t.id} className="task">
                    <Link href={`/dashboard/operations/tasks/${t.id}`}>{t.title}</Link>, {(TASK[t.status] ?? t.status.replace("_", " ")).toLowerCase()}
                  </span>
                ))}
          </dd>
        </div>
      </dl>
      {extras.canLink && (
        <button type="button" data-testid="inbox-booking-link-edit-trigger" className="btn btn-ghost btn-sm talk-link" onClick={onLink}>
          {b ? "Another booking" : "Link a booking"}
        </button>
      )}
    </>
  );
}

export function LinkBookingModal({ threadId, onClose, act }: { threadId: string; onClose: () => void; act: Act }) {
  const [list, setList] = React.useState<LinkCandidate[] | null>(null);
  const [chosen, setChosen] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    void listLinkCandidatesAction({ threadId })
      .catch(() => ({ ok: false as const, error: LOST }))
      .then((r) => (r.ok ? setList(r.bookings) : setError(r.error)));
  }, [threadId]);
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} ariaLabel="Link a booking">
      <ModalHeader title="Link a booking" description="Bookings of this guest or this villa." onClose={onClose} />
      <ModalBody>
        <Problem>{error}</Problem>
        {!error && list === null && <p className="case-none">Opening…</p>}
        {list?.length === 0 && (
          <p className="case-none">No booking fits. Make the booking first, or answer without it.</p>
        )}
        {list && list.length > 0 && (
          <ul className="stays pick-booking">
            {list.map((b) => (
              <li key={b.id}>
                <label>
                  <input type="radio" name="booking" checked={chosen === b.id} onChange={() => setChosen(b.id)} />
                  <span>
                    <b>{b.guest ?? "Guest without a name"}</b>
                    <small>{`${b.villa}, ${stayDay(b.checkIn)} to ${stayDay(b.checkOut)}, ${b.code}`}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!chosen}
          onClick={async () => {
            await act(() => linkBookingAction({ threadId, bookingId: chosen }), "Booking linked.");
            onClose();
          }}
        >
          Link
        </button>
      </ModalFooter>
    </Modal>
  );
}

export function TaskModal({ threadId, messageId, onClose, act }: { threadId: string; messageId: string; onClose: () => void; act: Act }) {
  const [proposal, setProposal] = React.useState<TaskProposal | null>(null);
  const [form, setForm] = React.useState({ title: "", category: "guest_request", priority: "normal", villaId: "", assignedTo: "" });
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    void proposeTaskAction({ threadId, messageId })
      .catch(() => ({ ok: false as const, error: LOST }))
      .then((r) => {
        if (!r.ok) return setError(r.error);
        const p = r.proposal;
        setProposal(p);
        setForm({ title: p.title, category: p.category, priority: p.priority, villaId: p.villaId ?? "", assignedTo: p.assigneeId ?? "" });
      });
  }, [threadId, messageId]);
  const similar = proposal?.similar.filter((t) => t.villaId === form.villaId && t.category === form.category) ?? [];
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} ariaLabel="Create task">
      <ModalHeader title="Create task" description="Filled in from the letter. Look through it before you add it." onClose={onClose} />
      <ModalBody>
        <Problem>{error}</Problem>
        {!proposal ? (
          !error && <p className="case-none">Reading the letter…</p>
        ) : (
          <div className="fin-form">
            {similar.length > 0 && (
              <div role="status" className="talk-will wide">
                <small>This villa already has a task like this</small>
                {similar.slice(0, 3).map((t) => (
                  <Link key={t.id} href={`/dashboard/operations/tasks/${t.id}`}>
                    {t.title}
                  </Link>
                ))}
              </div>
            )}
            <Row label="What to do" wide>
              <input value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
            </Row>
            <Row label="Villa">
              <select value={form.villaId} onChange={(e) => set({ villaId: e.target.value })}>
                <option value="">Choose</option>
                {proposal.villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Kind">
              <select value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {Object.entries(TASK_CATEGORY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Who does it">
              <select value={form.assignedTo} onChange={(e) => set({ assignedTo: e.target.value })}>
                <option value="">Nobody yet</option>
                {proposal.staff.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="How urgent">
              <select value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
                <option value="low">Can wait</option>
                <option value="normal">Usual</option>
                <option value="high">Soon</option>
                <option value="urgent">Now</option>
              </select>
            </Row>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!proposal || busy || !form.villaId}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const ok = await act(async () => {
              const r = await createTaskFromMessageAction({ threadId, messageId, ...form, assignedTo: form.assignedTo || null });
              if (!r.ok) setError(r.error);
              return r;
            }, "The task is added. A note in the letters leads to it.");
            setBusy(false);
            if (ok) onClose();
          }}
        >
          {similar.length > 0 ? "Add it anyway" : "Add the task"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
