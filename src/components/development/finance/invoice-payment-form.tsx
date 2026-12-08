"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recordInvoicePayment } from "@/lib/development/server/invoices/invoice-actions";

/**
 * Pay (bill) / receive (receivable) an invoice. One server transaction
 * moves the money through the chosen bank account (dev_transactions +
 * balance), updates the invoice, and — for a vendor bill on a PO — the PO's
 * paid amount and the budget commitment. A PO bill that is not matched to
 * delivered goods (or exceeds the PO) needs an override reason.
 */
export function InvoicePaymentForm({
  invoiceId,
  outstandingMinor,
  currency,
  invoiceType = "payable",
  bankAccounts = [],
  matchWarning = null,
  heldRetentionMinor = "0",
}: {
  invoiceId: string;
  /** What may be paid now (outstanding minus held retention). */
  outstandingMinor: string;
  /** Retention still held back on the bill (not payable until released). */
  heldRetentionMinor?: string;
  currency: string;
  invoiceType?: string;
  bankAccounts?: Array<{ id: string; label: string }>;
  /** Set when the bill is not matched to its PO / receipt. */
  matchWarning?: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const scale = currency === "USDT" ? 1_000_000 : 100;
  const outstandingMajor = Number(outstandingMinor) / scale;
  const [amount, setAmount] = useState<string>(outstandingMajor.toFixed(2));
  const [bankAccountId, setBankAccountId] = useState<string>(bankAccounts[0]?.id ?? "");
  const [paymentDate, setPaymentDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [overrideReason, setOverrideReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const verb = invoiceType === "receivable" ? "Record receipt" : "Pay bill";

  if (bankAccounts.length === 0) {
    return (
      <div className="rounded-md border border-line-soft bg-surface p-4 text-sm text-ink-3">
        No active {currency} bank account. Add one in{" "}
        <Link href="/development-os/finance/bank-accounts" className="underline">
          Finance → Bank accounts
        </Link>{" "}
        to record this payment.
      </div>
    );
  }

  const needsReason = !!matchWarning && invoiceType === "payable";
  const disabled =
    pending ||
    !amount ||
    Number(amount) <= 0 ||
    Number(amount) > outstandingMajor ||
    !bankAccountId ||
    !paymentDate ||
    (needsReason && overrideReason.trim().length < 5);

  return (
    <div className="rounded-md border border-line-soft bg-surface p-4 space-y-3">
      {needsReason && (
        <p role="alert" className="text-xs text-danger">
          {matchWarning} Paying anyway needs a reason (kept on the bill and the
          bank transaction).
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 flex-1 min-w-[160px]">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">
            Amount ({currency})
          </span>
          <input
            type="number"
            step="0.01"
            min="0.01"
            max={outstandingMajor}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="rounded border border-line-soft p-1.5 text-sm w-full"
          />
          <span className="text-[11px] text-ink-tertiary">
            Payable now: {outstandingMajor.toFixed(2)}
            {Number(heldRetentionMinor) > 0
              ? ` · ${(Number(heldRetentionMinor) / scale).toFixed(2)} held as retention`
              : ""}
          </span>
        </label>
        <label className="flex flex-col gap-1 min-w-[200px]">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">
            {invoiceType === "receivable" ? "Into account" : "From account"}
          </span>
          <select
            value={bankAccountId}
            onChange={(e) => setBankAccountId(e.target.value)}
            className="rounded border border-line-soft p-1.5 text-sm"
          >
            {bankAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">Date</span>
          <input
            type="date"
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
            className="rounded border border-line-soft p-1.5 text-sm"
          />
        </label>
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => {
            setError(null);
            setDone(null);
            startTransition(async () => {
              const minor = BigInt(Math.round(Number(amount) * scale)).toString();
              const res = await recordInvoicePayment({
                invoiceId,
                amountMinor: minor,
                bankAccountId,
                paymentDate,
                overrideReason: needsReason ? overrideReason.trim() : undefined,
              });
              if (res.ok) setDone(`Recorded as ${res.transactionCode} — invoice ${res.status.replace("_", " ")}.`);
              else setError(res.error);
            });
          }}
        >
          {pending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
          {verb}
        </Button>
      </div>
      {needsReason && (
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">
            Override reason
          </span>
          <input
            type="text"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            placeholder="e.g. advance payment agreed in contract §4"
            className="rounded border border-line-soft p-1.5 text-sm w-full"
          />
        </label>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
      {done && <p className="text-xs text-success">{done}</p>}
      <p className="text-[11px] text-ink-tertiary">
        Records the bank transaction and updates the invoice in one step
        {invoiceType === "payable" ? " — and, for a PO bill, the PO and its budget reservation." : "."}
      </p>
    </div>
  );
}
