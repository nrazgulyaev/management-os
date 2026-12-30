"use client";

import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { Sheet, type SheetProps } from "@/components/utilities/sheet";
import { createPayoutBatchAction } from "@/features/finance/actions";
import { addMonths, monthEnd } from "@/features/finance/month-pure";

const HOME = "/dashboard/finance/payouts";

/** `month` is the current one; owners are usually paid for the month before. */
export function PayoutBatchForm({ month, onSuccess, onCancel }: SheetProps & { month: string }) {
  const router = useRouter();
  const last = addMonths(month, -1);
  return (
    <Sheet action={createPayoutBatchAction} save="Make the batch" onCancel={onCancel} onDone={() => (onSuccess ? onSuccess() : router.push(HOME))}>
      <Field label="Name" required hint="You will see it next to each payout">
        <input name="batchCode" required minLength={2} maxLength={40} defaultValue={`PAYOUT-${last}`} className={inputCls} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Pays for the time from" required>
          <input name="periodStart" type="date" required defaultValue={`${last}-01`} className={inputCls} />
        </Field>
        <Field label="Until" required>
          <input name="periodEnd" type="date" required defaultValue={monthEnd(last)} className={inputCls} />
        </Field>
      </div>
      <Field label="Currency" required hint="Every payout in a batch is in the same currency">
        <select name="currency" defaultValue="IDR" className={selectCls}>
          {["IDR", "USD", "EUR", "GBP"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
    </Sheet>
  );
}

export function PayoutBatchAddButton({ month }: { month: string }) {
  return (
    <ModalFirstAddButton
      label="New batch"
      modalTitle="New batch of payouts"
      modalDescription="Payouts to several owners that you approve and pay together."
      formComponent={PayoutBatchForm}
      formProps={{ month }}
      newRouteHref={`${HOME}/new`}
      size="md"
      testId="payout-batch-add-trigger"
    />
  );
}
