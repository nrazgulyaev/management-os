"use client";

/**
 * PROD-8 — "Recompute critical path" for one project. The schedule page
 * promised a manual recompute that did not exist, so the critical path was
 * never computed in production.
 */

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recomputeProjectCriticalPathAction } from "@/lib/development/server/schedule/schedule-actions";

export function RecomputeCriticalPathButton({ projectId }: { projectId: string }) {
  const [state, formAction, pending] = React.useActionState(
    recomputeProjectCriticalPathAction,
    null,
  );
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="projectId" value={projectId} />
      <Button type="submit" variant="secondary" disabled={pending}>
        <RefreshCw className={`w-4 h-4${pending ? " animate-spin" : ""}`} strokeWidth={1.75} />
        {pending ? "Recomputing…" : "Recompute critical path"}
      </Button>
      {state && (
        <span
          role="status"
          className={`text-xs ${state.ok ? "text-ink-3" : "text-[color:var(--danger,#b42318)]"}`}
        >
          {state.ok ? state.message : state.error}
        </span>
      )}
    </form>
  );
}
