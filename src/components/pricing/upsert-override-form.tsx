"use client";

import { FormShell, Field, inputCls, textareaCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { ModalFirstAddButton, type ModalFirstFormProps } from "@/components/ui/primitives/modal-first-add-button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { upsertRatePlanOverrideAction } from "@/features/pricing/actions";

type DateProps = { ratePlanId: string; currency: string };

function UpsertOverrideForm({ ratePlanId, currency, onSuccess, onCancel }: DateProps & ModalFirstFormProps) {
  const { state, submitAction, pending } = useModalOrRouteForm(upsertRatePlanOverrideAction, { onSuccess });
  return (
    <form action={submitAction}>
      <input type="hidden" name="ratePlanId" value={ratePlanId} />
      <FormShell
        footer={
          <>
            {state && !state.ok && <span className="text-xs text-danger mr-auto">{state.error}</span>}
            <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
            <SubmitButton>Save price</SubmitButton>
          </>
        }
      >
        <Field label="Night" required hint="If this date already has a price, the new one replaces it">
          <input type="date" name="stayDate" required className={inputCls} />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label={`Price, ${currency}`} hint="Leave empty for the usual price of the plan">
            <input type="number" name="nightlyRate" min={0} step="0.01" className={inputCls} />
          </Field>
          <Field label="Shortest stay, nights" hint="Leave empty for any length">
            <input type="number" name="minLos" min={1} max={365} className={inputCls} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="stopSell" />
          Closed for booking
        </label>
        <Field label="Note">
          <textarea name="notes" rows={2} maxLength={500} placeholder="Why this date is different" className={textareaCls} />
        </Field>
      </FormShell>
    </form>
  );
}

export function DatePriceButton(props: DateProps) {
  return <ModalFirstAddButton label="Set a date" modalTitle="Price for one night" modalDescription="It wins over the season and the usual price." formComponent={UpsertOverrideForm} formProps={props} variant="secondary" />;
}
