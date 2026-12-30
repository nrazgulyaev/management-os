"use client";

import * as React from "react";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { FormButton, Row } from "@/components/finance/finance-form";
import type { PlaceOption } from "@/components/finance/ledger-form";
import { MoneyInput } from "@/components/finance/money-input";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { Sheet, type SheetProps } from "@/components/utilities/sheet";
import { createManagementFeeRuleAction, endManagementFeeRuleAction } from "@/features/finance/actions";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { FEE_MODELS } from "@/features/finance/ledger-words";

interface RuleFormData {
  /** This month, as "2026-12". */
  month: string;
  currency: string;
  villas: PlaceOption[];
  projects: PlaceOption[];
}

function FeeRuleForm({ month, currency, villas, projects, onSuccess, onCancel }: SheetProps & RuleFormData) {
  const [model, setModel] = React.useState<keyof typeof FEE_MODELS>("percent_of_gross");
  const [place, setPlace] = React.useState("");
  const [kind, id = ""] = place.split(":");
  return (
    <Sheet
      action={createManagementFeeRuleAction}
      values={{ feeModel: model, villaId: kind === "villa" ? id : "", projectId: kind === "project" ? id : "", currency, status: "active" }}
      save="Save"
      onCancel={onCancel}
      onDone={() => onSuccess?.()}
    >
      <fieldset className="fin-choice">
        <legend>How we count it</legend>
        <div>
          {(Object.keys(FEE_MODELS) as (keyof typeof FEE_MODELS)[]).map((k) => (
            <label key={k}>
              <input type="radio" name="model" checked={model === k} onChange={() => setModel(k)} />
              {FEE_MODELS[k]}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="For whom" required hint="A fee of one villa goes before the fee of its complex, and that one before the general fee">
        <select value={place} onChange={(e) => setPlace(e.target.value)} className={selectCls}>
          <option value="">Everyone</option>
          <optgroup label="Whole complex">
            {projects.map((p) => (
              <option key={p.id} value={`project:${p.id}`}>
                {p.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="One villa">
            {villas.map((v) => (
              <option key={v.id} value={`villa:${v.id}`}>
                {v.label}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {model === "fixed_monthly" ? (
          <MoneyInput label="Sum a month" name="fixedAmountMinor" required currency={currency} />
        ) : (
          <Field label="Percent" required>
            <input name="feePercent" type="number" inputMode="decimal" min={0} max={100} step="0.01" required className={inputCls} placeholder="20" />
          </Field>
        )}
        <Field label="From" required>
          <select name="startsOn" defaultValue={`${month}-01`} className={selectCls}>
            {Array.from({ length: 13 }, (_, i) => addMonths(month, 6 - i)).map((m) => (
              <option key={m} value={`${m}-01`}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Name" required hint="The owner sees it in the statement">
        <input name="ruleName" required minLength={2} maxLength={160} className={inputCls} placeholder="Management of the villa" />
      </Field>
    </Sheet>
  );
}

export function FeeRuleAddButton(props: RuleFormData) {
  return <ModalFirstAddButton label="New fee" modalTitle="New management fee" formComponent={FeeRuleForm} formProps={props} size="lg" testId="fee-rule-add-trigger" />;
}

export function EndFeeButton({ id, name, starts, month }: { id: string; name: string; starts: string; month: string }) {
  const from = starts.slice(0, 7) > addMonths(month, -3) ? starts.slice(0, 7) : addMonths(month, -3);
  const months = Array.from({ length: 10 }, (_, i) => addMonths(from, i));
  return (
    <FormButton
      label="End it"
      className="btn btn-ghost btn-sm"
      title={`End "${name}"`}
      description="Statements that are already made keep what they took."
      submit="End it"
      size="sm"
      initial={{ month: months.includes(month) ? month : months[0]! }}
      save={async (v) => {
        const form = new FormData();
        form.set("id", id);
        form.set("month", v.month);
        const res = await endManagementFeeRuleAction(null, form);
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? "That did not work. Try again." };
      }}
    >
      {(v, set) => (
        <Row label="Last month it counts" wide>
          <select value={v.month} onChange={(e) => set({ month: e.target.value })}>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </Row>
      )}
    </FormButton>
  );
}
