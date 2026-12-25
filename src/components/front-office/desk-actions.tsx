"use client";

/** In-place buttons of the manager's desk. Money and cancellations are never here. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Confirmed } from "@/app/(dashboard)/dashboard/channels/_send-controls";
import { setBookingStatusAction } from "@/features/bookings/actions";
import { assignOperationTaskAction, updateOperationTaskStatusAction } from "@/features/operations/actions";
import { assignTurnoverAction, updateTurnoverStatusAction } from "@/features/operations/turnover-actions";

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

export function StayButton({
  bookingId,
  to,
  who,
  warning,
}: {
  bookingId: string;
  to: "checked_in" | "checked_out";
  /** "Guest, villa" for the confirmation. */
  who: string;
  warning?: string;
}) {
  const label = to === "checked_in" ? "Check in" : "Check out";
  return (
    <Confirmed
      label={label}
      className="btn btn-primary btn-sm min-h-[44px]"
      title={`${label} ${who}?`}
      body={`${warning ? `${warning} ` : ""}This marks the stay here. Nothing is sent to the guest or to any booking platform.`}
      confirmLabel={label}
      run={async () => {
        const r = await setBookingStatusAction(null, form({ id: bookingId, status: to }));
        return r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error };
      }}
    />
  );
}

export function CleaningButtons({
  villa,
  taskId,
  turnoverId,
  status,
  assigneeId,
  assigneeName,
  staff,
  canAssign,
  canComplete,
}: {
  villa: string;
  taskId: string | null;
  turnoverId: string | null;
  status: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  staff: { id: string; name: string }[];
  canAssign: boolean;
  canComplete: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!taskId && !turnoverId) return null;

  const assign = (userId: string) =>
    start(async () => {
      const r = taskId
        ? await assignOperationTaskAction(null, form({ id: taskId, assignedTo: userId }))
        : await assignTurnoverAction({ id: turnoverId!, assigneeUserId: userId });
      setError(r.ok ? null : (r.error ?? "Could not assign."));
      router.refresh();
    });

  const done = async () => {
    let r: { ok: boolean; error?: string };
    if (taskId) {
      // A task has to be started before it can be completed.
      r = status === "open" || status === "scheduled" || status === "blocked"
        ? await updateOperationTaskStatusAction(null, form({ id: taskId, status: "in_progress" }))
        : { ok: true };
      if (r.ok) r = await updateOperationTaskStatusAction(null, form({ id: taskId, status: "completed" }));
    } else {
      r = await updateTurnoverStatusAction({ id: turnoverId!, status: "done" });
    }
    return r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error ?? "Could not save." };
  };

  return (
    <>
      {canAssign && staff.length > 0 && (
        <select
          value={assigneeId ?? ""}
          disabled={pending}
          onChange={(e) => e.target.value && assign(e.target.value)}
          aria-label={`Assign cleaning of ${villa}`}
          className="desk-pick"
          data-empty={assigneeId ? undefined : ""}
        >
          <option value="">Assign cleaner…</option>
          {assigneeId && !staff.some((s) => s.id === assigneeId) && (
            <option value={assigneeId}>{assigneeName ?? "Someone else"}</option>
          )}
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {canComplete && (
        <Confirmed
          label="Mark cleaned"
          className="btn btn-secondary btn-sm min-h-[44px]"
          title={`Mark ${villa} as cleaned?`}
          body="The cleaning is recorded as done and the villa counts as ready for the next guest."
          confirmLabel="Mark cleaned"
          run={done}
        />
      )}
      {error && (
        <span role="alert" className="text-[13px] text-danger">
          {error}
        </span>
      )}
    </>
  );
}
