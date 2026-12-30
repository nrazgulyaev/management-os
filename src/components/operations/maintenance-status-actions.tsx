"use client";

import { useTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import { updateMaintenanceTicketStatusAction } from "@/features/operations/actions";

const NEXT: Record<string, { to: string; label: string }[]> = {
  open: [
    { to: "in_progress", label: "Start work" },
    { to: "scheduled", label: "Plan for later" },
    { to: "triaged", label: "Mark as sorted" },
  ],
  triaged: [
    { to: "in_progress", label: "Start work" },
    { to: "scheduled", label: "Plan for later" },
    { to: "waiting_parts", label: "Wait for parts" },
  ],
  scheduled: [
    { to: "in_progress", label: "Start work" },
    { to: "waiting_parts", label: "Wait for parts" },
  ],
  waiting_parts: [{ to: "in_progress", label: "Continue work" }],
  in_progress: [{ to: "resolved", label: "It is fixed" }],
  resolved: [{ to: "closed", label: "Close" }],
  closed: [],
  cancelled: [],
};

export function MaintenanceStatusActions({
  id,
  status,
}: {
  id: string;
  status: string;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const transition = (to: string) => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("status", to);
      const res = await updateMaintenanceTicketStatusAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  const next = NEXT[status] ?? [];

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {next.map((n) => (
        <Button key={n.to} size="sm" disabled={pending} onClick={() => transition(n.to)}>
          {n.label}
        </Button>
      ))}
      {!["closed", "cancelled"].includes(status) && (
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => transition("cancelled")}
        >
          Cancel
        </Button>
      )}
      {error && <span className="text-xs text-danger ml-2">{error}</span>}
    </div>
  );
}
