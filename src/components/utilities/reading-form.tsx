"use client";

import { Field, inputCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { recordUtilityReadingAction } from "@/features/utilities/actions";
import { kindUnit } from "@/features/utilities/words";
import { Sheet, type SheetProps } from "./sheet";

interface Props {
  accountId: string;
  utilityType: string;
  prepaid: boolean;
  currency: string;
  /** Now in Bali, for the time field. */
  now: string;
}

function ReadingForm({ accountId, utilityType, prepaid, currency, now, onSuccess, onCancel }: Props & SheetProps) {
  return (
    <Sheet action={recordUtilityReadingAction} values={{ utilityAccountId: accountId, currency, readingType: prepaid ? "token_balance" : "meter" }} save="Save the reading" onCancel={onCancel} onDone={() => onSuccess?.()}>
      {prepaid ? (
        <MoneyInput label="Money left on the meter" name="balanceMinor" currency={currency} required />
      ) : (
        <Field label={`The meter shows, ${kindUnit(utilityType)}`} required>
          <input type="number" step="0.01" min={0} name="readingValue" required className={inputCls} />
        </Field>
      )}
      <Field label="When, Bali time" required>
        <input type="datetime-local" name="readingAt" required defaultValue={now} max={now} className={inputCls} />
      </Field>
      <Field label="Note">
        <input name="notes" maxLength={500} className={inputCls} />
      </Field>
    </Sheet>
  );
}

export function AddReadingButton(props: Props) {
  return <ModalFirstAddButton label="Add a reading" modalTitle={props.prepaid ? "What is left on the meter" : "What the meter shows"} formComponent={ReadingForm} formProps={props} hideIcon />;
}
