"use client";

import { classifyOpError, type FieldOp, type OpOutcome } from "./field-op-pure";

/**
 * Maps a queued field op to its server action. Loaded lazily by the drain so
 * pages that never queued anything do not pull these actions in. Every action
 * takes the op id as the idempotency key and the owner as `queuedBy`.
 */
type ActionResult = { ok: boolean; error?: string; retry?: boolean; conflict?: boolean; wrongUser?: boolean };

function toOutcome(r: ActionResult): OpOutcome {
  if (r.ok) return { kind: "ok" };
  if (r.wrongUser) return { kind: "skip" };
  return classifyOpError(r.error ?? "Sync failed", { retry: r.retry, conflict: r.conflict });
}

export async function handleFieldOp(op: FieldOp): Promise<OpOutcome> {
  const p = op.payload as Record<string, unknown>;
  const base = { clientOpId: op.id, queuedBy: op.owner };
  switch (op.kind) {
    case "inspection.item": {
      const { syncInspectionItemOpAction } = await import("@/features/operations/inspection-sync-actions");
      return toOutcome(await syncInspectionItemOpAction({ ...base, itemId: p.itemId as string, result: p.result as "pass" | "fail" | "na", note: (p.note as string | null) ?? null }));
    }
    case "inspection.complete": {
      const { syncInspectionCompleteOpAction } = await import("@/features/operations/inspection-sync-actions");
      return toOutcome(await syncInspectionCompleteOpAction({ ...base, id: p.id as string, notes: (p.notes as string | null) ?? null }));
    }
    case "punch.create": {
      const { syncPunchCreateOpAction } = await import("@/lib/development/server/punch-list/punch-sync-actions");
      return toOutcome(await syncPunchCreateOpAction({ ...base, ...(p as Omit<Parameters<typeof syncPunchCreateOpAction>[0], "clientOpId" | "queuedBy">) }));
    }
    case "punch.transition": {
      const { syncPunchTransitionOpAction } = await import("@/lib/development/server/punch-list/punch-sync-actions");
      return toOutcome(await syncPunchTransitionOpAction({
        ...base,
        itemId: (p.itemId as string | null) ?? null,
        itemClientId: (p.itemClientId as string | null) ?? null,
        to: p.to as "open" | "in_progress" | "ready_for_review" | "closed",
        reason: (p.reason as string | null) ?? null,
      }));
    }
    default:
      return { kind: "permanent", reason: `Unknown queued action ${op.kind}` };
  }
}
