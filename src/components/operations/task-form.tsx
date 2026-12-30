"use client";

import Link from "next/link";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Field, FormShell, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { createOperationTaskAction } from "@/features/operations/actions";
import type { ActionResult } from "@/features/projects/actions";

const initial: ActionResult | null = null;

interface Option {
  id: string;
  label: string;
}

export function TaskForm({
  villas,
  projects,
  appUsers,
  templates,
  cancelHref,
  defaultCategory = "housekeeping",
  onSuccess,
  onCancel,
}: {
  villas: Option[];
  projects: Option[];
  appUsers: Option[];
  templates: Option[];
  cancelHref: string;
  defaultCategory?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const [state, dispatch] = useActionState(createOperationTaskAction, initial);
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const router = useRouter();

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
            <SubmitButton>Create task</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <p role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}

        <Field label="What to do" required error={errs.title?.[0]}>
          <input name="title" required className={inputCls} placeholder="Deep clean before the family arrives" />
        </Field>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Kind of work" required>
            <select name="category" defaultValue={defaultCategory} className={selectCls}>
              <option value="housekeeping">Housekeeping</option>
              <option value="maintenance">Maintenance</option>
              <option value="inspection">Villa check</option>
              <option value="guest_request">Guest request</option>
              <option value="procurement">Purchase</option>
              <option value="admin">Office</option>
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
          <Field label="Checklist">
            <select name="templateId" defaultValue="" className={selectCls}>
              <option value="">Not chosen</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Day">
            <input type="date" name="scheduledFor" className={inputCls} />
          </Field>
          <Field label="How long, minutes">
            <input
              type="number"
              name="estimatedMinutes"
              min={1}
              max={1440}
              className={inputCls}
            />
          </Field>
        </div>

        <Field label="Details for the worker">
          <textarea name="description" rows={3} className={textareaCls} />
        </Field>

        <Field label="Notes for the office">
          <textarea name="internalNotes" rows={2} className={textareaCls} />
        </Field>
      </FormShell>
    </form>
  );
}
