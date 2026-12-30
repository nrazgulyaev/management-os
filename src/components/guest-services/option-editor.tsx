"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { EntityModal } from "@/components/forms/entity-modal";
import type { GuestServiceOption } from "@/lib/db/schema/guest-services";
import { upsertServiceOptionAction } from "@/features/guest-services/actions";
import { keyOf } from "@/features/guest-services/key-of";

/** Opens one choice of a service, or a new one. */
export function OptionButton({ serviceId, currency, option }: { serviceId: string; currency: string; option?: GuestServiceOption }) {
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className={`btn btn-secondary${option ? " btn-sm" : ""}`} onClick={() => setOpen(true)}>
        {option ? "Change" : "Add a choice"}
      </button>
      {open && <OptionWindow serviceId={serviceId} currency={currency} option={option} onClose={close} />}
    </>
  );
}

function OptionWindow({ serviceId, currency, option, onClose }: { serviceId: string; currency: string; option?: GuestServiceOption; onClose: () => void }) {
  const router = useRouter();
  const [state, dispatch, pending] = React.useActionState(upsertServiceOptionAction, null);
  const [label, setLabel] = React.useState(option?.label ?? "");
  React.useEffect(() => {
    if (!state?.ok) return;
    onClose();
    router.refresh();
  }, [state, onClose, router]);

  return (
    <EntityModal open onClose={onClose} title={option ? "Change the choice" : "New choice"} description="The guest picks one of the choices. Each can change the price." size="md">
      <form action={dispatch} className="pop-form">
        {option && <input type="hidden" name="id" value={option.id} />}
        <input type="hidden" name="serviceId" value={serviceId} />
        <input type="hidden" name="optionKey" value={option?.optionKey ?? keyOf(label)} />
        <Field label="Name" required>
          <input name="label" required maxLength={160} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} placeholder="90 minutes" />
        </Field>
        <Field label="A few words for the guest">
          <input name="description" maxLength={800} defaultValue={option?.description ?? ""} className={inputCls} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
          <MoneyInput label="Added to the price" name="priceDeltaMinor" currency={currency} defaultValue={option?.priceDeltaMinor} hint="With a minus it makes it cheaper" />
          <MoneyInput label="Added to our cost" name="internalCostDeltaMinor" currency={currency} defaultValue={option?.internalCostDeltaMinor} hint="Guests never see it" />
          <Field label="Place in the list" hint="1 comes first">
            <input name="sortOrder" type="number" min={0} max={9999} defaultValue={option?.sortOrder ?? 0} className={inputCls} />
          </Field>
          <Field label="Guests can pick it">
            <select name="status" defaultValue={option?.status ?? "active"} className={selectCls}>
              <option value="active">Yes</option>
              <option value="archived">No, removed</option>
            </select>
          </Field>
        </div>
        <label className="svc-tick">
          <input type="checkbox" name="isDefault" value="true" defaultChecked={option?.isDefault ?? false} />
          Picked from the start
        </label>
        {state && !state.ok && (
          <div className="pop-problem" role="alert">
            {state.error}
          </div>
        )}
        <div className="pop-foot">
          <button type="button" onClick={onClose} disabled={pending} className="btn btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={pending} className="btn btn-primary">
            {pending ? "Saving…" : "Save the choice"}
          </button>
        </div>
      </form>
    </EntityModal>
  );
}
