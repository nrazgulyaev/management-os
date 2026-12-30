"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askConfirm } from "@/components/ui/ask";
import { deleteChecklistTemplateAction } from "@/features/operations/actions";
import { ChecklistWindow, type ChecklistTemplate } from "./checklist-window";

/** Change or delete one checklist. The server archives it instead when tasks already used it. */
export function ChecklistTemplateRowActions(template: ChecklistTemplate) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  async function remove() {
    if (!(await askConfirm(`Delete "${template.name}"? Tasks that already use it keep their steps.`, "Delete", { danger: true }))) return;
    start(async () => {
      const r = await deleteChecklistTemplateAction({ id: template.id });
      if (!r.ok) return setErr(r.error ?? "The checklist was not deleted.");
      router.refresh();
    });
  }

  return (
    <>
      <div className="quiet-acts">
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Change
        </button>
        <button type="button" className="btn" onClick={remove} disabled={pending}>
          Delete
        </button>
        {err && <em role="alert">{err}</em>}
      </div>
      {open && <ChecklistWindow template={template} onClose={() => setOpen(false)} />}
    </>
  );
}
