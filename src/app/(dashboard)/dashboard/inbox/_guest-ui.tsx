"use client";

import { humanize } from "@/lib/display";
import * as React from "react";
import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { ConfirmModal, Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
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
import { APP_TIME_ZONE } from "@/lib/timezone";

/** What the guest inbox adds to a conversation, once the company switched it on. */

export const TAP = "max-lg:min-h-11";
export const SMALL = `btn btn-secondary btn-sm ${TAP}`;
const LINK_BUTTON = `inline-flex items-center text-xs underline disabled:opacity-50 ${TAP}`;

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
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
      <div className="self-center max-w-[92%] rounded-md border border-dashed border-line-soft px-3 py-2 text-center">
        <div className="text-[11px] text-ink-3">Notice from the platform · {when(entry.at)}</div>
        <div className="text-xs text-ink-2 whitespace-pre-wrap break-words">{entry.text}</div>
      </div>
    );
  }
  const guest = entry.from === "guest";
  const translated = meta.translatedText;
  const who =
    meta.origin === "auto_reply" ? "Automatic answer" : meta.origin === "automation" ? "Automation" : meta.origin === "platform" ? "Sent on the platform"
      : entry.authorName ? `${fromLabel} - ${entry.authorName}` : fromLabel;
  const status = entry.deliveryStatus;
  // Incoming: the translation first. Outgoing: what was really sent first.
  const shown = guest && translated && !original ? translated : entry.text;

  return (
    <div className={`max-w-[88%] rounded-md border px-3 py-2 ${guest ? "self-start bg-canvas border-line-soft" : "self-end bg-surface border-line-strong"}`}>
      <div className="text-[11px] text-ink-3 flex flex-wrap gap-2">
        <span>{who}</span>
        <span className="num">{when(entry.at)}</span>
      </div>
      <div className={`text-sm whitespace-pre-wrap break-words ${status === "cancelled" ? "line-through text-ink-3" : ""}`}>{shown}</div>
      {!guest && translated && original && (
        <div className="mt-1 border-t border-line-soft pt-1 text-sm text-ink-2 whitespace-pre-wrap break-words">{translated}</div>
      )}
      {translated && (
        <button type="button" className={LINK_BUTTON} aria-pressed={original} onClick={() => setOriginal((v) => !v)}>
          {guest
            ? original ? `Show ${languageOf(meta.translatedLanguage)} translation` : "Translated · show original"
            : original ? "Hide what was typed" : `Show what was typed in ${languageOf(meta.translatedLanguage)}`}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-x-3">
        {status === "pending" && <span className="text-[11px] text-ink-3">Queued, not sent yet</span>}
        {status === "sent" && <span className="text-[11px] text-ink-3">✓ Sent</span>}
        {(status === "delivered" || status === "read") && <span className="text-[11px] text-ink-3">✓ {status === "read" ? "Read" : "Delivered"}</span>}
        {status === "cancelled" && <span className="text-[11px] text-ink-3">Cancelled, not sent</span>}
        {status === "scheduled" && (
          <>
            <span className="text-xs">⏱ Scheduled for {meta.sendAfter ? `${when(meta.sendAfter)} Bali time` : "later"}</span>
            <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => void act(() => cancelScheduledAction(ids), "Cancelled.")}>Cancel</button>
          </>
        )}
        {status === "failed" && (
          <>
            <span role="alert" className="text-xs text-danger">✕ Not sent. {meta.error}</span>
            <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => void act(() => retryMessageAction(ids), "Sending again.")}>Send again</button>
          </>
        )}
        {guest && !translated && extras.thread && (
          <button
            type="button"
            className={LINK_BUTTON}
            disabled={busy || !extras.aiReady}
            title={extras.aiReady ? undefined : "The AI helper is not set up"}
            onClick={() =>
              void act(async () => {
                const r = await translateMessageAction(ids);
                if (r.ok) setNote(r.same ? `Already in ${languageOf(extras.teamLanguage)}.` : null);
                return r;
              })
            }
          >
            Translate
          </button>
        )}
        {guest && extras.canTask && (
          <button type="button" data-testid="inbox-task-create-trigger" className={LINK_BUTTON} disabled={busy} onClick={() => onTask(entry.id)}>Create task</button>
        )}
        {note && <span className="text-[11px] text-ink-3">{note}</span>}
      </div>
    </div>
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
    return <p className="m-0 text-sm text-ink-3">{detail.reply.note ?? "Replies are not available for this conversation."}</p>;
  }
  const empty = text.trim() === "";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={SMALL} data-testid="inbox-saved-replies-edit-trigger" onClick={() => setReplies(true)}>Saved replies</button>
        {extras.aiReady && lastGuest && (
          <button type="button" className={SMALL} disabled={drafting || busy} onClick={() => void askDraft(lastGuest.id, true)}>
            {drafting ? "Writing a draft…" : draft ? "New draft" : "AI draft"}
          </button>
        )}
      </div>
      {!extras.aiReady && <p className="m-0 text-xs text-ink-3">AI drafts and translation are not set up. Write the reply yourself or use a saved one.</p>}
      <label className="sr-only" htmlFor="reply-text">Reply</label>
      <textarea
        id="reply-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={2000}
        placeholder={`Reply via ${detail.reply.via}…`}
        className="textarea w-full"
      />
      {problem && <p role="alert" className="m-0 text-xs text-danger">{problem}</p>}
      {draft && <DraftNotes draft={draft} used={text === draft.draft.slice(0, 2000)} onUse={() => setText(draft.draft.slice(0, 2000))} />}

      {extras.aiReady && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-ink-3" htmlFor="reply-language">Guest&apos;s language</label>
          <select id="reply-language" className={`select w-auto ${TAP}`} value={target} onChange={(e) => { setTo(e.target.value); setTranslation(null); }}>
            {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
          <button type="button" className={SMALL} disabled={empty || working || busy} onClick={() => void translateText()}>
            {working ? "Translating…" : "Translate"}
          </button>
        </div>
      )}
      {usable && (
        <div className="rounded-md border border-line-strong bg-canvas px-3 py-2">
          <div className="text-[11px] text-ink-3">The guest will get this, in {languageOf(usable.language)}:</div>
          <div className="text-sm whitespace-pre-wrap break-words">{usable.text}</div>
          <button type="button" className={LINK_BUTTON} onClick={() => setTranslation(null)}>Send what I typed instead</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`btn btn-accent btn-sm ${TAP}`} disabled={busy || empty} onClick={() => void send(null)}>
          {usable ? "Send translation" : `Send via ${detail.reply.via}`}
        </button>
        {later === null ? (
          <button type="button" className={SMALL} disabled={empty} onClick={() => setLater(baliInput(new Date(Date.now() + 3_600_000)))}>Send later</button>
        ) : (
          <>
            <label className="text-xs text-ink-3" htmlFor="send-at">Bali time</label>
            <input id="send-at" type="datetime-local" className={`input w-auto ${TAP}`} value={later} min={baliInput(new Date())} onChange={(e) => setLater(e.target.value)} />
            <button type="button" className={SMALL} disabled={busy || empty || !later} onClick={() => void send(later)}>Schedule</button>
            <button type="button" className={LINK_BUTTON} onClick={() => setLater(null)}>Not later</button>
          </>
        )}
      </div>
      {detail.reply.note && <span className="text-xs text-ink-3">{detail.reply.note}</span>}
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
    </div>
  );
}

function DraftNotes({ draft, used, onUse }: { draft: ReplyDraft; used: boolean; onUse: () => void }) {
  return (
    <div className="rounded-md border border-line-soft bg-canvas px-3 py-2 text-xs flex flex-col gap-1">
      <div className="font-medium">AI draft. Read it before you send.</div>
      {!used && (
        <div>
          <div className="whitespace-pre-wrap break-words text-ink-2">{draft.draft}</div>
          <button type="button" className={LINK_BUTTON} onClick={onUse}>Replace my text with the draft</button>
        </div>
      )}
      {draft.removed > 0 && (
        <div className="text-ink-2">{draft.removed} sentence{draft.removed === 1 ? " was" : "s were"} removed because the stored facts do not say it.</div>
      )}
      {draft.missing.length > 0 && (
        <div>
          <span className="text-ink-3">Not known:</span>
          <ul className="m-0 pl-4">{draft.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
      {draft.sources.length > 0 ? (
        <details>
          <summary className={`cursor-pointer ${TAP}`}>Sources ({draft.sources.length})</summary>
          <ul className="m-0 pl-4">
            {draft.sources.map((s, i) => (
              <li key={i} className="break-words">
                {s.href ? <Link href={s.href} className="underline">{s.label}</Link> : <strong>{s.label}</strong>}: {s.text}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <div className="text-ink-3">No stored fact was used.</div>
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
  const [archive, setArchive] = React.useState<SavedReply | null>(null);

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
      <ModalHeader title="Saved replies" description="Fields in double braces are filled from the conversation." onClose={onClose} />
      <ModalBody>
        {error && <p role="alert" className="mt-0 text-xs text-danger">{error}</p>}
        {editing ? (
          <div className="flex flex-col gap-2">
            <label className="field">
              <span className="field-label">Name</span>
              <input className={`input ${TAP}`} value={editing.name} maxLength={120} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Text</span>
              <textarea className="textarea" rows={5} maxLength={2000} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
            </label>
            <div className="flex flex-wrap gap-1">
              {Object.entries(REPLY_FIELDS).map(([field, meaning]) => (
                <button key={field} type="button" title={meaning} className={SMALL} onClick={() => setEditing({ ...editing, text: `${editing.text}{{${field}}}` })}>
                  {`{{${field}}}`}
                </button>
              ))}
            </div>
          </div>
        ) : list === null ? (
          !error && <p className="m-0 text-sm text-ink-3">Loading…</p>
        ) : list.length === 0 ? (
          <p className="m-0 text-sm text-ink-3">No saved replies yet. Press New reply to write the first one.</p>
        ) : (
          <ul className="m-0 p-0 list-none flex flex-col gap-3">
            {list.map((r) => (
              <li key={r.id} className="border-b border-line-soft pb-2">
                <div className="text-sm font-medium">{r.name}</div>
                <div className="text-xs text-ink-2 whitespace-pre-wrap break-words">{r.text}</div>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={SMALL}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await renderSavedReplyAction({ threadId, templateId: r.id });
                        if (res.ok) onInsert(res.text);
                        return res;
                      })
                    }
                  >
                    Insert
                  </button>
                  <button type="button" className={SMALL} onClick={() => { setError(null); setEditing(r); }}>Edit</button>
                  <button type="button" className={SMALL} onClick={() => setArchive(r)}>Archive</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ModalBody>
      <ModalFooter>
        {editing ? (
          <>
            <button type="button" className={SMALL} onClick={() => { setEditing(null); setError(null); }}>Back</button>
            <button
              type="button"
              className={`btn btn-primary btn-sm ${TAP}`}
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
            <button type="button" className={SMALL} onClick={onClose}>Close</button>
            <button type="button" className={`btn btn-primary btn-sm ${TAP}`} onClick={() => { setError(null); setEditing({ id: null, name: "", text: "" }); }}>New reply</button>
          </>
        )}
      </ModalFooter>
      <ConfirmModal
        open={archive !== null}
        onOpenChange={(open) => !open && setArchive(null)}
        title={`Archive "${archive?.name ?? ""}"?`}
        body="It leaves the list for everyone in your company."
        confirmLabel="Archive"
        intent="destructive"
        onConfirm={async () => {
          if (archive && (await run(() => archiveSavedReplyAction({ templateId: archive.id })))) await load();
        }}
      />
    </Modal>
  );
}

// --------------------------------------------------------------------------------------------
// Beside the conversation
// --------------------------------------------------------------------------------------------

const PAYMENT: Record<string, string> = {
  paid: "Paid in full",
  part: "Partly paid",
  due: "Not paid",
  platform: "No payment recorded here. It is a platform booking.",
  none: "The booking has no amount",
};

export function ContextPanel({ extras, onLink }: { extras: ConversationExtras; onLink: () => void }) {
  const b = extras.booking;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <section>
        <h3 className="m-0 text-label">Booking</h3>
        {b ? (
          <dl className="m-0 mt-1 flex flex-col gap-0.5">
            <div><Link href={`/dashboard/bookings/${b.id}`} className={`underline ${TAP} inline-flex items-center`}>{b.code}</Link> · {b.status.replace("_", " ")}</div>
            <div>{day(b.checkIn)} to {day(b.checkOut)} · {b.nights} night{b.nights === 1 ? "" : "s"}</div>
            {b.adults !== null && <div>{b.adults} adult{b.adults === 1 ? "" : "s"}{b.children ? `, ${b.children} child${b.children === 1 ? "" : "ren"}` : ""}</div>}
            {b.payment && (
              <div>
                <HandoffBadge tone={b.payment.state === "paid" ? "ok" : b.payment.state === "due" || b.payment.state === "part" ? "warn" : "soft"}>{PAYMENT[b.payment.state]}</HandoffBadge>
                {(b.payment.state === "part" || b.payment.state === "due") && <div className="num text-xs text-ink-2">{b.payment.paid} of {b.payment.total}, {b.payment.due} to receive</div>}
                {b.payment.state === "paid" && <div className="num text-xs text-ink-2">{b.payment.total}</div>}
              </div>
            )}
          </dl>
        ) : (
          <p className="m-0 mt-1 text-ink-3">No booking is linked.</p>
        )}
        {extras.canLink && (
          <button type="button" data-testid="inbox-booking-link-edit-trigger" className={`${SMALL} mt-2`} onClick={onLink}>Link a booking</button>
        )}
      </section>
      <section>
        <h3 className="m-0 text-label">Villa</h3>
        {extras.villaId ? (
          <Link href={`/dashboard/villas/${extras.villaId}`} className={`underline inline-flex items-center ${TAP}`}>{extras.villaName ?? "Open villa"}</Link>
        ) : (
          <p className="m-0 mt-1 text-ink-3">No villa is known.</p>
        )}
      </section>
      <section>
        <h3 className="m-0 text-label">Open tasks</h3>
        {extras.tasks.length === 0 ? (
          <p className="m-0 mt-1 text-ink-3">None.</p>
        ) : (
          <ul className="m-0 mt-1 p-0 list-none flex flex-col gap-1">
            {extras.tasks.map((t) => (
              <li key={t.id}>
                <Link href={`/dashboard/operations/tasks/${t.id}`} className={`underline inline-flex items-center ${TAP}`}>{t.title}</Link>
                <div className="text-[11px] text-ink-3">{t.status.replace("_", " ")}{t.priority === "urgent" || t.priority === "high" ? ` · ${humanize(t.priority)}` : ""}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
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
      <ModalHeader title="Link a booking" description="Bookings of this conversation's villa or guest." onClose={onClose} />
      <ModalBody>
        {error && <p role="alert" className="m-0 text-xs text-danger">{error}</p>}
        {!error && list === null && <p className="m-0 text-sm text-ink-3">Loading…</p>}
        {list?.length === 0 && (
          <p className="m-0 text-sm text-ink-3">No booking matches. Create the booking first, or answer without one.</p>
        )}
        {list && list.length > 0 && (
          <fieldset className="m-0 p-0 border-0 flex flex-col gap-1">
            <legend className="sr-only">Booking</legend>
            {list.map((b) => (
              <label key={b.id} className="flex items-center gap-2 min-h-11 text-sm">
                <input type="radio" name="booking" checked={chosen === b.id} onChange={() => setChosen(b.id)} />
                <span>{b.code} · {b.guest ?? "No name"} · {b.villa} · {day(b.checkIn)} to {day(b.checkOut)}</span>
              </label>
            ))}
          </fieldset>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className={SMALL} onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={`btn btn-primary btn-sm ${TAP}`}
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
      <ModalHeader title="Create task" description="Proposed from the message. Check it before you create." onClose={onClose} />
      <ModalBody>
        {error && <p role="alert" className="mt-0 text-xs text-danger">{error}</p>}
        {!proposal ? (
          !error && <p className="m-0 text-sm text-ink-3">Loading…</p>
        ) : (
          <div className="flex flex-col gap-2">
            {similar.length > 0 && (
              <div role="status" className="rounded-md border border-line-strong px-3 py-2 text-xs">
                <strong>Similar open task at this villa:</strong>
                <ul className="m-0 pl-4">
                  {similar.slice(0, 3).map((t) => (
                    <li key={t.id}><Link href={`/dashboard/operations/tasks/${t.id}`} className="underline">{t.title}</Link> ({t.status.replace("_", " ")})</li>
                  ))}
                </ul>
              </div>
            )}
            <label className="field">
              <span className="field-label">Title</span>
              <input className={`input ${TAP}`} value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Type</span>
              <select className={`select ${TAP}`} value={form.category} onChange={(e) => set({ category: e.target.value })}>
                {Object.entries(TASK_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Villa</span>
              <select className={`select ${TAP}`} value={form.villaId} onChange={(e) => set({ villaId: e.target.value })}>
                <option value="">Choose…</option>
                {proposal.villas.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Urgency</span>
              <select className={`select ${TAP}`} value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
                {["low", "normal", "high", "urgent"].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Assignee</span>
              <select className={`select ${TAP}`} value={form.assignedTo} onChange={(e) => set({ assignedTo: e.target.value })}>
                <option value="">Unassigned</option>
                {proposal.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className={SMALL} onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={`btn btn-primary btn-sm ${TAP}`}
          disabled={!proposal || busy || !form.villaId}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const ok = await act(async () => {
              const r = await createTaskFromMessageAction({ threadId, messageId, ...form, assignedTo: form.assignedTo || null });
              if (!r.ok) setError(r.error);
              return r;
            }, "Task created. A note here links to it.");
            setBusy(false);
            if (ok) onClose();
          }}
        >
          {similar.length > 0 ? "Create anyway" : "Create task"}
        </button>
      </ModalFooter>
    </Modal>
  );
}
