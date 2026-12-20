"use client";

import { useState, useTransition } from "react";
import { autoAssignTurnoversAction } from "@/features/operations/turnover-actions";

/** Manager-triggered least-loaded allocation of today's unassigned turnovers. */
export function AutoAssignTurnoversButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setMsg(null);
            try {
              const r = await autoAssignTurnoversAction();
              if (!r.ok) {
                setMsg(r.error ?? "Auto-assign failed.");
                return;
              }
              const n = r.assigned ?? 0;
              const left = r.unassignable ?? 0;
              setMsg(
                n === 0 && left === 0
                  ? "Nothing to assign."
                  : `Assigned ${n}${left > 0 ? ` · ${left} need a cleaner` : ""}`,
              );
            } catch {
              setMsg("Auto-assign failed.");
            }
          })
        }
      >
        {pending ? "Assigning…" : "Auto-assign cleaners"}
      </button>
      {msg && (
        <span className="text-[12px] text-ink-3" role="status">
          {msg}
        </span>
      )}
    </span>
  );
}
