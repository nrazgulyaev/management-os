"use client";

import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { Textarea } from "@/components/ui/textarea";
import { acknowledgeHandoffAction, archiveSessionAction, resolveHandoffAction, type AdminActionResult } from "@/features/guest-ai-concierge/handoff-actions";

const send = (act: (prev: AdminActionResult | null, data: FormData) => Promise<AdminActionResult>, values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return act(null, data);
};

/** The guest sees at once that somebody took it. */
export function AcknowledgeHandoffButton({ id }: { id: string }) {
  return <ActButton label="We are on it" busyLabel="Telling the guest…" className="btn btn-primary" act={() => send(acknowledgeHandoffAction, { id })} />;
}

export function ResolveHandoffButton({ id, primary }: { id: string; primary: boolean }) {
  return (
    <FormButton
      label="Mark as done"
      className={primary ? "btn btn-primary" : "btn btn-ghost"}
      title="Is it done?"
      description="The guest gets a note that the request is closed."
      submit="Mark as done"
      size="sm"
      initial={{ note: "" }}
      save={(v) => send(resolveHandoffAction, { id, note: v.note.trim() })}
    >
      {(v, set) => (
        <Row label="A last word to the guest" hint="The guest reads this. Leave it empty to send only the note." wide>
          <Textarea rows={3} maxLength={500} value={v.note} onChange={(e) => set({ note: e.target.value })} />
        </Row>
      )}
    </FormButton>
  );
}

export function ArchiveSessionButton({ id }: { id: string }) {
  return (
    <ActButton
      label="Move to the archive"
      className="btn btn-ghost"
      sure="Move this chat to the archive? The next message from the guest starts a new chat."
      act={() => send(archiveSessionAction, { id })}
    />
  );
}
