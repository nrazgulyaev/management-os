"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ActButton, Problem, useSave } from "@/components/finance/finance-form";
import { askText } from "@/components/ui/ask";
import { approveOwnerStayRequestAction, cancelOwnerStayRequestAction, rejectOwnerStayRequestAction } from "@/features/owner-stays/actions";
import { bridgeOwnerStayRequestAction, bridgePendingOwnerStaysAction, completeOwnerStayRequestAction, reverseOwnerStayFinanceBridgeAction } from "@/features/owner-stays/finance-bridge-actions";
import { applyRelocationCandidateAction, approveRelocationCandidateAction, findRelocationCandidatesAction, rejectRelocationCandidateAction } from "@/features/owner-stays/relocation-actions";
import type { ActionResult } from "@/features/projects/actions";

type Act = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

async function send(act: Act, values: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

export function ApproveButton({ id, who, className = "btn btn-primary" }: { id: string; who: string; className?: string }) {
  return (
    <ActButton label="Approve" className={className} sure={`Approve the stay of ${who}? The nights are taken in the calendar and the owner gets a message.`} act={() => send(approveOwnerStayRequestAction, { id, decision: "approved" })} />
  );
}

export function DeclineButton({ id, className = "btn" }: { id: string; className?: string }) {
  const { busy, error, run } = useSave();
  return (
    <span className="fin-act">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          const why = await askText("Decline this stay? The owner reads your reason.", { label: "Reason", type: "note", min: 3, confirmLabel: "Decline" });
          if (why !== null) run(() => send(rejectOwnerStayRequestAction, { id, decision: "rejected", adminNotes: why }));
        }}
      >
        {busy ? "Saving…" : "Decline"}
      </button>
      <Problem>{error}</Problem>
    </span>
  );
}

export function CancelButton({ id }: { id: string }) {
  return <ActButton label="Cancel the request" className="btn btn-ghost" sure="Cancel this request? Use it when the owner changed their mind." act={() => send(cancelOwnerStayRequestAction, { id })} />;
}

export function FinishButton({ id }: { id: string }) {
  return <ActButton label="Mark as finished" className="btn btn-primary" act={() => send(completeOwnerStayRequestAction, { id })} />;
}

export function ToFinanceButton({ id, className = "btn" }: { id: string; className?: string }) {
  return <ActButton label="Add to finance" busyLabel="Adding…" className={className} act={() => send(bridgeOwnerStayRequestAction, { id })} />;
}

export function TakeBackButton({ id }: { id: string }) {
  return (
    <ActButton
      label="Take back from finance"
      className="btn btn-ghost btn-sm"
      sure="Take this charge back? It is removed from the owner's statement while the month is open."
      act={() => send(reverseOwnerStayFinanceBridgeAction, { id, reason: "Taken back by hand" })}
    />
  );
}

/** One press that says what came of it. */
function Press({ label, busyLabel, className, act }: { label: string; busyLabel: string; className: string; act: () => Promise<{ bad?: boolean; text: string }> }) {
  const router = useRouter();
  const [said, setSaid] = React.useState<{ bad?: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <span className="press">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() =>
          start(async () => {
            setSaid(await act().catch(() => ({ bad: true, text: "That did not work. Try again." })));
            router.refresh();
          })
        }
      >
        {busy ? busyLabel : label}
      </button>
      {said && (
        <span role={said.bad ? "alert" : "status"} data-bad={said.bad || undefined}>
          {said.text}
        </span>
      )}
    </span>
  );
}

export function AllToFinanceButton() {
  return (
    <Press
      label="Add all to finance"
      busyLabel="Adding…"
      className="btn btn-primary"
      act={async () => {
        const res = await bridgePendingOwnerStaysAction(null, new FormData());
        if (!res.ok) return { bad: true, text: res.error };
        const left = (res.checked ?? 0) - (res.bridged ?? 0);
        return { text: `${res.bridged ?? 0} added${left > 0 ? `, ${left} left out` : ""}` };
      }}
    />
  );
}

export function FindVillaButton({ id, again }: { id: string; again: boolean }) {
  return (
    <Press
      label={again ? "Look again" : "Find another villa"}
      busyLabel="Looking…"
      className={again ? "btn" : "btn btn-primary"}
      act={async () => {
        const fd = new FormData();
        fd.set("ownerStayRequestId", id);
        const res = await findRelocationCandidatesAction(null, fd);
        if (!res.ok) return { bad: true, text: res.error };
        const n = res.created ?? 0;
        return n === 0 ? { bad: true, text: "No similar villa is free on those nights" } : { text: n === 1 ? "Found one villa" : `Found ${n} villas` };
      }}
    />
  );
}

/** A villa is chosen and the guest is moved in one go. An already chosen one is only moved. */
export function MoveGuestButton({ id, chosen, to, guest }: { id: string; chosen: boolean; to: string; guest: string }) {
  return (
    <ActButton
      label="Move the guest here"
      busyLabel="Moving…"
      className="btn btn-sm"
      sure={`Move ${guest} to ${to}? The booking changes at once. Tell the guest yourself, no message is sent.`}
      act={async () => {
        if (!chosen) {
          const ok = await send(approveRelocationCandidateAction, { id, decision: "approved" });
          if (!ok.ok) return ok;
        }
        return send(applyRelocationCandidateAction, { id });
      }}
    />
  );
}

export function NotThisVillaButton({ id }: { id: string }) {
  return <ActButton label="Not this one" act={() => send(rejectRelocationCandidateAction, { id, decision: "rejected" })} />;
}
