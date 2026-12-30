"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  FormShell,
  Field,
  inputCls,
} from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { FEE_FIELD, RatePlanFields } from "./rate-plan-fields";
import { createRatePlanAction } from "@/features/pricing/actions";

export function CreateRatePlanForm({
  villas,
  projects,
  onSuccess,
  onCancel,
}: {
  villas: { id: string; label: string }[];
  projects: { id: string; label: string }[];
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [state, dispatch] = useActionState(createRatePlanAction, null);

  useEffect(() => {
    if (state?.ok && state.ratePlanId) {
      if (onSuccess) onSuccess();
      else router.push(`/dashboard/bookings/rates/${state.ratePlanId}`);
    }
  }, [state, router, onSuccess]);

  return (
    <form action={dispatch}>
      <FormShell
        footer={
          <>
            {state && !state.ok && (
              <span className="text-xs text-danger mr-auto">{state.error}</span>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => (onCancel ? onCancel() : router.back())}
            >
              Cancel
            </Button>
            <SubmitButton>Create plan</SubmitButton>
          </>
        }
      >
        <RatePlanFields villas={villas} projects={projects} />
        <Field {...FEE_FIELD}>
          <input type="number" name="managementFeePercent" min={0} max={100} step={0.5} className={inputCls} />
        </Field>
      </FormShell>
    </form>
  );
}
