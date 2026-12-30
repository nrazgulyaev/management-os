"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { Sheet, type SheetProps } from "@/components/utilities/sheet";
import { createFeeLineAction, createReserveMovementAction, createRevenueLineAction, createTaxLineAction } from "@/features/finance/actions";
import { FEE_KINDS, INCOME_KINDS, RESERVE_KINDS, RESERVE_MOVES, TAX_KINDS } from "@/features/finance/ledger-words";

export interface PlaceOption {
  id: string;
  label: string;
}
export interface LedgerFormData {
  today: string;
  villas: PlaceOption[];
  projects: PlaceOption[];
  owners?: PlaceOption[];
}

const LEDGERS = {
  income: { title: "New income", action: createRevenueLineAction, kinds: INCOME_KINDS, kind: "revenueType", date: "serviceDate", page: "/dashboard/finance/revenue", example: "Late check-out, two hours", less: "Money given back to a guest: write it with a minus" },
  fee: { title: "New fee", action: createFeeLineAction, kinds: FEE_KINDS, kind: "feeType", date: "feeDate", page: "/dashboard/finance/fees", example: "Airbnb commission for December", less: undefined },
  tax: { title: "New tax", action: createTaxLineAction, kinds: TAX_KINDS, kind: "taxType", date: "taxDate", page: "/dashboard/finance/taxes", example: "Hotel tax for December", less: undefined },
  reserve: { title: "New reserve record", action: createReserveMovementAction, kinds: RESERVE_KINDS, kind: "reserveType", date: "movementDate", page: "/dashboard/finance/reserves", example: "New sofa for the living room", less: undefined },
} as const;
export type LedgerKind = keyof typeof LEDGERS;

/** One form for everything written into the accounts of a villa or a complex by hand. */
export function LedgerForm({ ledger, today, villas, projects, owners = [], onSuccess, onCancel }: SheetProps & LedgerFormData & { ledger: LedgerKind }) {
  const router = useRouter();
  const l = LEDGERS[ledger];
  const [place, setPlace] = React.useState("");
  const [currency, setCurrency] = React.useState("IDR");
  const [move, setMove] = React.useState<keyof typeof RESERVE_MOVES>("contribution");
  const [kind, id = ""] = place.split(":");
  return (
    <Sheet
      action={l.action}
      values={{ villaId: kind === "villa" ? id : "", projectId: kind === "project" ? id : "", ...(ledger === "reserve" ? { movementType: move } : {}) }}
      save="Save"
      onCancel={onCancel}
      onDone={() => (onSuccess ? onSuccess() : router.push(l.page))}
    >
      {ledger === "reserve" && (
        <fieldset className="fin-choice">
          <legend>What happened</legend>
          <div>
            {(Object.keys(RESERVE_MOVES) as (keyof typeof RESERVE_MOVES)[]).map((k) => (
              <label key={k}>
                <input type="radio" name="move" checked={move === k} onChange={() => setMove(k)} />
                {RESERVE_MOVES[k]}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Field label="Where" required>
        <select required value={place} onChange={(e) => setPlace(e.target.value)} className={selectCls}>
          <option value="" disabled>
            Choose
          </option>
          <optgroup label="One villa">
            {villas.map((v) => (
              <option key={v.id} value={`villa:${v.id}`}>
                {v.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Whole complex">
            {projects.map((p) => (
              <option key={p.id} value={`project:${p.id}`}>
                {p.label}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
      <Field label="What it is" required>
        <input name="description" required maxLength={280} className={inputCls} placeholder={l.example} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={ledger === "reserve" ? "Set aside for" : "Kind"} required>
          <select name={l.kind} required className={selectCls}>
            {Object.entries(l.kinds).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Day" required>
          <input type="date" name={l.date} required defaultValue={today} className={inputCls} />
        </Field>
        <MoneyInput label="Sum" name="amountMinor" required currency={currency} hint={ledger === "reserve" && move === "adjustment" ? "With a minus when less is left" : l.less} />
        <Field label="Currency">
          <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
            {["IDR", "USD", "EUR", "GBP", "AUD", "SGD"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      {ledger === "reserve" && owners.length > 0 && (
        <Field label="Whose money" hint="Only when it belongs to one owner">
          <select name="ownerId" defaultValue="" className={selectCls}>
            <option value="">All owners of the place</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      )}
    </Sheet>
  );
}

export function LedgerAddButton(props: LedgerFormData & { ledger: LedgerKind }) {
  const l = LEDGERS[props.ledger];
  return <ModalFirstAddButton label={l.title} modalTitle={l.title} formComponent={LedgerForm} formProps={props} newRouteHref={`${l.page}/new`} size="lg" testId={`${props.ledger === "income" ? "revenue" : props.ledger}-add-trigger`} />;
}
