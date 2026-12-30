"use client";

/**
 * BOQ line — "Record actual" form + per-entry delete.
 *
 * Posts one row into the line's actuals log (qty in the line's unit, the
 * real rate paid, optional source PO, date, note). Validation is shared with
 * the server action via validateBoqActual so both reject the same inputs.
 */

import { askConfirm } from "@/components/ui/ask";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { validateBoqActual } from "@/features/boq/actual-input";
import {
  deleteBoqActualAction,
  recordBoqActualAction,
} from "@/lib/development/server/boq/boq-actual-actions";

export interface RecordActualFormProps {
  lineId: string;
  unit: string;
  /** Planned rate (major units) — pre-fills the rate field. */
  ratePlanned: number;
  purchaseOrders: Array<{ id: string; poCode: string; status: string }>;
}

export function RecordActualForm({
  lineId,
  unit,
  ratePlanned,
  purchaseOrders,
}: RecordActualFormProps) {
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [qty, setQty] = React.useState("");
  const [rate, setRate] = React.useState(String(ratePlanned));
  const [recordedOn, setRecordedOn] = React.useState(today);
  const [poId, setPoId] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const qtyNum = Number(qty.replace(/[\s,]/g, ""));
  const rateNum = Number(rate.replace(/[\s,]/g, ""));
  const lineTotal =
    Number.isFinite(qtyNum) && Number.isFinite(rateNum) ? qtyNum * rateNum : 0;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    const check = validateBoqActual({ qty, rate, recordedOn, note }, today);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await recordBoqActualAction({
        lineId,
        qty,
        rate,
        recordedOn,
        sourcePoId: poId || null,
        note,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setQty("");
      setNote("");
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="card" style={{ padding: 16, marginBottom: 18 }}>
      <div className="text-[14px] font-medium mb-1">Record actual</div>
      <p className="text-[12px] text-ink-3 mb-3">
        What was actually delivered or installed on this line, at the price really paid.
      </p>
      <div className="field-row">
        <div className="field">
          <label className="field-label" htmlFor="boq-actual-qty">
            Qty ({unit})
          </label>
          <input
            id="boq-actual-qty"
            className="input mono"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
            required
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="boq-actual-rate">
            Rate per {unit}
          </label>
          <input
            id="boq-actual-rate"
            className="input mono"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="boq-actual-date">
            Date
          </label>
          <input
            id="boq-actual-date"
            className="input mono"
            type="date"
            max={today}
            value={recordedOn}
            onChange={(e) => setRecordedOn(e.target.value)}
          />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label className="field-label" htmlFor="boq-actual-po">
            Purchase order (optional)
          </label>
          <select
            id="boq-actual-po"
            className="input"
            value={poId}
            onChange={(e) => setPoId(e.target.value)}
          >
            <option value="">— None —</option>
            {purchaseOrders.map((po) => (
              <option key={po.id} value={po.id}>
                {po.poCode} · {po.status.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: 2 }}>
          <label className="field-label" htmlFor="boq-actual-note">
            Note (optional)
          </label>
          <input
            id="boq-actual-note"
            className="input"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. 2nd delivery, change order #4"
          />
        </div>
      </div>
      <div className="flex items-center gap-3 mt-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Record actual"}
        </Button>
        <span className="text-[12px] text-ink-3 mono">
          Line total {lineTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </span>
        {error ? (
          <span className="text-[12px]" style={{ color: "var(--danger, #A8341C)" }} role="alert">
            {error}
          </span>
        ) : null}
        {saved && !error ? <span className="text-[12px] text-ink-2">Saved.</span> : null}
      </div>
    </form>
  );
}

export function DeleteActualButton({ actualId }: { actualId: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  async function onClick() {
    if (!(await askConfirm("Delete this actual entry? This can't be undone.", "Delete", { danger: true }))) return;
    startTransition(async () => {
      const res = await deleteBoqActualAction({ actualId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        className="text-[12px] underline text-ink-3"
        onClick={onClick}
        disabled={pending}
        aria-label="Delete actual entry"
      >
        {pending ? "Deleting…" : "Delete"}
      </button>
      {error ? <span className="text-[11px] ml-2" role="alert">{error}</span> : null}
    </>
  );
}
