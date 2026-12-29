"use client";

import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import { monthName } from "@/features/finance/month-pure";
import { addTaxDueAction, payTaxAction, removeTaxDueAction, takeStatementTaxesAction, undoTaxPaymentAction } from "@/features/owner-taxes/actions";

type Option = { id: string; label: string };

export function PayTaxButton({ dueId, name, left, currency, today }: { dueId: string; name: string; left: string; currency: string; today: string }) {
  return (
    <FormButton
      label="Record payment"
      className="btn btn-secondary"
      title={name}
      description={`${currency} ${left} is left. Enter less if you paid a part.`}
      submit="Save payment"
      initial={{ amount: left, paidOn: today, reference: "" }}
      save={(v) => payTaxAction({ dueId, ...v })}
    >
      {(v, set) => (
        <>
          <Row label={`Paid, ${currency}`}>
            <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required />
          </Row>
          <Row label="Date of the payment">
            <input type="date" value={v.paidOn} max={today} onChange={(e) => set({ paidOn: e.target.value })} required />
          </Row>
          <Row label="Payment number" hint="NTPN or the bank's reference, to find the payment later." wide>
            <input value={v.reference} maxLength={80} onChange={(e) => set({ reference: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function AddTaxButton({ month, owners, villas }: { month: string; owners: Option[]; villas: Option[] }) {
  return (
    <FormButton
      label="Add tax to pay"
      title="Add tax to pay"
      submit="Add tax"
      initial={{ name: "", month, amount: "", currency: "IDR" as "IDR" | "USD", dueOn: "", ownerId: "", villaId: "", paidBy: "company" as "company" | "owner", note: "" }}
      save={addTaxDueAction}
    >
      {(v, set) => (
        <>
          <Row label="Tax" wide>
            <input value={v.name} maxLength={120} placeholder="PBJT, December" onChange={(e) => set({ name: e.target.value })} required />
          </Row>
          <Row label="For the month">
            <input type="month" value={v.month} onChange={(e) => set({ month: e.target.value })} required />
          </Row>
          <Row label="Pay by">
            <input type="date" value={v.dueOn} onChange={(e) => set({ dueOn: e.target.value })} />
          </Row>
          <Row label="Amount">
            <input inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} required />
          </Row>
          <Row label="Currency">
            <select value={v.currency} onChange={(e) => set({ currency: e.target.value as "IDR" | "USD" })}>
              <option>IDR</option>
              <option>USD</option>
            </select>
          </Row>
          <Row label="Owner">
            <select value={v.ownerId} onChange={(e) => set({ ownerId: e.target.value })} required={v.paidBy === "owner"}>
              <option value="">Not for one owner</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Villa">
            <select value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
              <option value="">Not for one villa</option>
              {villas.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>
          <Choice label="Who pays it" name="paidBy" value={v.paidBy} options={{ company: "We pay", owner: "The owner pays" }} onChange={(paidBy) => set({ paidBy })} />
          <Row label="Note" wide>
            <input value={v.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function TakeTaxesButton({ month }: { month: string }) {
  return <ActButton label={`Add taxes for ${monthName(month)}`} busyLabel="Adding…" className="btn btn-primary" act={() => takeStatementTaxesAction({ month })} />;
}

export const UndoPaymentButton = ({ id }: { id: string }) => (
  <ActButton label="Undo" busyLabel="Undoing…" className="fin-link" sure="Undo this payment? The amount will count as not paid again." act={() => undoTaxPaymentAction(id)} />
);
export const RemoveTaxButton = ({ id }: { id: string }) => <ActButton label="Remove" busyLabel="Removing…" className="fin-link" sure="Remove this tax from the list?" act={() => removeTaxDueAction(id)} />;
