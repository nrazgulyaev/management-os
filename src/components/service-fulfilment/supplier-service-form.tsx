"use client";

import * as React from "react";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { attachVendorToServiceAction } from "@/features/service-fulfilment/actions";

export interface ServiceChoice {
  id: string;
  label: string;
}

interface Props {
  vendorId: string;
  services: ServiceChoice[];
  currency: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

/** What a supplier does and what they take for it. The same service once more changes the price. */
function SupplierServiceForm({ vendorId, services, currency, onSuccess, onCancel }: Props) {
  const [state, dispatch, pending] = React.useActionState(attachVendorToServiceAction, null);
  React.useEffect(() => {
    if (state?.ok) onSuccess?.();
  }, [state, onSuccess]);
  return (
    <form action={dispatch}>
      <input type="hidden" name="vendorId" value={vendorId} />
      <input type="hidden" name="currency" value={currency} />
      <FormShell
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        {state && !state.ok && (
          <p role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}
        <Field label="Service" required>
          <select name="serviceId" required defaultValue="" className={selectCls}>
            <option value="" disabled>
              Choose
            </option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <MoneyInput label="What they take for it" name="baseCostMinor" currency={currency} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Tell them ahead, minutes">
            <input type="number" name="minNoticeMinutes" min={0} max={100000} className={inputCls} placeholder="120" />
          </Field>
          <Field label="They need, minutes">
            <input type="number" name="leadTimeMinutes" min={0} max={100000} className={inputCls} placeholder="60" />
          </Field>
        </div>
        <Field label="Note for the team">
          <input name="notes" maxLength={2000} className={inputCls} />
        </Field>
      </FormShell>
    </form>
  );
}

export function AttachVendorServiceButton(props: { vendorId: string; services: ServiceChoice[]; currency: string }) {
  return (
    <ModalFirstAddButton
      label="Add a service"
      modalTitle="What they do for us"
      formComponent={SupplierServiceForm}
      formProps={props}
      variant="secondary"
      testId="attach-vendor-service-trigger"
    />
  );
}
