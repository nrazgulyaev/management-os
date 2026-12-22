"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  DEAL_STAGES,
  TEMPLATE_BY_KEY,
  isCustomKey,
} from "@/lib/development/sales/deal-room-pure";
import { getDealRoom } from "./deal-room";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Deal Room writes. Org + actor come from the session; the contract group id
 * is re-checked against the org on every call. Only hand-ticked / custom
 * items are written — auto items (reservation paid, parts signed,
 * instalments, AJB) come from their own flows and can't be ticked here.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const DEALS_PATH = "/development-os/sales/deals";
const itemKey = z.string().min(1).max(80).refine((k) => TEMPLATE_BY_KEY.has(k) || /^custom:[0-9a-f-]{36}$/.test(k), "Unknown item");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}

type Ctx = Awaited<ReturnType<typeof ctx>>;

/** Group must belong to the org and still be live (not cancelled). */
async function ownedLiveGroup(c: Ctx, groupId: string): Promise<string | null> {
  const [g] = rowsOf<{ status: string }>(
    await c.db.execute(sql`
      SELECT status FROM contract_groups WHERE id = ${groupId} AND organization_id = ${c.organizationId}`),
  );
  if (!g) return "Deal not found.";
  if (g.status === "cancelled") return "This deal is cancelled.";
  return null;
}

/** Stage of an existing custom item in this group, or null. */
async function customStage(c: Ctx, groupId: string, key: string): Promise<string | null> {
  const [r] = rowsOf<{ stage: string }>(
    await c.db.execute(sql`
      SELECT stage FROM deal_checklist_items
       WHERE contract_group_id = ${groupId} AND organization_id = ${c.organizationId} AND item_key = ${key}`),
  );
  return r?.stage ?? null;
}

async function stageFor(c: Ctx, groupId: string, key: string): Promise<string | null> {
  return TEMPLATE_BY_KEY.get(key)?.stage ?? (isCustomKey(key) ? customStage(c, groupId, key) : null);
}

function revalidate(groupId: string) {
  revalidatePath(DEALS_PATH);
  revalidatePath(`/development-os/contracts/${groupId}`);
}

export async function toggleDealItemAction(input: {
  contractGroupId: string;
  itemKey: string;
  done: boolean;
}): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ contractGroupId: z.string().uuid(), itemKey, done: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid item." };
  const c = await ctx();
  const { contractGroupId: gid, itemKey: key, done } = p.data;
  const bad = await ownedLiveGroup(c, gid);
  if (bad) return { ok: false, error: bad };
  const stage = await stageFor(c, gid, key);
  if (!stage) return { ok: false, error: "Unknown item." };

  if (done) {
    // Hard gates are evaluated on live facts, not on what the client shows.
    const data = await getDealRoom(c.organizationId, gid);
    const item = data?.room.stages.flatMap((s) => s.items).find((i) => i.key === key);
    if (item?.lockedReason) return { ok: false, error: item.lockedReason };
  }

  await c.db.execute(sql`
    INSERT INTO deal_checklist_items (organization_id, contract_group_id, item_key, stage, done_at, done_by, created_by)
    VALUES (${c.organizationId}, ${gid}, ${key}, ${stage}, ${done ? sql`now()` : sql`NULL`}, ${done ? c.userId : null}, ${c.userId})
    ON CONFLICT (contract_group_id, item_key) DO UPDATE
      SET done_at = ${done ? sql`now()` : sql`NULL`}, done_by = ${done ? c.userId : null}, updated_at = now()
    WHERE deal_checklist_items.organization_id = ${c.organizationId}`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: done ? "dev.deal_room.item_done" : "dev.deal_room.item_reopened",
    entityType: "contract_group",
    entityId: gid,
    metadata: { itemKey: key },
  });
  revalidate(gid);
  return { ok: true };
});
}

export async function setDealItemDetailsAction(input: {
  contractGroupId: string;
  itemKey: string;
  dueDate: string | null;
  note?: string | null;
}): Promise<Result> {
  return userFacing(async () => {
  const p = z
    .object({
      contractGroupId: z.string().uuid(),
      itemKey,
      dueDate: isoDate.nullable(),
      note: z.string().trim().max(1000).nullable().optional(),
    })
    .safeParse(input);
  if (!p.success) return { ok: false, error: "Check the date." };
  const c = await ctx();
  const { contractGroupId: gid, itemKey: key, dueDate } = p.data;
  const note = p.data.note === undefined ? undefined : p.data.note || null;
  const bad = await ownedLiveGroup(c, gid);
  if (bad) return { ok: false, error: bad };
  const stage = await stageFor(c, gid, key);
  if (!stage) return { ok: false, error: "Unknown item." };

  await c.db.execute(sql`
    INSERT INTO deal_checklist_items (organization_id, contract_group_id, item_key, stage, due_date, note, created_by)
    VALUES (${c.organizationId}, ${gid}, ${key}, ${stage}, ${dueDate}, ${note ?? null}, ${c.userId})
    ON CONFLICT (contract_group_id, item_key) DO UPDATE
      SET due_date = ${dueDate}${note === undefined ? sql`` : sql`, note = ${note}`}, updated_at = now()
    WHERE deal_checklist_items.organization_id = ${c.organizationId}`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: "dev.deal_room.item_updated",
    entityType: "contract_group",
    entityId: gid,
    metadata: { itemKey: key, dueDate },
  });
  revalidate(gid);
  return { ok: true };
});
}

export async function addDealCustomItemAction(input: {
  contractGroupId: string;
  stage: string;
  label: string;
  dueDate?: string | null;
}): Promise<Result<{ itemKey: string }>> {
  return userFacing(async () => {
  const p = z
    .object({
      contractGroupId: z.string().uuid(),
      stage: z.enum(DEAL_STAGES),
      label: z.string().trim().min(2).max(160),
      dueDate: isoDate.nullable().optional(),
    })
    .safeParse(input);
  if (!p.success) return { ok: false, error: "Give the item a short name." };
  const c = await ctx();
  const gid = p.data.contractGroupId;
  const bad = await ownedLiveGroup(c, gid);
  if (bad) return { ok: false, error: bad };
  const key = `custom:${randomUUID()}`;
  await c.db.execute(sql`
    INSERT INTO deal_checklist_items (organization_id, contract_group_id, item_key, stage, label, due_date, created_by)
    VALUES (${c.organizationId}, ${gid}, ${key}, ${p.data.stage}, ${p.data.label}, ${p.data.dueDate ?? null}, ${c.userId})`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: "dev.deal_room.item_added",
    entityType: "contract_group",
    entityId: gid,
    metadata: { itemKey: key, stage: p.data.stage, label: p.data.label },
  });
  revalidate(gid);
  return { ok: true, itemKey: key };
});
}

/** Hide an item that doesn't apply to this deal (or bring it back). */
export async function setDealItemHiddenAction(input: {
  contractGroupId: string;
  itemKey: string;
  hidden: boolean;
}): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ contractGroupId: z.string().uuid(), itemKey, hidden: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid item." };
  const c = await ctx();
  const { contractGroupId: gid, itemKey: key, hidden } = p.data;
  const bad = await ownedLiveGroup(c, gid);
  if (bad) return { ok: false, error: bad };
  const stage = await stageFor(c, gid, key);
  if (!stage) return { ok: false, error: "Unknown item." };
  await c.db.execute(sql`
    INSERT INTO deal_checklist_items (organization_id, contract_group_id, item_key, stage, removed_at, created_by)
    VALUES (${c.organizationId}, ${gid}, ${key}, ${stage}, ${hidden ? sql`now()` : sql`NULL`}, ${c.userId})
    ON CONFLICT (contract_group_id, item_key) DO UPDATE
      SET removed_at = ${hidden ? sql`now()` : sql`NULL`}, updated_at = now()
    WHERE deal_checklist_items.organization_id = ${c.organizationId}`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: hidden ? "dev.deal_room.item_hidden" : "dev.deal_room.item_restored",
    entityType: "contract_group",
    entityId: gid,
    metadata: { itemKey: key },
  });
  revalidate(gid);
  return { ok: true };
});
}

export async function addClosedDayAction(input: { date: string; name: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ date: isoDate, name: z.string().trim().min(2).max(80) }).safeParse(input);
  if (!p.success) return { ok: false, error: "Pick a date and give it a name." };
  const c = await ctx();
  await c.db.execute(sql`
    INSERT INTO org_closed_days (organization_id, closed_date, name, created_by)
    VALUES (${c.organizationId}, ${p.data.date}, ${p.data.name}, ${c.userId})
    ON CONFLICT (organization_id, closed_date) DO UPDATE SET name = EXCLUDED.name`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: "dev.deal_room.closed_day_added",
    entityType: "organization",
    entityId: c.organizationId,
    metadata: { date: p.data.date, name: p.data.name },
  });
  revalidatePath(DEALS_PATH);
  return { ok: true };
});
}

export async function removeClosedDayAction(input: { date: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ date: isoDate }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid date." };
  const c = await ctx();
  await c.db.execute(sql`
    DELETE FROM org_closed_days WHERE organization_id = ${c.organizationId} AND closed_date = ${p.data.date}`);
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action: "dev.deal_room.closed_day_removed",
    entityType: "organization",
    entityId: c.organizationId,
    metadata: { date: p.data.date },
  });
  revalidatePath(DEALS_PATH);
  return { ok: true };
});
}
