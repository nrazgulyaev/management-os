"use client";

import { Field, inputCls } from "@/components/admin/form-shell";
import { ActButton } from "@/components/direct-booking/act-button";
import { MoneyInput } from "@/components/finance/money-input";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { cancelUtilityBillAction, createUtilityPaymentReminderAction, markUtilityPaymentPaidAction } from "@/features/utilities/actions";
import { Sheet, type SheetProps } from "./sheet";

function BillForm({ accountId, currency, usualMinor, dueDate, onSuccess, onCancel }: { accountId: string; currency: string; usualMinor: number | null; dueDate: string } & SheetProps) {
  return (
    <Sheet action={createUtilityPaymentReminderAction} values={{ utilityAccountId: accountId, currency }} save="Add the bill" onCancel={onCancel} onDone={() => onSuccess?.()}>
      <MoneyInput label="Sum" name="amountMinor" currency={currency} hint={usualMinor === null ? "Leave empty if you do not know it yet" : `Usually ${currency} ${Math.round(usualMinor / 100).toLocaleString("en-US")}`} />
      <Field label="Pay by" required>
        <input type="date" name="dueDate" required defaultValue={dueDate} className={inputCls} />
      </Field>
      <Field label="Note">
        <input name="notes" maxLength={500} className={inputCls} />
      </Field>
    </Sheet>
  );
}

export function AddBillButton(props: { accountId: string; currency: string; usualMinor: number | null; dueDate: string }) {
  return <ModalFirstAddButton label="Add a bill" modalTitle="New bill" formComponent={BillForm} formProps={props} variant="secondary" hideIcon />;
}

function PayForm({ id, amountMinor, currency, today, onSuccess, onCancel }: { id: string; amountMinor: number | null; currency: string; today: string } & SheetProps) {
  return (
    <Sheet action={markUtilityPaymentPaidAction} values={{ id }} save="Mark as paid" onCancel={onCancel} onDone={() => onSuccess?.()}>
      <MoneyInput label="Paid" name="amountMinor" currency={currency} defaultValue={amountMinor} required />
      <Field label="Day of payment" required>
        <input type="date" name="paymentDate" required defaultValue={today} max={today} className={inputCls} />
      </Field>
    </Sheet>
  );
}

export function PayBillButton(props: { id: string; amountMinor: number | null; currency: string; today: string; shared: boolean }) {
  const { shared, ...form } = props;
  return (
    <ModalFirstAddButton
      label="It is paid"
      modalTitle="The bill is paid"
      modalDescription={shared ? "It goes into the expenses of the company. No money is sent from here." : "It goes into the expenses of the villa. No money is sent from here."}
      formComponent={PayForm}
      formProps={form}
      variant="secondary"
      hideIcon
    />
  );
}

export function CancelBillButton({ id }: { id: string }) {
  return <ActButton action={cancelUtilityBillAction} values={{ id }} label="Not needed" look="btn-ghost" confirm={{ text: "Take this bill off the list? It will not be paid from here.", danger: true }} />;
}
