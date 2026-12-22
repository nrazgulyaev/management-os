"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { recordAuditEvent } from "@/features/audit/services";
import { runIdempotentOp, wrongUserFail, withConflictFlag, type OpResult } from "@/features/field-sync/receipts";
import * as svc from "./inspection-service";
import { requestInspectionPhotoUpload, registerInspectionPhoto } from "./inspection-photo-sync";

/**
 * Offline-queue entry points for inspections (public RPCs). Org from the session
 * only; every id re-checked in the service; each op carries a client op id
 * (receipt-deduped per org) and the app-user id that queued it, so a queue left
 * on a shared device is never executed under a different login.
 */
const uuid = z.string().uuid();

async function ctx(queuedBy: unknown) {
  await requirePermission("operations.write");
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const actor = me?.id ?? null;
  return { organizationId, actor, mismatch: typeof queuedBy !== "string" || queuedBy !== actor };
}

const itemSchema = z.object({
  clientOpId: uuid,
  queuedBy: z.string(),
  itemId: uuid,
  result: z.enum(["pass", "fail", "na"]),
  note: z.string().trim().max(1000).optional().nullable(),
});
export async function syncInspectionItemOpAction(input: z.input<typeof itemSchema>): Promise<OpResult> {
  const c = await ctx(input?.queuedBy);
  const p = itemSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid item." };
  if (c.mismatch) return wrongUserFail();
  return runIdempotentOp<object>({
    organizationId: c.organizationId, actorUserId: c.actor, clientOpId: p.data.clientOpId, kind: "inspection.item",
    run: async (): Promise<OpResult> => withConflictFlag(await svc.setItemResult(c.organizationId, p.data.itemId, p.data.result, p.data.note || null)) as OpResult,
  });
}

const completeSchema = z.object({
  clientOpId: uuid,
  queuedBy: z.string(),
  id: uuid,
  notes: z.string().trim().max(2000).optional().nullable(),
});
export async function syncInspectionCompleteOpAction(
  input: z.input<typeof completeSchema>,
): Promise<OpResult<{ result?: "passed" | "failed"; scorePct?: number | null }>> {
  const c = await ctx(input?.queuedBy);
  const p = completeSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid inspection." };
  if (c.mismatch) return wrongUserFail();
  const out = await runIdempotentOp<{ result?: "passed" | "failed"; scorePct?: number | null }>({
    organizationId: c.organizationId, actorUserId: c.actor, clientOpId: p.data.clientOpId, kind: "inspection.complete",
    run: async () => {
      const r = await svc.completeInspection(c.organizationId, c.actor, p.data.id, p.data.notes || null);
      if (!r.ok) return withConflictFlag(r);
      // Completed by someone else before our op: not our effect, say so.
      if (r.already) return { ok: false, error: "This inspection was already completed on the server; your queued changes were not applied.", conflict: true };
      await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.actor, action: "inspection.complete", entityType: "inspection", entityId: p.data.id, metadata: { result: r.result, scorePct: r.scorePct, failed: r.failed, turnoverStatus: r.turnoverStatus, offline: true } });
      return { ok: true, result: r.result, scorePct: r.scorePct };
    },
  });
  if (out.ok && !out.replayed) {
    revalidatePath("/dashboard/operations/inspections");
    revalidatePath(`/dashboard/operations/inspections/${p.data.id}`);
    revalidatePath("/dashboard/operations");
  }
  return out;
}

const photoSchema = z.object({
  clientUploadId: uuid,
  queuedBy: z.string(),
  itemId: uuid,
  mimeType: z.string().max(64),
  sizeBytes: z.number().int().min(1),
});
export async function requestInspectionPhotoUploadAction(input: z.input<typeof photoSchema>) {
  const c = await ctx(input?.queuedBy);
  const p = photoSchema.safeParse(input);
  if (!p.success) return { ok: false as const, error: "Invalid upload." };
  if (c.mismatch) return wrongUserFail();
  return requestInspectionPhotoUpload(c.organizationId, p.data);
}
export async function registerInspectionPhotoUploadAction(input: z.input<typeof photoSchema> & { dryRun?: boolean }) {
  const c = await ctx(input?.queuedBy);
  const p = photoSchema.safeParse(input);
  if (!p.success) return { ok: false as const, error: "Invalid upload." };
  if (c.mismatch) return wrongUserFail();
  return registerInspectionPhoto(c.organizationId, { ...p.data, dryRun: input.dryRun === true });
}
