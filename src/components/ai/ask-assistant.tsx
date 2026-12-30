"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { ActButton, Problem, Row } from "@/components/finance/finance-form";
import { useAgentStream } from "@/features/ai-agents/use-stream";
import { setAgentEnabledAction } from "@/features/ai-agents/agent-config-actions";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";
import { refreshOperationsCopilotSummaryAction } from "@/features/ai/operations-copilot/actions";
import { stayMoment } from "@/lib/stay-dates";

export interface Said {
  id: string;
  mine: boolean;
  text: string;
  at: string;
}

/** The conversation and the box under it. */
export function AskAssistant({ code, name, before = [], off }: { code: string; name: string; before?: Said[]; off?: string }) {
  const router = useRouter();
  const stream = useAgentStream({ agentCode: code, mode: "chat" });
  const [said, setSaid] = React.useState(before);
  const [text, setText] = React.useState("");
  const list = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [said, stream.latestDelta]);

  async function send() {
    const question = text.trim();
    if (!question || stream.streaming) return;
    const id = String(Date.now());
    setSaid((old) => [...old, { id, mine: true, text: question, at: new Date().toISOString() }]);
    setText("");
    const reply = await stream.send(question);
    if (reply.ok) {
      setSaid((old) => [...old, { id: `${id}-answer`, mine: false, text: reply.text, at: new Date().toISOString() }]);
      router.refresh();
    } else {
      // Not asked after all: the question goes back into the box.
      setSaid((old) => old.filter((m) => m.id !== id));
      setText(question);
    }
  }

  return (
    <>
      {(said.length > 0 || stream.streaming) && (
        <ul className="talk ask-talk" ref={list}>
          {said.map((m) => (
            <li key={m.id} data-them={m.mine ? undefined : ""}>
              <small>
                <b>{m.mine ? "Question" : name}</b> {stayMoment(m.at)}
              </small>
              <p>{m.text}</p>
            </li>
          ))}
          {stream.streaming && (
            <li data-them="">
              <small>
                <b>{name}</b> writes now
              </small>
              <p>{stream.latestDelta || "…"}</p>
            </li>
          )}
        </ul>
      )}
      {off ? (
        <p className="case-none">{off}</p>
      ) : (
        <form
          className="chat-write"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
            maxLength={4000}
            aria-label={`Question to ${name}`}
            placeholder="Put the facts into the question. The assistant does not open your bookings or money by itself."
          />
          <Problem>{stream.error}</Problem>
          <div className="acts">
            <button type="submit" className="btn btn-primary" disabled={stream.streaming || !text.trim()}>
              {stream.streaming ? "Writes…" : "Ask"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

export function AskButton({ people }: { people: { code: string; name: string }[] }) {
  const [open, setOpen] = React.useState(false);
  const [code, setCode] = React.useState(people[0]?.code ?? "");
  const who = people.find((p) => p.code === code);
  if (!who) return null;
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Ask an assistant
      </button>
      <Modal open={open} onOpenChange={setOpen} size="lg">
        <ModalHeader title="Ask an assistant" description="It answers here. Nothing is sent or changed." onClose={() => setOpen(false)} />
        <ModalBody>
          <div className="fin-form">
            <Row label="Who to ask" wide>
              <select value={code} onChange={(e) => setCode(e.target.value)}>
                {people.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Row>
          </div>
          <AskAssistant key={code} code={code} name={who.name} />
        </ModalBody>
      </Modal>
    </>
  );
}

export function SwitchButton({ agentKey, on, name }: { agentKey: string; on: boolean; name: string }) {
  return (
    <ActButton
      label={on ? "Switch off" : "Switch on"}
      className={on ? "btn btn-ghost" : "btn btn-primary"}
      sure={on ? `Switch off “${name}”? It stops at once.` : undefined}
      act={async () => {
        const res = await setAgentEnabledAction({ agentKey: agentKey as ConfigurableAgentKey, enabled: !on });
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function NewBriefingButton({ first }: { first: boolean }) {
  return (
    <ActButton
      label={first ? "Make the briefing" : "Make a new one"}
      busyLabel="Looks through the day…"
      className="btn btn-primary"
      act={async () => {
        const res = await refreshOperationsCopilotSummaryAction();
        return res.ok ? { ok: true } : { ok: false, error: "The briefing did not come out. Try again." };
      }}
    />
  );
}
