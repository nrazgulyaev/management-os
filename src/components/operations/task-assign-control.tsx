"use client";

/**
 * Wire-up sweep — operation task assignment.
 *
 * `assignOperationTaskAction` already existed (real DB write + audit) but
 * no UI reached it — the task detail showed the assignee read-only. This
 * renders an inline staff selector over the existing action.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { assignOperationTaskAction } from "@/features/operations/actions";

export function TaskAssignControl({
  taskId,
  currentAssignedTo,
  currentName,
  staff,
}: {
  taskId: string;
  currentAssignedTo: string | null;
  currentName: string | null;
  staff: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [err, setErr] = React.useState<string | null>(null);

  function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const assignedTo = e.target.value;
    if (!assignedTo || assignedTo === currentAssignedTo) return;
    setErr(null);
    const fd = new FormData();
    fd.set("id", taskId);
    fd.set("assignedTo", assignedTo);
    start(async () => {
      const r = await assignOperationTaskAction(null, fd);
      if (!r.ok) {
        setErr(r.error ?? "Assign failed.");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="assign">
      <b>{currentName ?? "Nobody yet"}</b>
      <select
        defaultValue={currentAssignedTo ?? ""}
        onChange={onChange}
        disabled={pending}
        className="select"
        aria-label="Assign task to"
      >
        <option value="">Choose a person</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {err && <em role="alert">{err}</em>}
    </div>
  );
}
