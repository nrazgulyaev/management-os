"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import {
  askRefundAgainAction,
  refundSentByHandAction,
  requestRefundAction,
  withdrawRefundAction,
  type RefundActionResult,
} from "@/features/direct-booking/deposit-actions";
import { formatMinor } from "@/features/direct-booking/detail-pure";
import { minorToDecimal, parseMajorToMinor } from "@/lib/development/construction-money/cost-control-pure";

const field = "w-full min-h-[44px] rounded-md border border-line-soft bg-surface px-3 text-sm text-ink";

function useRefundCall(onDone?: () => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const run = (call: () => Promise<RefundActionResult>) =>
    start(async () => {
      setError(null);
      const res = await call().catch(() => ({ ok: false as const, error: "That did not work. Reload the page and check the list before trying again." }));
      if (!res.ok) return setError(res.error);
      onDone?.();
      router.refresh();
    });
  return { busy, error, setError, run };
}

const problem = (error: string | null) =>
  error && (
    <p role="alert" className="m-0 text-[13px] text-danger">
      {error}
    </p>
  );

export function RefundButton({
  depositId,
  bookingId,
  currency,
  maxMinor,
  providerReturns,
  extraIntentId,
}: {
  depositId: string;
  bookingId: string | null;
  currency: string;
  maxMinor: string;
  providerReturns: boolean;
  /** Set for a second payment: it goes back whole. */
  extraIntentId?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [amount, setAmount] = React.useState(() => minorToDecimal(BigInt(maxMinor)));
  const [reason, setReason] = React.useState("");
  const { busy, error, setError, run } = useRefundCall(() => setOpen(false));
  const label = extraIntentId ? "Return the second payment" : "Return money";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let minor: bigint;
    try {
      minor = parseMajorToMinor(amount, "USD");
    } catch {
      return setError("Write the amount as a number, for example 1500000 or 120.50.");
    }
    if (minor <= 0n || minor > BigInt(maxMinor)) return setError(`Enter an amount up to ${formatMinor(BigInt(maxMinor), currency)}.`);
    run(() => requestRefundAction({ depositId, amountMinor: minor.toString(), reason, extraIntentId }));
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm min-h-[44px]"
        onClick={() => {
          setAmount(minorToDecimal(BigInt(maxMinor)));
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </button>
      <Modal open={open} onOpenChange={setOpen} size="sm">
        <form onSubmit={submit}>
          <ModalHeader title={label} onClose={() => setOpen(false)} />
          <ModalBody>
            <div className="flex flex-col gap-3 text-[13px] text-ink-2">
              <label className="flex flex-col gap-1">
                Amount in {currency}
                <input className={field} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} readOnly={!!extraIntentId} required />
              </label>
              <label className="flex flex-col gap-1">
                Why the money goes back
                <textarea className={`${field} py-2`} rows={3} minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} required />
              </label>
              <p className="m-0 rounded-md border border-line-soft bg-canvas p-3">
                {providerReturns
                  ? "The payment provider returns this to the guest's card or wallet. It is done only when the provider confirms."
                  : "The provider cannot return this payment. Sending it records what is owed; a person then sends the money and records the proof here."}
              </p>
              {!extraIntentId && (
                <p className="m-0">
                  Returning money does not cancel the booking or change its price.
                  {bookingId && (
                    <>
                      {" "}
                      <Link href={`/dashboard/bookings/${bookingId}`} className="text-accent underline">
                        Cancel or edit the booking
                      </Link>
                    </>
                  )}
                </p>
              )}
              {problem(error)}
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Close
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "Sending…" : providerReturns ? "Return through the provider" : "Record a refund to send"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}

export function RefundNextStep({ refundId, status }: { refundId: string; status: string }) {
  const [open, setOpen] = React.useState(false);
  const [proof, setProof] = React.useState("");
  const { busy, error, setError, run } = useRefundCall(() => setOpen(false));

  if (status === "sending") {
    return (
      <div className="flex flex-col gap-1">
        <button type="button" className="btn btn-secondary btn-sm min-h-[44px] self-start" disabled={busy} onClick={() => run(() => askRefundAgainAction({ refundId }))}>
          {busy ? "Asking…" : "Ask again"}
        </button>
        {problem(error)}
      </div>
    );
  }
  if (status !== "by_hand") return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary btn-sm min-h-[44px]"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          I sent the money
        </button>
        <button type="button" className="btn btn-ghost btn-sm min-h-[44px]" disabled={busy} onClick={() => run(() => withdrawRefundAction({ refundId }))}>
          Withdraw
        </button>
      </div>
      {!open && problem(error)}
      <Modal open={open} onOpenChange={setOpen} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => refundSentByHandAction({ refundId, proofNote: proof }));
          }}
        >
          <ModalHeader title="I sent the money" onClose={() => setOpen(false)} />
          <ModalBody>
            <div className="flex flex-col gap-3 text-[13px] text-ink-2">
              <label className="flex flex-col gap-1">
                How it was sent: bank, date, transfer number
                <textarea className={`${field} py-2`} rows={3} minLength={3} maxLength={500} value={proof} onChange={(e) => setProof(e.target.value)} required />
              </label>
              <p className="m-0">Record this only after the money has left your account.</p>
              {problem(error)}
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Close
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "Saving…" : "Record as returned"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
