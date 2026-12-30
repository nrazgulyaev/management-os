"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { WorkCard } from "@/components/dashboard/work-page";
import { SubmitButton } from "@/components/admin/submit-button";
import { updateTurnoverPolicyAction } from "@/features/operations/turnover-policy-actions";
import type { TurnoverPolicy } from "@/features/operations/turnover-policy";

/**
 * Org-level turnover-times policy editor. Pre-filled with the current policy
 * (or the code defaults when the org has no row yet). Submits to
 * updateTurnoverPolicyAction (operations.write + org-scoped). Mirrors
 * OwnerStayPolicyForm's useActionState pattern.
 */
export function TurnoverPolicyForm({ policy }: { policy: TurnoverPolicy }) {
  const router = useRouter();
  const [state, dispatch] = useActionState(updateTurnoverPolicyAction, null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (state?.ok) {
      setSaved(true);
      router.refresh();
      const t = setTimeout(() => setSaved(false), 2500);
      return () => clearTimeout(t);
    }
  }, [state, router]);

  return (
    <form action={dispatch} className="sheet-form site-form">
      <WorkCard title="Usual hours">
        <div className="sheet-row">
          <label>
            <span className="text-label">Guests leave by</span>
            <input type="time" name="checkoutTime" required defaultValue={policy.checkoutTime} />
          </label>
          <label>
            <span className="text-label">Guests arrive from</span>
            <input type="time" name="checkinTime" required defaultValue={policy.checkinTime} />
          </label>
          <label>
            <span className="text-label">Time for cleaning, minutes</span>
            <input type="number" name="minTurnoverMinutes" min={0} max={1440} required defaultValue={policy.minTurnoverMinutes} />
            <small>If there is less time between two guests, the board warns you.</small>
          </label>
        </div>
        <div className="set-go">
          <SubmitButton>Save</SubmitButton>
          {state && !state.ok ? (
            <p className="said" role="alert" data-bad>
              {state.error}
            </p>
          ) : (
            saved && (
              <p className="said" role="status">
                Saved.
              </p>
            )
          )}
        </div>
      </WorkCard>
    </form>
  );
}
