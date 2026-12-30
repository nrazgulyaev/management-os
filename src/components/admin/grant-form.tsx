"use client";

import { useActionState } from "react";
import { Field } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { createOwnerAccessGrantAction } from "@/features/access-grants/actions";

interface Option {
  id: string;
  label: string;
}

/** Opens an owner's cabinet for one login. One of the two sides is already known. */
export function GrantForm({ fixedOwnerId, fixedAppUserId, owners, appUsers }: { fixedOwnerId?: string; fixedAppUserId?: string; owners?: Option[]; appUsers?: Option[] }) {
  const [state, dispatch] = useActionState(createOwnerAccessGrantAction, null);
  const errs = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  const pick = (name: string, label: string, empty: string, list: Option[] = []) => (
    <Field label={label} required error={errs[name]?.[0]}>
      <select name={name} required defaultValue="">
        <option value="" disabled>
          {empty}
        </option>
        {list.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <form action={dispatch} className="sheet-form">
      {fixedAppUserId ? <input type="hidden" name="appUserId" value={fixedAppUserId} /> : pick("appUserId", "Login", "Choose a login", appUsers)}
      {fixedOwnerId ? <input type="hidden" name="ownerId" value={fixedOwnerId} /> : pick("ownerId", "Owner", "Choose an owner", owners)}
      <Field label="What they can do" required>
        <select name="grantType" defaultValue="owner_portal">
          <option value="owner_portal">Everything in the cabinet</option>
          <option value="investor_readonly">Look only, as an investor</option>
          <option value="finance_approver">Look and approve money</option>
        </select>
      </Field>
      <Field label="Note for your team" hint="For example: the owner's accountant.">
        <input type="text" name="notes" />
      </Field>
      {state && (
        <p className={state.ok ? "sheet-note" : "sheet-problem"} role={state.ok ? "status" : "alert"}>
          {state.ok ? "Access is open." : state.error}
        </p>
      )}
      <div className="sheet-foot">
        <SubmitButton pendingLabel="Opening…">Open access</SubmitButton>
      </div>
    </form>
  );
}
