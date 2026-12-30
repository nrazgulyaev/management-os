"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Problem } from "@/components/finance/finance-form";
import { ConfirmDialog } from "@/components/ui/primitives";
import { disconnectPaymentConnectionAction, testPaymentConnectionAction } from "@/lib/payment-processors/connection-actions";

/** Check that the account answers, or let it go. */
export function PaymentConnectionActions({ connectionId, status }: { connectionId: string; status: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  if (status === "archived") return <span className="desk-note">Disconnected. Connect it again as a new account.</span>;

  const runTest = () => {
    setError(null);
    setSaid(null);
    startTransition(async () => {
      const r = await testPaymentConnectionAction({ connectionId }).catch(() => ({ ok: false as const, error: "The account did not answer. Try again." }));
      if (!r.ok) return setError(r.error);
      if (r.mode === "dry_run") setSaid("Saved, but this service does not take money here yet.");
      else if (r.connected) setSaid("It works.");
      else setError(String(r.details?.error ?? "The account refused our keys. Connect it again with new ones."));
      router.refresh();
    });
  };

  return (
    <span className="fin-act">
      <span className="chat-press">
        {said && <span role="status">{said}</span>}
        <button type="button" className="btn btn-primary" onClick={runTest} disabled={pending}>
          {pending ? "Checking…" : "Check it now"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setConfirmOpen(true)} disabled={pending}>
          Disconnect
        </button>
      </span>
      <Problem>{error}</Problem>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={async () => {
          const r = await disconnectPaymentConnectionAction({ connectionId });
          if (!r.ok) {
            setError(r.error);
            throw new Error(r.error);
          }
          router.push("/dashboard/payments");
          router.refresh();
        }}
        title="Disconnect this account?"
        description="Guests who are paying right now will not finish, and we stop hearing about new payments."
        confirmLabel="Disconnect"
        tone="destructive"
        warning="To connect it again, you need the keys from its site."
      />
    </span>
  );
}
