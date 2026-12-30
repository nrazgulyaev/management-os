"use client";

import {
  FormShell,
  Field,
  inputCls,
  selectCls,
} from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { FEE_FIELD, RatePlanFields } from "./rate-plan-fields";
import { updateRatePlanAction } from "@/features/pricing/actions";
import type { ActionResult } from "@/features/projects/actions";

export interface EditRatePlanDefaults {
  id: string;
  name: string;
  projectId: string | null;
  villaId: string | null;
  baseCurrency: string;
  baseNightlyRateMinor: number;
  managementFeePercent: string | null;
  status: string;
}

export function EditRatePlanForm({
  plan,
  villas,
  projects,
  onSuccess,
  onCancel,
}: {
  plan: EditRatePlanDefaults;
  villas: { id: string; label: string }[];
  projects: { id: string; label: string }[];
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(
    updateRatePlanAction,
    { onSuccess },
  );

  return (
    <form action={submitAction}>
      {/* Hidden id — scopes the org-checked UPDATE to this plan. */}
      <input type="hidden" name="id" value={plan.id} />
      <FormShell
        footer={
          <>
            {state && !state.ok && (
              <span className="text-xs text-danger mr-auto">{state.error}</span>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={onCancel}
              disabled={pending}
            >
              Cancel
            </Button>
            <SubmitButton>Save changes</SubmitButton>
          </>
        }
      >
        <RatePlanFields villas={villas} projects={projects} value={plan} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field {...FEE_FIELD}>
            <input
              type="number"
              name="managementFeePercent"
              min={0}
              max={100}
              step={0.5}
              defaultValue={plan.managementFeePercent ?? ""}
              className={inputCls}
            />
          </Field>
          <Field label="Is it used" hint="A plan put away no longer sets prices">
            <select
              name="status"
              className={selectCls}
              defaultValue={plan.status === "archived" ? "archived" : "active"}
            >
              <option value="active">Yes, sets prices</option>
              <option value="archived">No, put away</option>
            </select>
          </Field>
        </div>
      </FormShell>
    </form>
  );
}
