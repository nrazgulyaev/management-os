"use client";

/**
 * Stage 7.F.A.2 — Maintenance ticket staff-assignment dropdown.
 *
 * Posts to `assignMaintenanceTicketAction` which bridges the assignment
 * via the ticket's linked operation_task (creating one if absent).
 */

import { humanize } from "@/lib/display";
import { useState, useTransition } from "react";
import { assignMaintenanceTicketAction } from "@/features/operations/actions";

export interface AssignableUser {
  id: string;
  fullName: string;
  email: string;
  roles: string[];
}

interface Props {
  ticketId: string;
  ticketStatus: string;
  currentAssigneeId: string | null;
  currentAssigneeName: string | null;
  users: AssignableUser[];
}

export function MaintenanceAssignDropdown({
  ticketId,
  ticketStatus,
  currentAssigneeId,
  currentAssigneeName,
  users,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (ticketStatus === "archived" || ticketStatus === "closed") {
    return (
      <div className="text-xs text-ink-tertiary">
        {currentAssigneeName ?? "—"}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <form
        action={(formData: FormData) => {
          formData.set("ticketId", ticketId);
          // assigneeId comes from select; scheduledFor optional
          startTransition(async () => {
            setError(null);
            setSuccess(null);
            const result = await assignMaintenanceTicketAction(null, formData);
            if (!result.ok) {
              setError(result.error ?? "Failed to assign");
            } else {
              setSuccess("Assigned");
            }
          });
        }}
        className="case-form"
      >
        <select
          name="assigneeId"
          defaultValue={currentAssigneeId ?? ""}
          required
          disabled={pending}
          aria-label="Who fixes it"
          className="select"
        >
          <option value="">Choose a person</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.fullName}
              {u.roles.length > 0 ? `, ${humanize(u.roles[0]).toLowerCase()}` : ""}
            </option>
          ))}
        </select>
        <input
          type="date"
          name="scheduledFor"
          disabled={pending}
          aria-label="Day of the visit, optional"
          className="input"
        />
        <button
          type="submit"
          disabled={pending}
          className="btn btn-accent"
        >
          {pending ? "..." : currentAssigneeId ? "Reassign" : "Assign"}
        </button>
      </form>
      {error && <div className="text-xs text-danger">{error}</div>}
      {success && <div className="text-xs text-success">{success}</div>}
      {currentAssigneeName && !success && (
        <div className="case-none">
          Now with {currentAssigneeName}
        </div>
      )}
    </div>
  );
}
