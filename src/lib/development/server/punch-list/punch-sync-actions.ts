"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { runIdempotentOp, wrongUserFail, withConflictFlag, type OpResult } from "@/features/field-sync/receipts";
import {
  PUNCH_PRIORITIES, PUNCH_TRADES, PUNCH_STATUSES, canTransition, isRejection,
} from "@/lib/development/punch-list/punch-pure";
import { checkRefs, insertItem, resolveItemRef, type PunchCtx } from "./punch-service";
import { registerPunchPhoto, requestPunchPhotoUpload } from "./punch-sync-service";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Offline-queue entry points for the punch list (public RPCs). Org + actor from the
 * session; every client id re-checked; ops carry a client op id (receipt-deduped per
 * org) and the app-user id that queued them (refused for a different login).
 */
const uuid = z.string().uuid();
const optUuid = z.string().uuid().nullish().transform((v) => v ?? null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v ?? null);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

async function ctx(queuedBy: unknown): Promise<{ c: PunchCtx; mismatch: boolean }> {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  const userId = user.appUser?.id ?? null;
  return { c: { db, organizationId, userId }, mismatch: typeof queuedBy !== "string" || queuedBy !== userId };
}

const createSchema = z.object({
  clientOpId: uuid,
  queuedBy: z.string(),
  projectId: uuid,
  villaId: optUuid,
  trade: z.enum(PUNCH_TRADES).default("other"),
  priority: z.enum(PUNCH_PRIORITIES).default("medium"),
  vendorId: optUuid,
  assigneeUserId: optUuid,
  dueDate: optDate,
  location: optText(200),
  description: z.string().trim().min(1).max(2000),
});

export async function syncPunchCreateOpAction(input: z.input<typeof createSchema>): Promise<OpResult<{ id: string }>> {
  return userFacing(async () => {
  const { c, mismatch } = await ctx(input?.queuedBy);
  const p = createSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  if (mismatch) return wrongUserFail();
  const d = p.data;
  const out = await runIdempotentOp<{ id: string }>({
    organizationId: c.organizationId, actorUserId: c.userId, clientOpId: d.clientOpId, kind: "punch.create",
    run: async () => {
      // Belt and braces: the snag may exist from an attempt whose receipt was lost.
      const prior = await resolveItemRef(c, { clientId: d.clientOpId });
      if (prior) return { ok: true, id: prior.id };
      const bad = await checkRefs(c, d);
      if (bad) return { ok: false, error: bad };
      const id = await insertItem(c, { ...d, drawingId: null, sheetRef: null, clientOpId: d.clientOpId });
      await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action: "punch_item.create", entityType: "punch_item", entityId: id, metadata: { projectId: d.projectId, villaId: d.villaId, priority: d.priority, offline: true } });
      return { ok: true, id };
    },
  });
  if (out.ok && !out.replayed) revalidatePath("/development-os/punch-list");
  return out;
});
}

const transitionSchema = z.object({
  clientOpId: uuid,
  queuedBy: z.string(),
  itemId: uuid.nullish(),
  itemClientId: uuid.nullish(),
  to: z.enum(PUNCH_STATUSES),
  reason: z.string().trim().max(1000).nullish(),
});

export async function syncPunchTransitionOpAction(input: z.input<typeof transitionSchema>): Promise<OpResult> {
  return userFacing(async () => {
  const { c, mismatch } = await ctx(input?.queuedBy);
  const p = transitionSchema.safeParse(input);
  if (!p.success || (!p.data.itemId && !p.data.itemClientId)) return { ok: false, error: "Invalid snag." };
  if (mismatch) return wrongUserFail();
  const d = p.data;
  const out = await runIdempotentOp({
    organizationId: c.organizationId, actorUserId: c.userId, clientOpId: d.clientOpId, kind: "punch.transition",
    run: async (): Promise<OpResult> => {
      const item = await resolveItemRef(c, { id: d.itemId, clientId: d.itemClientId });
      if (!item) {
        return d.itemClientId && !d.itemId ? { ok: false, error: "Snag is not synced yet, retrying.", retry: true } : { ok: false, error: "Snag not found." };
      }
      // A replay of an already-applied target state is a no-op, not a conflict.
      if (item.status === d.to) return { ok: true };
      if (!canTransition(item.status, d.to)) return { ok: false, error: `Cannot move a ${item.status.replace(/_/g, " ")} snag to ${d.to.replace(/_/g, " ")}.`, conflict: true };
      const rejection = isRejection(item.status, d.to);
      const reason = d.reason?.trim() || null;
      if (rejection && !reason) return { ok: false, error: "Give a reason when sending a snag back." };
      const upd = rowsOf<{ id: string }>(
        await c.db.execute(sql`
          UPDATE punch_items SET status = ${d.to},
                 rejection_reason = ${rejection ? reason : d.to === "open" ? sql`rejection_reason` : null},
                 rejected_count = rejected_count + ${rejection ? 1 : 0},
                 closed_at = ${d.to === "closed" ? sql`now()` : null},
                 updated_at = now()
           WHERE id = ${item.id} AND organization_id = ${c.organizationId} AND status = ${item.status}
           RETURNING id`),
      );
      if (!upd[0]) return { ok: false, error: "Snag changed meanwhile. Reload and try again.", conflict: true };
      await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action: rejection ? "punch_item.reject" : "punch_item.status", entityType: "punch_item", entityId: item.id, metadata: { code: item.code, from: item.status, to: d.to, reason, offline: true } });
      return { ok: true };
    },
  });
  if (out.ok && !out.replayed) revalidatePath("/development-os/punch-list");
  return withConflictFlag(out);
});
}

const photoSchema = z.object({
  clientUploadId: uuid,
  queuedBy: z.string(),
  itemId: uuid.nullish(),
  itemClientId: uuid.nullish(),
  kind: z.enum(["before", "after"]),
  caption: z.string().trim().max(500).nullish(),
  fileName: z.string().min(1).max(256),
  mimeType: z.string().min(1).max(64),
  sizeBytes: z.number().int().min(1),
});

export async function requestPunchPhotoUploadAction(input: z.input<typeof photoSchema>) {
  return userFacing(async () => {
  const { c, mismatch } = await ctx(input?.queuedBy);
  const p = photoSchema.safeParse(input);
  if (!p.success || (!p.data.itemId && !p.data.itemClientId)) return { ok: false as const, error: "Invalid upload." };
  if (mismatch) return wrongUserFail();
  return requestPunchPhotoUpload(c, p.data);
});
}

export async function registerPunchPhotoUploadAction(input: z.input<typeof photoSchema> & { dryRun?: boolean }) {
  return userFacing(async () => {
  const { c, mismatch } = await ctx(input?.queuedBy);
  const p = photoSchema.safeParse(input);
  if (!p.success || (!p.data.itemId && !p.data.itemClientId)) return { ok: false as const, error: "Invalid upload." };
  if (mismatch) return wrongUserFail();
  const r = await registerPunchPhoto(c, { ...p.data, dryRun: input.dryRun === true });
  if (r.ok && !r.replayed) {
    await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action: "punch_item.photo_add", entityType: "punch_item", entityId: r.itemId, metadata: { kind: p.data.kind, offline: true } });
    revalidatePath("/development-os/punch-list");
  }
  return r;
});
}
