"use client";

import { useActionState } from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { SubmitButton } from "@/components/admin/submit-button";
import { saveIdentityRetentionAction } from "@/lib/identity-docs/staff-actions";
import type { RetentionPolicy } from "@/lib/identity-docs/rules";

/** Org retention windows for stored ID documents. */
export function IdentityRetentionForm({ policy }: { policy: RetentionPolicy }) {
  const [state, dispatch] = useActionState(saveIdentityRetentionAction, null);
  return (
    <form action={dispatch} className="sheet-form site-form">
      <WorkCard title="Days to keep">
        <div className="sheet-row">
          <label>
            <span className="text-label">Guests</span>
            <input type="number" name="guestDays" min={1} max={3650} required defaultValue={policy.guestDays} />
            <small>Counted from the check-out.</small>
          </label>
          <label>
            <span className="text-label">Buyers</span>
            <input type="number" name="buyerDays" min={1} max={3650} defaultValue={policy.buyerDays ?? ""} />
            <small>Counted from the last decision. Empty: until the account is closed.</small>
          </label>
          <label>
            <span className="text-label">Investors</span>
            <input type="number" name="investorDays" min={1} max={3650} defaultValue={policy.investorDays ?? ""} />
            <small>Counted from the last decision. Empty: until the account is closed.</small>
          </label>
        </div>
        <div className="set-go">
          <SubmitButton>Save</SubmitButton>
          {state && (
            <p className="said" role={state.ok ? "status" : "alert"} data-bad={state.ok ? undefined : true}>
              {state.ok ? "Saved." : state.error}
            </p>
          )}
        </div>
      </WorkCard>
    </form>
  );
}
