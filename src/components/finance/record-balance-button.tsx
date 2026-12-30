"use client";

import * as React from "react";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { MoneyInput } from "@/components/finance/money-input";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { recordBalanceEntryAction } from "@/features/owner-balance/actions";
import { RECORD_KINDS, type RecordKind } from "@/features/owner-balance/balance-pure";
import type { ActionResult } from "@/features/projects/actions";

interface FormProps {
  owners: { id: string; label: string }[];
  today: string;
  /** Preselected owner, on that owner's own page. */
  ownerId?: string;
  currency?: string;
}

function RecordForm({ owners, today, ownerId, currency: initial = "IDR", onSuccess, onCancel }: FormProps & { onSuccess: () => void; onCancel: () => void }) {
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(recordBalanceEntryAction, { onSuccess });
  const [currency, setCurrency] = React.useState(initial);
  const errs = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={submitAction}>
      <FormShell
        footer={
          <>
            <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>
            <SubmitButton>Record</SubmitButton>
          </>
        }
      >
        {state && !state.ok && state.error && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">{state.error}</div>
        )}
        <Field label="Owner" required error={errs.ownerId?.[0]}>
          <select name="ownerId" required defaultValue={ownerId ?? ""} className={selectCls}>
            <option value="" disabled>Pick an owner</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="What happened" required error={errs.what?.[0]}>
          <select name="what" defaultValue="top_up" className={selectCls}>
            {(Object.keys(RECORD_KINDS) as RecordKind[]).map((k) => <option key={k} value={k}>{RECORD_KINDS[k].label}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <MoneyInput label="Amount" name="amountMinor" required currency={currency} error={errs.amountMinor?.[0]} />
          <Field label="Currency" required error={errs.currency?.[0]}>
            <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
              {["IDR", "USD", "EUR", "GBP", "AUD", "SGD"].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Date" required error={errs.entryDate?.[0]}>
          <input type="date" name="entryDate" required defaultValue={today} className={inputCls} />
        </Field>
        <Field label="Note" error={errs.note?.[0]} hint="The owner sees it in the balance history.">
          <input name="note" maxLength={280} className={inputCls} />
        </Field>
      </FormShell>
    </form>
  );
}

export function RecordBalanceButton({ variant = "primary", ...props }: FormProps & { variant?: "primary" | "secondary" }) {
  return (
    <ModalFirstAddButton
      label="Record money"
      modalTitle="Record money"
      modalDescription="A top-up you received, money owed from before, or a correction. Statements and payouts are added by themselves."
      formComponent={RecordForm}
      formProps={props}
      variant={variant}
      testId="owner-balance-entry-add-trigger"
    />
  );
}
