"use client";

import Link from "next/link";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, FormShell, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { createMaintenanceTicketAction } from "@/features/operations/actions";
import type { ActionResult } from "@/features/projects/actions";

const initial: ActionResult | null = null;

interface Option {
  id: string;
  label: string;
}

export function MaintenanceTicketForm({
  villas,
  projects,
  cancelHref,
  onSuccess,
  onCancel,
}: {
  villas: Option[];
  projects: Option[];
  cancelHref: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const [state, dispatch] = useActionState(createMaintenanceTicketAction, initial);
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const router = useRouter();
  const [currency, setCurrency] = useState("IDR");
  useEffect(() => {
    if (state?.ok) {
      if (onSuccess) onSuccess();
      else if (state.redirectTo) router.push(state.redirectTo);
    }
  }, [state, router, onSuccess]);

  return (
    <form action={dispatch}>
      <FormShell
        footer={
          <>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              <Button asChild variant="ghost">
                <Link href={cancelHref}>Cancel</Link>
              </Button>
            )}
            <SubmitButton>Add the repair</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <p role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}

        <Field label="What is broken" required error={errs.title?.[0]}>
          <input name="title" required className={inputCls} placeholder="AC does not cool in the second bedroom" />
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Kind of repair" required>
            <select name="issueCategory" defaultValue="ac" className={selectCls}>
              <option value="electrical">Electrical</option>
              <option value="plumbing">Plumbing</option>
              <option value="ac">Air conditioning</option>
              <option value="pool">Pool</option>
              <option value="internet">Internet</option>
              <option value="furniture">Furniture</option>
              <option value="appliance">Appliance</option>
              <option value="structural">Walls and roof</option>
              <option value="landscaping">Garden</option>
              <option value="pest">Pests</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="How serious">
            <select name="severity" defaultValue="p2" className={selectCls}>
              <option value="p0">Dangerous, now</option>
              <option value="p1">Serious</option>
              <option value="p2">Medium</option>
              <option value="p3">Small</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Villa">
            <select name="villaId" defaultValue="" className={selectCls}>
              <option value="">Not chosen</option>
              {villas.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Project">
            <select name="projectId" defaultValue="" className={selectCls}>
              <option value="">Not chosen</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <MoneyInput label="What it may cost" name="estimatedCostMinor" currency={currency} hint="Leave empty if you do not know yet" />
          <Field label="Currency">
            <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
              {["IDR", "USD", "EUR", "AUD"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Who pays">
            <select name="ownerChargeable" defaultValue="true" className={selectCls}>
              <option value="true">The owner</option>
              <option value="false">We do</option>
            </select>
          </Field>
        </div>

        <Field label="Details">
          <textarea name="description" rows={4} className={textareaCls} />
        </Field>
      </FormShell>
    </form>
  );
}
