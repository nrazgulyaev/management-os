"use client";

import { useState } from "react";
import Link from "next/link";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { VillaPoolNote } from "@/components/villas/villa-pool-note";
import type { VillaPool } from "@/features/villa-pools/pure";
import { createShareAction } from "@/features/shares/actions";
import type { ActionResult } from "@/features/projects/actions";

export function ShareForm({
  owners,
  villas,
  defaultVillaId,
  defaultOwnerId,
  onSuccess,
  onCancel,
}: {
  owners: { id: string; label: string }[];
  villas: { id: string; label: string; pool?: VillaPool | null }[];
  defaultVillaId?: string;
  defaultOwnerId?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(
    createShareAction,
    { onSuccess },
  );
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const [villaId, setVillaId] = useState(defaultVillaId ?? "");

  return (
    <form action={submitAction}>
      <FormShell
        title="Who owns the villa"
        description="All shares of one villa together make 100%. We warn when they do not."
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
            <SubmitButton>Save the share</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <div className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">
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
            <select name="villaId" required value={villaId} onChange={(e) => setVillaId(e.target.value)} className={selectCls}>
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

        <VillaPoolNote pool={villas.find((v) => v.id === villaId)?.pool} />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Field label="Part of the villa they own, %" required hint="100 when the villa has one owner. This is not our fee: that one is in the agreement." error={errs.sharePercent?.[0]}>
            <input
              name="sharePercent"
              type="number"
              required
              min={0.000001}
              max={100}
              step="0.000001"
              className={inputCls}
              defaultValue={100}
            />
          </Field>
          <Field label="Owner since" required hint="The day the villa became theirs, as in the purchase or lease contract." error={errs.startsOn?.[0]}>
            <input name="startsOn" type="date" required className={inputCls} />
          </Field>
          <Field label="Owner until" hint="Leave empty while they own it." error={errs.endsOn?.[0]}>
            <input name="endsOn" type="date" className={inputCls} />
          </Field>
        </div>

        <Field label="Does this share count now?" required hint="Statements and the owner's cabinet use only the shares that count now. A later owner is not switched on by itself: change this on the day.">
          <select name="status" defaultValue="active" className={selectCls}>
            <option value="active">Yes, they own it now</option>
            <option value="scheduled">Not yet, they will own it later</option>
            <option value="ended">No, they owned it before</option>
          </select>
        </Field>
      </FormShell>
    </form>
  );
}
