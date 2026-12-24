import "server-only";

import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { calendarChanges } from "@/lib/db/schema/live-calendar";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { blockRefusal, insertManualBlock } from "@/features/availability/blocks";
import { lockNights, withVillaLock, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, blockNights } from "@/features/availability/villa-availability";
import type { NightChange, NightsSelection, Outcome } from "./board-types";
import { EditRefused, lockPrices, planNights, readNights, same, writeNights, type NightItem } from "./nights";

/** Writes of the calendar. Each one leaves a record that can be undone. */

const UNDO_HOURS = 24;

export interface UndoOffer {
  id: string;
  summary: string;
}

interface Who {
  organizationId: string;
  userId: string | null;
}

async function remember(tx: DbExecutor, who: Who, row: Pick<typeof calendarChanges.$inferInsert, "kind" | "summary" | "items">): Promise<UndoOffer> {
  const [saved] = await tx
    .insert(calendarChanges)
    .values({ ...row, organizationId: who.organizationId, actorUserId: who.userId })
    .returning({ id: calendarChanges.id });
  await recordAuditEvent(
    {
      organizationId: who.organizationId,
      actorUserId: who.userId,
      action: `calendar.${row.kind}`,
      entityType: "calendar_change",
      entityId: saved!.id,
      after: { summary: row.summary },
    },
    { tx: tx as never },
  );
  return { id: saved!.id, summary: row.summary };
}

const byVilla = (items: NightItem[]) => [...new Set(items.map((i) => i.v))];
const datesOf = (items: NightItem[]) => {
  const d = items.map((i) => i.d).sort();
  return { from: d[0], to: addDaysIso(d[d.length - 1], 1) };
};

export async function applyNights(who: Who, sel: NightsSelection, change: NightChange, fingerprint: string): Promise<Outcome<{ undo: UndoOffer; changed: number }>> {
  const { items, summary, preview } = await planNights(who.organizationId, sel, change);
  const stale = { ok: false as const, error: "These nights changed a moment ago. Check the numbers again and save once more." };
  if (preview.fingerprint !== fingerprint) return stale;
  if (items.length === 0) return { ok: false, error: "Nothing changes: the nights are already like this." };
  return requireDb().transaction(async (tx) => {
    const ids = byVilla(items);
    await lockPrices(tx, ids);
    const { from, to } = datesOf(items);
    const now = await readNights(tx, ids, from, to);
    if (items.some((i) => !same(i.b, now.get(`${i.v}:${i.d}`) ?? null))) return stale;
    await writeNights(tx, who.organizationId, who.userId, items.map((i) => ({ v: i.v, d: i.d, to: i.a })));
    return { ok: true as const, undo: await remember(tx, who, { kind: "nights", summary, items }), changed: items.length };
  });
}

export async function createBlocks(
  who: Who,
  input: { villaIds: string[]; from: string; to: string; blockType: string; title: string },
): Promise<Outcome<{ undo: UndoOffer }>> {
  const db = requireDb();
  const own = await db
    .select({ id: villas.id, name: villas.name, code: villas.unitCode, projectId: villas.projectId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(inArray(villas.id, input.villaIds), eq(projects.organizationId, who.organizationId)));
  if (own.length !== new Set(input.villaIds).size) return { ok: false, error: "Villa not found." };
  try {
    return await withVillaLock(input.villaIds, async (tx) => {
      const ids: string[] = [];
      for (const v of own) {
        const refused = await blockRefusal(tx, who.organizationId, { villaId: v.id, from: input.from, to: input.to });
        // All or nothing: a half-placed block is worse than none.
        if (refused) throw new EditRefused(`${v.name ?? v.code}: ${refused}`);
        ids.push(
          await insertManualBlock(tx, {
            organizationId: who.organizationId,
            villaId: v.id,
            projectId: v.projectId,
            blockType: input.blockType,
            startsAt: new Date(`${input.from}T00:00:00Z`),
            endsAt: new Date(`${input.to}T00:00:00Z`),
            title: input.title,
            createdBy: who.userId,
          }),
        );
      }
      const summary = `Block "${input.title}": ${own.length === 1 ? (own[0].name ?? own[0].code) : `${own.length} villas`}`;
      return { ok: true as const, undo: await remember(tx, who, { kind: "block_create", summary, items: ids.map((id) => ({ id })) }) };
    });
  } catch (err) {
    if (err instanceof EditRefused) return { ok: false, error: err.message };
    throw err;
  }
}

export async function removeBlock(who: Who, blockId: string): Promise<Outcome<{ undo: UndoOffer }>> {
  return requireDb().transaction(async (tx) => {
    const [gone] = await tx
      .update(villaCalendarBlocks)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(villaCalendarBlocks.id, blockId),
          eq(villaCalendarBlocks.organizationId, who.organizationId),
          eq(villaCalendarBlocks.sourceType, "manual"),
          eq(villaCalendarBlocks.status, "active"),
        ),
      )
      .returning({ title: villaCalendarBlocks.title });
    if (!gone) return { ok: false as const, error: "This block is no longer there, or it was not made by hand." };
    return { ok: true as const, undo: await remember(tx, who, { kind: "block_cancel", summary: `Block "${gone.title}" removed`, items: [{ id: blockId }] }) };
  });
}

/** The newest change of this person that can still be undone. */
export async function lastChange(who: Who): Promise<UndoOffer | null> {
  if (!who.userId) return null;
  const [row] = await requireDb()
    .select({ id: calendarChanges.id, summary: calendarChanges.summary })
    .from(calendarChanges)
    .where(
      and(
        eq(calendarChanges.organizationId, who.organizationId),
        eq(calendarChanges.actorUserId, who.userId),
        isNull(calendarChanges.undoneAt),
        gt(calendarChanges.createdAt, new Date(Date.now() - UNDO_HOURS * 3_600_000)),
      ),
    )
    .orderBy(desc(calendarChanges.createdAt))
    .limit(1);
  return row ?? null;
}

/** Undo one's own latest change. All of it or nothing: later edits by others are never overwritten. */
export async function undoChange(who: Who, id: string, may: (kind: string) => boolean): Promise<Outcome<{ summary: string; next: UndoOffer | null }>> {
  const latest = await lastChange(who);
  if (!latest || latest.id !== id) return { ok: false, error: "This change can no longer be undone here." };
  try {
    await requireDb().transaction(async (tx) => {
      const [row] = await tx
        .update(calendarChanges)
        .set({ undoneAt: new Date(), undoneBy: who.userId })
        .where(and(eq(calendarChanges.id, id), eq(calendarChanges.organizationId, who.organizationId), isNull(calendarChanges.undoneAt)))
        .returning();
      if (!row) throw new EditRefused("Already undone.");
      if (!may(row.kind)) throw new EditRefused("You no longer have access to this.");
      if (row.kind === "nights") await undoNights(tx, who, row.items as NightItem[]);
      else await undoBlocks(tx, who, row.kind, (row.items as Array<{ id: string }>).map((i) => i.id));
      await recordAuditEvent(
        {
          organizationId: who.organizationId,
          actorUserId: who.userId,
          action: "calendar.undo",
          entityType: "calendar_change",
          entityId: id,
          after: { summary: row.summary },
        },
        { tx: tx as never },
      );
    });
  } catch (err) {
    if (err instanceof EditRefused) return { ok: false, error: err.message };
    throw err;
  }
  return { ok: true, summary: latest.summary, next: await lastChange(who) };
}

async function undoNights(tx: DbExecutor, who: Who, items: NightItem[]): Promise<void> {
  const ids = byVilla(items);
  const own = await tx
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(inArray(villas.id, ids), eq(projects.organizationId, who.organizationId)));
  if (own.length !== ids.length) throw new EditRefused("Some of these villas are no longer in your company.");
  await lockPrices(tx, ids);
  const { from, to } = datesOf(items);
  const now = await readNights(tx, ids, from, to);
  const touched = items.filter((i) => !same(i.a, now.get(`${i.v}:${i.d}`) ?? null)).length;
  if (touched > 0) throw new EditRefused(`${touched} of these nights were changed again later, so nothing was undone.`);
  await writeNights(tx, who.organizationId, who.userId, items.map((i) => ({ v: i.v, d: i.d, to: i.b })));
}

async function undoBlocks(tx: DbExecutor, who: Who, kind: string, ids: string[]): Promise<void> {
  const mine = and(inArray(villaCalendarBlocks.id, ids), eq(villaCalendarBlocks.organizationId, who.organizationId));
  if (kind === "block_create") {
    await tx.update(villaCalendarBlocks).set({ status: "cancelled", updatedAt: new Date() }).where(and(mine, eq(villaCalendarBlocks.status, "active")));
    return;
  }
  const rows = await tx.select().from(villaCalendarBlocks).where(mine);
  for (const b of rows) {
    // The same lock as `withVillaLock`, inside this transaction.
    await lockNights(tx, b.villaId);
    const [from, to] = blockNights(b.startsAt, b.endsAt);
    const refused = await blockRefusal(tx, who.organizationId, { villaId: b.villaId, from, to });
    if (refused) throw new EditRefused(`The block cannot come back. ${refused}`);
    await tx.update(villaCalendarBlocks).set({ status: "active", updatedAt: new Date() }).where(eq(villaCalendarBlocks.id, b.id));
  }
}
