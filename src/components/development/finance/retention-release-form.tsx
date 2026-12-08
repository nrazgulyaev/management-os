"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { releaseRetention } from "@/lib/development/server/invoices/invoice-actions";

/**
 * Release retention held on a vendor bill. Releasing does not move money:
 * the released amount becomes payable and is paid with "Pay bill" (same
 * bank-transaction path as every other bill payment).
 */
export function RetentionReleaseForm({
  invoiceId,
  heldMinor,
  currency,
  dueDate,
}: {
  invoiceId: string;
  heldMinor: string;
  currency: string;
  dueDate: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const scale = currency === "USDT" ? 1_000_000 : 100;
  const heldMajor = Number(heldMinor) / scale;
  const [amount, setAmount] = useState(heldMajor.toFixed(2));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const early = !!dueDate && dueDate > today;

  const disabled =
    pending || !(Number(amount) > 0) || Number(amount) > heldMajor || note.trim().length < 5;

  return (
    <div className="rounded-md border border-line-soft bg-surface p-4 space-y-3">
      <p className="text-sm">
        <span className="font-medium">
          {heldMajor.toFixed(2)} {currency}
        </span>{" "}
        held as retention
        {dueDate ? ` · expected release ${dueDate}` : ""}.
      </p>
      {early && (
        <p role="alert" className="text-xs text-warning">
          The expected release date has not been reached yet — release early only if the works are accepted.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 min-w-[140px]">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">
            Release ({currency})
          </span>
          <input
            type="number"
            step="0.01"
            min="0.01"
            max={heldMajor}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="rounded border border-line-soft p-1.5 text-sm w-full"
          />
        </label>
        <label className="flex flex-col gap-1 flex-1 min-w-[240px]">
          <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">Reason</span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. works accepted, defects period over"
            className="rounded border border-line-soft p-1.5 text-sm w-full"
          />
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={disabled}
          onClick={() => {
            setError(null);
            setDone(null);
            startTransition(async () => {
              const minor = BigInt(Math.round(Number(amount) * scale));
              const res = await releaseRetention({
                invoiceId,
                amountMinor: minor >= BigInt(heldMinor) ? undefined : minor.toString(),
                note: note.trim(),
              });
              if (res.ok) {
                setDone("Released — it is now payable with “Pay bill”.");
              } else setError(res.error);
            });
          }}
        >
          {pending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
          Release retention
        </Button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      {done && <p className="text-xs text-success">{done}</p>}
    </div>
  );
}
