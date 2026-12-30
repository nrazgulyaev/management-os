"use client";

import * as React from "react";
import { CommitmentsPanel } from "@/components/concierge/commitments-panel";
import { StateDot, VillaThumb, type Tone } from "@/components/dashboard/work-page";
import { FormButton, Problem, Row } from "@/components/finance/finance-form";
import { ANSWERS } from "@/components/guest-ai/words";
import { askConfirm } from "@/components/ui/ask";
import { Input } from "@/components/ui/input";
import { generateConciergeDraftAction, loadConciergeThreadAction, postConciergeStaffReplyAction, type ThreadMessage } from "@/features/guest-ai-concierge/cabinet-actions";
import type { ConciergeSessionRow } from "@/features/guest-ai-concierge/concierge-cabinet-queries";
import {
  addConciergeExtraServiceAction,
  createConciergeCleaningRequestAction,
  createConciergeTechnicianRequestAction,
  escalateConciergeToOperatorAction,
  handBackConciergeSessionAction,
  takeOverConciergeSessionAction,
  type QuickActionResult,
} from "@/features/guest-ai-concierge/quickactions-actions";
import { stayMoment } from "@/lib/stay-dates";

const SHOW = { all: "Everybody", handoff: "For us", active: "Assistant" } as const;
type Show = keyof typeof SHOW;

const state = (s: ConciergeSessionRow): { label: string; tone: Tone } =>
  s.takenOver ? { label: "You answer", tone: "ok" } : s.status === "handoff" ? { label: "Asked for us", tone: "warn" } : s.status === "active" ? { label: "Assistant answers", tone: "ok" } : { label: "In the archive", tone: "quiet" };

export function ConciergeWorkspace({ sessions, photos }: { sessions: ConciergeSessionRow[]; photos: Record<string, string> }) {
  const [show, setShow] = React.useState<Show>("all");
  const [activeId, setActiveId] = React.useState<string | null>(sessions[0]?.id ?? null);
  const [messages, setMessages] = React.useState<ThreadMessage[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [draftIsAi, setDraftIsAi] = React.useState(false);
  /** What is running now: one thing at a time. */
  const [busy, setBusy] = React.useState<string | null>(null);
  const streamRef = React.useRef<HTMLOListElement>(null);
  const active = sessions.find((s) => s.id === activeId) ?? null;
  const shown = sessions.filter((s) => show === "all" || s.status === show);

  const current = React.useRef(activeId);
  const load = React.useCallback(async (id: string) => {
    setLoading(true);
    const res = await loadConciergeThreadAction(id).catch(() => null);
    // Another chat was opened while this one was on its way.
    if (current.current !== id) return;
    if (res?.ok) setMessages(res.messages);
    else {
      setMessages([]);
      setError(res?.error ?? "The chat did not open. Try again.");
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    current.current = activeId;
    setDraft("");
    setDraftIsAi(false);
    setNotice(null);
    setError(null);
    setMessages([]);
    if (activeId) void load(activeId);
  }, [activeId, load]);

  React.useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function run<T extends { ok: boolean; error?: string }>(key: string, call: () => Promise<T>, done: (res: Extract<T, { ok: true }>) => void | Promise<void>) {
    if (busy) return;
    const id = activeId;
    setBusy(key);
    setError(null);
    setNotice(null);
    const res = await call().catch(() => null);
    if (current.current === id) {
      if (res?.ok) await done(res as Extract<T, { ok: true }>);
      else setError(res?.error ?? "That did not work. Try again.");
    }
    setBusy(null);
  }

  const quick = (key: string, act: (id: string) => Promise<QuickActionResult>) =>
    run(key, () => act(activeId!), async (res) => {
      setNotice(res.message);
      await load(activeId!);
    });

  const write = () =>
    run("draft", () => generateConciergeDraftAction(activeId!), (res) => {
      setDraft(res.draft);
      setDraftIsAi(true);
    });

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || !activeId) return;
    void run("send", () => postConciergeStaffReplyAction(activeId, body), (res) => {
      setMessages(res.messages);
      setDraft("");
      setDraftIsAi(false);
    });
  }

  const name = active?.guestName ?? "Guest without a name";
  return (
    <>
      <div className="chat-desk">
        <section className="work-card chat-list" aria-label="Guests">
          <div className="chat-who" role="group" aria-label="Which chats">
            {(Object.keys(SHOW) as Show[]).map((k) => (
              <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
                {SHOW[k]}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="case-none">{show === "handoff" ? "Nobody waits for you." : "No chats here now."}</p>
          ) : (
            <ul>
              {shown.map((s) => (
                <li key={s.id}>
                  <button type="button" aria-pressed={s.id === activeId} onClick={() => setActiveId(s.id)}>
                    <VillaThumb url={s.villaId ? photos[s.villaId] : undefined} code={s.villaCode} />
                    <span className="who">
                      <b>{s.guestName ?? "Guest without a name"}</b>
                      <StateDot tone={state(s).tone}>{state(s).label}</StateDot>
                    </span>
                    <small>{s.lastMessageAt ? stayMoment(s.lastMessageAt) : ""}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {active && (
          <section className="work-card chat-open" aria-label={`Chat with ${name}`}>
            <div className="head">
              <h2>{name}</h2>
              <p>{[active.villaCode, active.bookingCode].filter(Boolean).join(", ")}</p>
              <div className="aside">
                {active.takenOver ? (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void quick("handback", handBackConciergeSessionAction)}>
                    {busy === "handback" ? "Giving back…" : "Give back to the assistant"}
                  </button>
                ) : (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void quick("takeover", takeOverConciergeSessionAction)}>
                    {busy === "takeover" ? "Taking…" : "Answer myself"}
                  </button>
                )}
              </div>
            </div>

            <ol className="talk" ref={streamRef} aria-busy={loading}>
              {messages.length === 0 && !error && <li data-note>{loading ? "Opening the chat…" : "Nothing written yet"}</li>}
              {messages.map((m) =>
                m.author === "system" ? (
                  <li key={m.id} data-note>
                    {m.content}
                  </li>
                ) : (
                  <li key={m.id} data-them={m.author === "guest" || undefined}>
                    <small>
                      <b>{m.author === "guest" ? name : m.author === "staff" ? "Our team" : "Assistant"}</b> {m.createdAt && stayMoment(m.createdAt)}
                    </small>
                    <p>{m.content}</p>
                    {ANSWERS[m.safetyStatus] && <small className="after">{ANSWERS[m.safetyStatus]}</small>}
                  </li>
                ),
              )}
            </ol>

            <div className="chat-press" aria-label="Send somebody">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  if (await askConfirm(`Ask the cleaners to come to ${active.villaCode ?? "the villa"}?`, "Ask them")) void quick("cleaning", createConciergeCleaningRequestAction);
                }}
              >
                {busy === "cleaning" ? "Asking…" : "Send cleaners"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  if (await askConfirm(`Send a technician to ${active.villaCode ?? "the villa"}?`, "Send")) void quick("technician", createConciergeTechnicianRequestAction);
                }}
              >
                {busy === "technician" ? "Sending…" : "Send a technician"}
              </button>
              {active.bookingCode && (
                <FormButton
                  key={active.id}
                  label="Add a paid service"
                  className="btn btn-ghost btn-sm"
                  title="Add a paid service"
                  description={`It goes on the bill of booking ${active.bookingCode}.`}
                  submit="Add"
                  size="sm"
                  initial={{ description: "", amount: "" }}
                  save={async (v) => {
                    const amount = Number(v.amount);
                    if (!v.description.trim() || v.amount === "" || !Number.isFinite(amount) || amount < 0) return { ok: false, error: "Write what it is and how much it costs." };
                    const res = await addConciergeExtraServiceAction(active.id, { description: v.description.trim(), amount });
                    if (res.ok) {
                      setNotice(res.message);
                      void load(active.id);
                    }
                    return res;
                  }}
                >
                  {(v, set) => (
                    <>
                      <Row label="What it is" wide>
                        <Input value={v.description} maxLength={200} placeholder="Airport pickup" onChange={(e) => set({ description: e.target.value })} />
                      </Row>
                      <Row label="Price, IDR" wide>
                        <Input type="number" min={0} step={1} value={v.amount} onChange={(e) => set({ amount: e.target.value })} />
                      </Row>
                    </>
                  )}
                </FormButton>
              )}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void quick("escalate", escalateConciergeToOperatorAction)}>
                {busy === "escalate" ? "Passing on…" : "Pass to the manager"}
              </button>
              {notice && <span role="status">{notice}</span>}
            </div>
            <Problem>{error}</Problem>

            <form className="chat-write" onSubmit={send} data-draft={draftIsAi || undefined}>
              {draftIsAi && <b className="by-ai">Written by the assistant. Read it before you send it</b>}
              <textarea
                aria-label="Your answer"
                rows={3}
                value={draft}
                disabled={busy === "send"}
                placeholder={active.takenOver ? "The guest reads this on the stay page" : "The guest reads this. After your answer the assistant stops writing here"}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (!e.target.value) setDraftIsAi(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
                }}
              />
              <div className="acts">
                <button type="submit" className="btn btn-primary" disabled={busy !== null || !draft.trim()}>
                  {busy === "send" ? "Sending…" : "Send"}
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void write()}>
                  {busy === "draft" ? "Writing…" : draftIsAi ? "Write another" : "Let the assistant write"}
                </button>
              </div>
            </form>
          </section>
        )}
      </div>
      {active && <CommitmentsPanel key={active.id} sessionId={active.id} />}
    </>
  );
}
