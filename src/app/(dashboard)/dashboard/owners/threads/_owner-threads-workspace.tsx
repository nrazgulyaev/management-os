"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { Problem } from "@/components/finance/finance-form";
import { generateOwnerReplyDraftAction, loadOwnerThreadForMgmtAction, postMgmtThreadReplyAction, setOwnerThreadStatusAction } from "@/features/owner-portal/mgmt-thread-actions";
import type { MgmtOwnerThreadDetail } from "@/features/owner-portal/mgmt-threads";

export interface OwnerThreadRow {
  id: string;
  ownerId: string;
  ownerName: string;
  kind: string;
  subject: string;
  status: string;
  unreadCount: number;
  lastMessageAt: string;
  lastActorKind: string | null;
}

const ABOUT: Record<string, string> = {
  general: "General",
  dispute: "Does not agree with a statement",
  personal_stay_request: "Own stay",
  maintenance_question: "Repairs",
  tax_question: "Taxes and statements",
  onboarding: "Starting with us",
  offboarding: "Leaving us",
  other: "Something else",
};

const STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "quiet" },
  resolved: { label: "Answered", tone: "ok" },
  escalated: { label: "With the manager", tone: "warn" },
  archived: { label: "Put away", tone: "quiet" },
};

const SHOW = { wait: "Wait", all: "All" } as const;

// Fixed zone: the server and the browser must write the same text.
const at = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" });
const waits = (t: OwnerThreadRow) => t.status !== "archived" && t.status !== "resolved" && (t.lastActorKind === "owner" || t.unreadCount > 0);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

export function OwnerThreadsWorkspace({ threads, canDraft }: { threads: OwnerThreadRow[]; canDraft: boolean }) {
  const router = useRouter();
  const waiting = threads.filter(waits);
  const [show, setShow] = React.useState<keyof typeof SHOW>(waiting.length > 0 ? "wait" : "all");
  const [openId, setOpenId] = React.useState((waiting[0] ?? threads[0])!.id);
  const [letter, setLetter] = React.useState<MgmtOwnerThreadDetail | null>(null);
  const [text, setText] = React.useState("");
  const [byAi, setByAi] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"load" | "draft" | "send" | "status" | null>("load");
  const end = React.useRef<HTMLUListElement>(null);
  const open = threads.find((t) => t.id === openId) ?? threads[0]!;
  // The open letter stays in the list after it is answered.
  const list = show === "all" ? threads : threads.filter((t) => waits(t) || t.id === openId);

  React.useEffect(() => {
    let current = true;
    setLetter(null);
    setText("");
    setByAi(false);
    setError(null);
    setBusy("load");
    loadOwnerThreadForMgmtAction(openId)
      .catch(() => ({ ok: false as const, error: "The letter did not load. Choose it again." }))
      .then((res) => {
        if (!current) return;
        if (res.ok) setLetter(res.thread);
        else setError(res.error);
        setBusy(null);
      });
    return () => {
      current = false;
    };
  }, [openId]);

  React.useEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight;
  }, [letter]);

  async function act<R extends { ok: true } | { ok: false; error: string }>(what: "draft" | "send" | "status", call: () => Promise<R>, done: (r: Extract<R, { ok: true }>) => void) {
    setBusy(what);
    setError(null);
    const res = await call().catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
    if (res.ok) done(res as Extract<R, { ok: true }>);
    else setError((res as { error: string }).error);
    setBusy(null);
  }

  const send = () =>
    act("send", () => postMgmtThreadReplyAction(openId, text.trim()), (r) => {
      setLetter(r.thread);
      setText("");
      setByAi(false);
      router.refresh();
    });

  const status = STATUS[letter?.status ?? open.status] ?? STATUS.open!;

  return (
    <div className="chat-desk">
      <section className="work-card chat-list letters">
        <div className="chat-who">
          {(Object.keys(SHOW) as (keyof typeof SHOW)[]).map((k) => (
            <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
              {SHOW[k]} {k === "wait" ? waiting.length : threads.length}
            </button>
          ))}
        </div>
        <ul>
          {list.length === 0 && <li className="case-none">Everybody has an answer.</li>}
          {list.map((t) => (
            <li key={t.id}>
              <button type="button" aria-pressed={t.id === openId} onClick={() => setOpenId(t.id)}>
                <span className="desk-thumb">{initials(t.ownerName)}</span>
                <span className="who">
                  <b>{t.ownerName}</b>
                  <StateDot tone={waits(t) ? "danger" : (STATUS[t.status]?.tone ?? "quiet")}>{waits(t) ? "Waits for an answer" : (STATUS[t.status]?.label ?? "Open")}</StateDot>
                </span>
                <small>{at(t.lastMessageAt).split(",")[0]}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="work-card chat-open">
        <div className="head">
          <h2>{open.subject}</h2>
          <p>
            <a href={`/dashboard/owners/${open.ownerId}`}>{open.ownerName}</a>, {(ABOUT[open.kind] ?? "Something else").toLowerCase()}
          </p>
          <div className="aside">
            <StateDot tone={status.tone}>{status.label}</StateDot>
          </div>
        </div>
        <ul className="talk" ref={end} aria-live="polite">
          {busy === "load" && <li data-note="">Opening the letter…</li>}
          {letter?.messages.length === 0 && <li data-note="">Nothing is written here yet.</li>}
          {letter?.messages.map((m) =>
            m.actorKind === "system" ? (
              <li key={m.id} data-note="">
                {m.body}
              </li>
            ) : (
              <li key={m.id} data-them={m.actorKind === "owner" ? "" : undefined}>
                <small>
                  <b>{m.actorName}</b> {m.sentAt && at(m.sentAt)}
                </small>
                <p>{m.body}</p>
              </li>
            ),
          )}
        </ul>
        <Problem>{error}</Problem>
        <form
          className="chat-write"
          data-draft={byAi || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() && !busy) void send();
          }}
        >
          {byAi && <span className="by-ai">Written by the assistant. Read it before you send.</span>}
          <textarea
            aria-label="Your answer"
            placeholder={`Answer ${open.ownerName}`}
            value={text}
            disabled={!letter || busy === "send"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
          />
          <div className="acts">
            <button type="submit" className="btn btn-primary" disabled={!letter || busy !== null || !text.trim()}>
              {busy === "send" ? "Sending…" : "Send"}
            </button>
            {canDraft && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={!letter || busy !== null}
                onClick={() =>
                  act("draft", () => generateOwnerReplyDraftAction(openId), (r) => {
                    setText(r.draft);
                    setByAi(true);
                  })
                }
              >
                {busy === "draft" ? "Writing…" : "Let the assistant write"}
              </button>
            )}
            {letter &&
              Object.entries(STATUS)
                .filter(([k]) => k !== letter.status)
                .map(([k]) => (
                  <button
                    key={k}
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy !== null}
                    onClick={() =>
                      act("status", () => setOwnerThreadStatusAction(openId, k), (r) => {
                        setLetter(r.thread);
                        router.refresh();
                      })
                    }
                  >
                    {{ open: "Open again", resolved: "Mark as answered", escalated: "Pass to the manager", archived: "Put away" }[k]}
                  </button>
                ))}
          </div>
        </form>
      </section>
    </div>
  );
}
