"use client";

import { useActionState } from "react";
import { Field } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { createResponsibilityScopeAction } from "@/features/responsibility-scopes/actions";
import { SCOPE_WORDS, TASK_WORDS } from "@/features/responsibility-scopes/words";

type Option = { id: string; label: string };

/** Who answers for which kind of work, and where. */
export function ResponsibilityScopeForm({ users, projects, villas }: { users: Option[]; projects: Option[]; villas: Option[] }) {
  const [state, dispatch] = useActionState(createResponsibilityScopeAction, null);
  const options = (list: Option[]) =>
    list.map((o) => (
      <option key={o.id} value={o.id}>
        {o.label}
      </option>
    ));
  const words = (map: Record<string, string>) => options(Object.entries(map).map(([id, label]) => ({ id, label })));

  return (
    <form action={dispatch} className="sheet-form">
      <Field label="Person" required>
        <select name="userId" required defaultValue="">
          <option value="" disabled>
            Choose a person
          </option>
          {options(users)}
        </select>
      </Field>
      <Field label="Answers for" required>
        <select name="scopeType" required defaultValue="operations">
          {words(SCOPE_WORDS)}
        </select>
      </Field>
      <Field label="Which tasks">
        <select name="taskCategory" defaultValue="">
          <option value="">All of them</option>
          {words(TASK_WORDS)}
        </select>
      </Field>
      <Field label="Project">
        <select name="projectId" defaultValue="">
          <option value="">Every project</option>
          {options(projects)}
        </select>
      </Field>
      <Field label="Villa">
        <select name="villaId" defaultValue="">
          <option value="">Every villa</option>
          {options(villas)}
        </select>
      </Field>
      {state && (
        <p className={state.ok ? "sheet-note" : "sheet-problem"} role={state.ok ? "status" : "alert"}>
          {state.ok ? "Added to the list." : state.error}
        </p>
      )}
      <div className="sheet-foot">
        <SubmitButton>Add to the list</SubmitButton>
      </div>
    </form>
  );
}
