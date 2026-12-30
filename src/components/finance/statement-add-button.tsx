"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, selectCls } from "@/components/admin/form-shell";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { Sheet, type SheetProps } from "@/components/utilities/sheet";
import { generateOwnerStatementAction } from "@/features/finance/actions";
import type { StatementChoices } from "@/features/finance/statement-choices";

export function StatementForm({ owners, months, places, currency, onCancel }: SheetProps & StatementChoices) {
  const router = useRouter();
  const [place, setPlace] = React.useState("");
  const [kind, id] = place.split(":");
  return (
    <Sheet
      action={generateOwnerStatementAction}
      values={{ villaId: kind === "villa" ? id! : "", projectId: kind === "project" ? id! : "" }}
      save="Make the statement"
      onCancel={onCancel}
      onDone={(res) => router.push((res.ok && res.redirectTo) || "/dashboard/finance/statements")}
    >
      <Field label="Owner" required>
        <select name="ownerId" required defaultValue="" className={selectCls}>
          <option value="" disabled>
            Choose the owner
          </option>
          {owners.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Month" required hint={months.length === 0 ? "Add the month first, under Finance, Months" : undefined}>
        <select name="periodId" required defaultValue={months[0]?.id ?? ""} className={selectCls}>
          {months.length === 0 && <option value="">No open months</option>}
          {months.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="For which villa" hint="Only the villas this owner has a share in are counted">
        <select value={place} onChange={(e) => setPlace(e.target.value)} className={selectCls}>
          <option value="">All villas of the owner</option>
          {places.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.items.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {currency && (
        <Field label="Currency" hint="Only records in this currency are counted">
          <select name="currency" defaultValue={currency} className={selectCls}>
            {[...new Set([currency, "IDR", "USD", "EUR", "GBP"])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      )}
    </Sheet>
  );
}

export function StatementAddButton(props: StatementChoices) {
  return (
    <ModalFirstAddButton
      label="New statement"
      modalTitle="New owner statement"
      modalDescription="Income, fees, costs and taxes of the month, split by the owner's share. You check it before the owner sees it."
      formComponent={StatementForm}
      formProps={props}
      newRouteHref="/dashboard/finance/statements/new"
      size="md"
      testId="statement-add-trigger"
    />
  );
}
