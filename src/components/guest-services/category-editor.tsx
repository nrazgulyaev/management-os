"use client";

import * as React from "react";
import { Field, FormShell, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import type { GuestServiceCategory } from "@/lib/db/schema/guest-services";
import { upsertCategoryAction } from "@/features/guest-services/actions";
import { keyOf } from "@/features/guest-services/key-of";

/** A group of the service menu. The code is made from the name and never shown. */
export function CategoryEditorForm({ category, onSuccess, onCancel }: { category?: GuestServiceCategory; onSuccess?: () => void; onCancel?: () => void }) {
  const [state, dispatch, pending] = React.useActionState(upsertCategoryAction, null);
  const [name, setName] = React.useState(category?.name ?? "");
  React.useEffect(() => {
    if (state?.ok) onSuccess?.();
  }, [state, onSuccess]);

  return (
    <form action={dispatch}>
      {category && <input type="hidden" name="id" value={category.id} />}
      <input type="hidden" name="key" value={category?.key ?? keyOf(name)} />
      <input type="hidden" name="icon" value={category?.icon ?? ""} />
      <FormShell
        footer={
          <>
            {state?.ok && !onSuccess && (
              <p className="said" role="status">
                Saved
              </p>
            )}
            {onCancel && (
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : "Save the group"}
            </button>
          </>
        }
      >
        {state && !state.ok && (
          <p role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}
        <Field label="Name" required>
          <input name="name" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="Wellness" />
        </Field>
        <Field label="What is in it">
          <textarea name="description" rows={2} defaultValue={category?.description ?? ""} className={textareaCls} />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Place in the menu" hint="1 comes first">
            <input name="sortOrder" type="number" min={0} max={9999} defaultValue={category?.sortOrder ?? 0} className={inputCls} />
          </Field>
          <Field label="Shown">
            <select name="status" defaultValue={category?.status ?? "active"} className={selectCls}>
              <option value="active">Yes</option>
              <option value="archived">No, removed</option>
            </select>
          </Field>
        </div>
      </FormShell>
    </form>
  );
}
