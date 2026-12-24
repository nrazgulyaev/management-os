"use client";

/**
 * W4 mgmt-04 — TurnoverBoardClient.
 *
 * Thin client wrapper that wires <TurnoverBoard>'s onMove drag event to
 * the updateTurnoverStatusAction server action. <TurnoverBoard> already
 * updates its own state optimistically; this persists the move and shows
 * a non-blocking error banner if the write is rejected.
 *
 * The page (a server component) stays free of client hooks by rendering
 * this wrapper and passing the real reads in.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  TurnoverBoard,
  type CleanerOption,
  type TurnoverCard,
  type TurnoverStatus,
} from "./turnover-board";
import {
  assignTurnoverAction,
  updateTurnoverStatusAction,
} from "@/features/operations/turnover-actions";

export interface TurnoverBoardClientProps {
  turnovers: TurnoverCard[];
  /** Cleaner roster (housekeepers) + today's load for the per-card picker. */
  cleaners?: CleanerOption[];
}

export function TurnoverBoardClient({ turnovers, cleaners }: TurnoverBoardClientProps) {
  const router = useRouter();
  const [, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  function onMove(id: string, status: TurnoverStatus) {
    setError(null);
    startTransition(async () => {
      const res = await updateTurnoverStatusAction({ id, status });
      if (!res.ok) {
        setError(res.error ?? "Could not save that move. Refresh and try again.");
      }
    });
  }

  function onAssign(id: string, assigneeUserId: string | null) {
    setError(null);
    startTransition(async () => {
      const res = await assignTurnoverAction({ id, assigneeUserId: assigneeUserId ?? "" });
      if (!res.ok) {
        setError(res.error ?? "Could not assign that cleaner. Refresh and try again.");
        return;
      }
      // Refresh so the picker reflects the persisted assignee + workload.
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger-weak px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}
      <TurnoverBoard
        turnovers={turnovers}
        onMove={onMove}
        cleaners={cleaners}
        onAssign={cleaners ? onAssign : undefined}
      />
    </div>
  );
}
