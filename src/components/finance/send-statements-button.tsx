"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { approveAndSendStatement } from "@/features/finance/statement-actions";

export interface SendableStatement {
  id: string;
  ownerName: string;
  email: string | null;
  /** "November 2026, V-07" */
  what: string;
  net: string;
  /** The net is below zero: it will be taken off the balance. */
  below: boolean;
  draft: boolean;
}

type Outcome = "sending" | "sent" | { error: string };

/** Emails every chosen statement one after another and puts its net on the owner's balance. */
export function SendStatementsButton({ statements }: { statements: SendableStatement[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [results, setResults] = React.useState<Record<string, Outcome>>({});
  const [list, setList] = React.useState<SendableStatement[]>([]);
  const [busy, setBusy] = React.useState(false);

  const show = () => {
    setList(statements);
    // Drafts were not checked by anyone yet, so they are never chosen in advance.
    setPicked(new Set(statements.filter((s) => s.email && !s.draft).map((s) => s.id)));
    setResults({});
    setOpen(true);
  };
  const close = () => {
    if (busy) return;
    setOpen(false);
    if (Object.keys(results).length > 0) router.refresh();
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const queue = list.filter((s) => picked.has(s.id) && results[s.id] !== "sent");
  const sent = Object.values(results).filter((r) => r === "sent").length;
  const drafts = queue.filter((s) => s.draft).length;

  const send = async () => {
    setBusy(true);
    for (const s of queue) {
      setResults((r) => ({ ...r, [s.id]: "sending" }));
      const res = await approveAndSendStatement(s.id).catch(() => ({ ok: false, error: "No connection. Try again." }));
      setResults((r) => ({ ...r, [s.id]: res.ok ? "sent" : { error: res.error ?? "It was not sent." } }));
    }
    setBusy(false);
  };

  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={show} data-testid="statements-send-trigger">
        Send to owners
      </button>
      <Modal open={open} onOpenChange={(o) => !o && close()} size="lg">
        <ModalHeader
          title="Send statements to owners"
          description="Each owner gets an email, and the net goes to the owner's balance."
          onClose={close}
        />
        <ModalBody>
          <ul className="send-list">
            {list.map((s) => {
              const r = results[s.id];
              return (
                <li key={s.id}>
                  <label>
                    <input type="checkbox" checked={picked.has(s.id)} disabled={busy || !s.email || r === "sent"} onChange={() => toggle(s.id)} />
                    <span className="who">
                      <b>{s.ownerName}</b>
                      <small>{s.what}{s.draft ? ", draft: will be approved" : ""}</small>
                      <small data-tone={!s.email || typeof r === "object" ? "danger" : undefined}>
                        {typeof r === "object" ? r.error : (s.email ?? "No email. Add it on the owner's page.")}
                      </small>
                    </span>
                    <span className="net">
                      <b data-below={s.below ? "" : undefined}>{s.net}</b>
                      <small role="status">{r === "sent" ? "Sent" : r === "sending" ? "Sending…" : s.below ? "taken off the balance" : ""}</small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </ModalBody>
        <ModalFooter help={drafts > 0 && !busy ? `${drafts} ${drafts === 1 ? "draft" : "drafts"} will be approved first` : undefined}>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>{sent > 0 ? "Close" : "Cancel"}</button>
          {(queue.length > 0 || sent === 0) && (
            <button type="button" className="btn btn-primary" onClick={send} disabled={busy || queue.length === 0}>
              {busy ? `Sent ${sent}…` : `Send ${queue.length}`}
            </button>
          )}
        </ModalFooter>
      </Modal>
    </>
  );
}
