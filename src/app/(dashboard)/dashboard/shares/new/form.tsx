"use client";

import { useState } from "react";
import Link from "next/link";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { VillaPoolNote } from "@/components/villas/villa-pool-note";
import { monthName } from "@/features/finance/month-pure";
import type { VillaPool } from "@/features/villa-pools/pure";
import { createShareAction } from "@/features/shares/actions";
import { handoverMonths, ownersInWords, type OwnerChange, type VillaOwners } from "@/features/shares/pure";
import type { ActionResult } from "@/features/projects/actions";

export interface ShareVilla {
  id: string;
  label: string;
  pool?: VillaPool | null;
  held?: VillaOwners;
}

export function ShareForm({
  owners,
  villas,
  today,
  defaultVillaId,
  defaultOwnerId,
  onSuccess,
  onCancel,
}: {
  owners: { id: string; label: string }[];
  villas: ShareVilla[];
  today: string;
  defaultVillaId?: string;
  defaultOwnerId?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(createShareAction, { onSuccess });
  const errs = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const [villaId, setVillaId] = useState(defaultVillaId ?? "");
  const [several, setSeveral] = useState(false);
  const [change, setChange] = useState<OwnerChange | "">("");
  const [part, setPart] = useState("50");

  const villa = villas.find((v) => v.id === villaId);
  const now = villa?.held?.owners ?? [];
  const taken = now.length > 0;
  const heldPercent = now.reduce((sum, o) => sum + o.percent, 0);
  const names = taken ? ownersInWords(now) : "";
  const months = handoverMonths(today, now.map((o) => o.startsOn));
  const left = 100 - Number(part);
  const rest = now.length === 1 && heldPercent + Number(part) > 100 && left > 0 && left < 100 ? `${names} keeps ${Math.round(left * 100) / 100}%.` : `${names} ${now.length === 1 ? "has" : "have"} ${Math.round(heldPercent * 100) / 100}% now.`;

  const pickVilla = (id: string) => {
    const held = (villas.find((v) => v.id === id)?.held?.owners ?? []).reduce((sum, o) => sum + o.percent, 0);
    setVillaId(id);
    setSeveral(false);
    setChange(held > 0 && held < 100 ? "together" : "");
    setPart(String(held > 0 && held < 100 ? Math.round((100 - held) * 1e6) / 1e6 : 50));
  };

  const partField = (hint: string) => (
    <Field label="This owner's part, %" required hint={hint} error={errs.sharePercent?.[0]}>
      <input name="sharePercent" type="number" inputMode="decimal" required min={0.000001} max={100} step="0.000001" value={part} onChange={(e) => setPart(e.target.value)} className={inputCls} />
    </Field>
  );

  return (
    <form action={submitAction}>
      <FormShell
        footer={
          <>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                Cancel
              </Button>
            ) : (
              <Button asChild variant="ghost">
                <Link href="/dashboard/shares">Cancel</Link>
              </Button>
            )}
            <SubmitButton>Save</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">
            {state.error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Owner" required error={errs.ownerId?.[0]}>
            <select name="ownerId" required defaultValue={defaultOwnerId ?? ""} className={selectCls}>
              <option value="" disabled>
                Pick an owner
              </option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Villa" required error={errs.villaId?.[0]}>
            <select name="villaId" required value={villaId} onChange={(e) => pickVilla(e.target.value)} className={selectCls}>
              <option value="" disabled>
                Pick a villa
              </option>
              {villas.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {villa && !taken && (
          <>
            <label className="several">
              <input type="checkbox" checked={several} onChange={(e) => setSeveral(e.target.checked)} />
              The villa has several owners
            </label>
            {several && partField("Save, then add the other owners the same way. Together they make 100%.")}
          </>
        )}

        {taken && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Field label={`This villa already belongs to ${names}. What changed?`} required error={errs.change?.[0]}>
              <select name="change" required value={change} onChange={(e) => setChange(e.target.value as OwnerChange)} className={selectCls}>
                <option value="" disabled>
                  Pick one
                </option>
                <option value="together">They own it together</option>
                {months.length > 0 && <option value="sold">The villa has a new owner</option>}
                <option value="mistake">{names} was set by mistake</option>
              </select>
            </Field>
            {change === "together" && partField(rest)}
            {change === "sold" && (
              <Field label="First month of the new owner" required hint={`Statements for the months before stay with ${names}. For a later month, come back when it begins.`} error={errs.month?.[0]}>
                <select name="month" defaultValue={months[0]} className={selectCls}>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        )}

        {villa && (
          <VillaPoolNote pool={villa.pool}>{!taken && villa.held && `Income counts for the owner from ${monthName(villa.held.from)}. `}</VillaPoolNote>
        )}
      </FormShell>
    </form>
  );
}
