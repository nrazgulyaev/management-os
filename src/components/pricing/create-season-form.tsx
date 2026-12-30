"use client";

import { FormShell, Field, inputCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { ModalFirstAddButton, type ModalFirstFormProps } from "@/components/ui/primitives/modal-first-add-button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { createRatePlanSeasonAction } from "@/features/pricing/actions";

type SeasonProps = { ratePlanId: string; currency: string };

function CreateSeasonForm({ ratePlanId, currency, onSuccess, onCancel }: SeasonProps & ModalFirstFormProps) {
  const { state, submitAction, pending } = useModalOrRouteForm(createRatePlanSeasonAction, { onSuccess });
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
            <SubmitButton>Add season</SubmitButton>
          </>
        }
      >
        <Field label="Name" required>
          <input type="text" name="name" required minLength={2} maxLength={160} placeholder="For example, High season" className={inputCls} />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="First night" required>
            <input type="date" name="startsOn" required className={inputCls} />
          </Field>
          <Field label="Last night" required>
            <input type="date" name="endsOn" required className={inputCls} />
          </Field>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label={`Price of a night, ${currency}`} hint="Leave empty to multiply the usual price">
            <input type="number" name="nightlyRate" min={0} step="0.01" className={inputCls} />
          </Field>
          <Field label="Or multiply the usual price by" hint="1.2 is 20% more, 0.9 is 10% less">
            <input type="number" step={0.05} min={0} max={10} name="multiplier" defaultValue={1} className={inputCls} />
          </Field>
          <Field label="Shortest stay, nights" hint="Leave empty for any length">
            <input type="number" name="minLos" min={1} max={365} className={inputCls} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="stopSell" />
          Closed for booking the whole season
        </label>
      </FormShell>
    </form>
  );
}

export function SeasonAddButton(props: SeasonProps) {
  return <ModalFirstAddButton label="Add season" modalTitle="New season" modalDescription="A price for a range of dates." formComponent={CreateSeasonForm} formProps={props} variant="secondary" />;
}
