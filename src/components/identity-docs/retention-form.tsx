"use client";

import { useActionState } from "react";
import { FormShell, Field, inputCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { saveIdentityRetentionAction } from "@/lib/identity-docs/staff-actions";
import type { RetentionPolicy } from "@/lib/identity-docs/rules";

/** Org retention windows for stored ID documents. */
export function IdentityRetentionForm({ policy }: { policy: RetentionPolicy }) {
  const [state, dispatch] = useActionState(saveIdentityRetentionAction, null);
  return (
    <form action={dispatch}>
      <FormShell
        footer={
          <>
            {state && !state.ok && <span className="text-xs text-danger mr-auto">{state.error}</span>}
            {state?.ok && <span className="text-xs text-success mr-auto">Saved.</span>}
            <SubmitButton>Save retention</SubmitButton>
          </>
        }
      >
        <Field label="Guest IDs: delete N days after checkout" required>
          <input
            type="number"
            name="guestDays"
            min={1}
            max={3650}
            required
            defaultValue={policy.guestDays}
            className={inputCls}
          />
        </Field>
        <Field label="Buyer IDs: delete N days after the last decision (empty = keep until account closure)">
          <input
            type="number"
            name="buyerDays"
            min={1}
            max={3650}
            defaultValue={policy.buyerDays ?? ""}
            className={inputCls}
          />
        </Field>
        <Field label="Investor IDs: delete N days after the last decision (empty = keep until account closure)">
          <input
            type="number"
            name="investorDays"
            min={1}
            max={3650}
            defaultValue={policy.investorDays ?? ""}
            className={inputCls}
          />
        </Field>
      </FormShell>
    </form>
  );
}
