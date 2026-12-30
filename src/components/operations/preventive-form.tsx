"use client";

import Link from "next/link";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { createPreventiveScheduleAction } from "@/features/operations/actions";
import type { ActionResult } from "@/features/projects/actions";

const initial: ActionResult | null = null;

interface Option {
  id: string;
  label: string;
}

export function PreventiveScheduleForm({
  villas,
  projects,
  templates,
  appUsers,
  cancelHref,
  onSuccess,
  onCancel,
}: {
  villas: Option[];
  projects: Option[];
  templates: Option[];
  appUsers: Option[];
  cancelHref: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const [state, dispatch] = useActionState(createPreventiveScheduleAction, initial);
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const router = useRouter();
  const [often, setOften] = useState("weekly");
  useEffect(() => {
    if (state?.ok) {
      if (onSuccess) onSuccess();
      else router.push("/dashboard/operations/preventive");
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
            <SubmitButton>Save the plan</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <p role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}

        <Field label="What repeats" required error={errs.name?.[0]}>
          <input name="name" required className={inputCls} placeholder="Pool cleaning" />
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Kind of work" required>
            <select name="category" defaultValue="maintenance" className={selectCls}>
              <option value="maintenance">Maintenance</option>
              <option value="housekeeping">Housekeeping</option>
              <option value="inspection">Villa check</option>
            </select>
          </Field>
          <Field label="How urgent">
            <select name="priority" defaultValue="normal" className={selectCls}>
              <option value="low">Can wait</option>
              <option value="normal">Normal</option>
              <option value="high">Important</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Villa" error={errs.villaId?.[0]}>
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

        <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
          <Field label="How often" required>
            <select name="frequency" value={often} onChange={(e) => setOften(e.target.value)} className={selectCls}>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="biweekly">Every two weeks</option>
              <option value="monthly">Every month</option>
              <option value="quarterly">Every three months</option>
              <option value="yearly">Every year</option>
              <option value="custom">Every so many days</option>
            </select>
          </Field>
          {often === "custom" && (
            <Field label="Days between" required error={errs.intervalDays?.[0]}>
              <input type="number" name="intervalDays" min={1} max={3650} required className={inputCls} />
            </Field>
          )}
          <Field label="First day" required>
            <input type="date" name="nextDueOn" required className={inputCls} />
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Checklist">
            <select name="checklistTemplateId" defaultValue="" className={selectCls}>
              <option value="">Not chosen</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Who does it">
            <select name="assignedTo" defaultValue="" className={selectCls}>
              <option value="">Nobody yet</option>
              {appUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </FormShell>
    </form>
  );
}
