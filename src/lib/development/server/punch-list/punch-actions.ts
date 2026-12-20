"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  PUNCH_PRIORITIES,
  PUNCH_TRADES,
  PUNCH_STATUSES,
  canTransition,
  genPunchCode,
  isRejection,
  parseBulkLines,
} from "@/lib/development/punch-list/punch-pure";

/**
 * Punch-list writes. Org + actor come from the session. Every client-supplied
 * id (project, unit, vendor, assignee, drawing, item) is re-checked against the
 * caller's org (unit must belong to the project) before it is read or written.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const BASE = "/development-os/punch-list";
const uuid = z.string().uuid();
const optUuid = z.string().uuid().nullish().transform((v) => v ?? null);
const optDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullish()
  .transform((v) => v ?? null);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action,
    entityType: "punch_item",
    entityId,
    metadata,
  });
}

interface Refs {
  projectId: string;
  villaId?: string | null;
  vendorId?: string | null;
  assigneeUserId?: string | null;
  drawingId?: string | null;
}

/** Returns an error string when any reference is outside the org / project. */
async function checkRefs(c: Ctx, r: Refs): Promise<string | null> {
  const [p] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM projects WHERE id = ${r.projectId} AND organization_id = ${c.organizationId}`),
  );
  if (!p) return "Project not found.";
  if (r.villaId) {
    const [v] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM villas WHERE id = ${r.villaId} AND project_id = ${r.projectId}`),
    );
    if (!v) return "Unit not found in this project.";
  }
  if (r.vendorId) {
    const [v] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM vendors WHERE id = ${r.vendorId} AND organization_id = ${c.organizationId}`),
    );
    if (!v) return "Contractor not found.";
  }
  if (r.assigneeUserId) {
    const [u] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM app_users WHERE id = ${r.assigneeUserId} AND organization_id = ${c.organizationId}`),
    );
    if (!u) return "Assignee not found.";
  }
  if (r.drawingId) {
    const [d] = rowsOf<{ id: string }>(
      await c.db.execute(
        sql`SELECT id FROM drawings WHERE id = ${r.drawingId} AND organization_id = ${c.organizationId} AND project_id = ${r.projectId}`,
      ),
    );
    if (!d) return "Drawing not found in this project.";
  }
  return null;
}

async function ownItem(c: Ctx, id: string) {
  const [r] = rowsOf<{ id: string; project_id: string; status: string; code: string }>(
    await c.db.execute(
      sql`SELECT pi.id, pi.project_id, pi.status, pi.code FROM punch_items pi
            JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${c.organizationId}
           WHERE pi.id = ${id} AND pi.organization_id = ${c.organizationId}`,
    ),
  );
  return r ?? null;
}

const fields = {
  projectId: uuid,
  villaId: optUuid,
  trade: z.enum(PUNCH_TRADES).default("other"),
  priority: z.enum(PUNCH_PRIORITIES).default("medium"),
  vendorId: optUuid,
  assigneeUserId: optUuid,
  dueDate: optDate,
};

const createSchema = z.object({
  ...fields,
  location: optText(200),
  description: z.string().trim().min(1).max(2000),
  drawingId: optUuid,
  sheetRef: optText(100),
});

async function insertItem(
  c: Ctx,
  d: {
    projectId: string; villaId: string | null; location: string | null; trade: string; description: string; priority: string;
    vendorId: string | null; assigneeUserId: string | null; dueDate: string | null; drawingId: string | null; sheetRef: string | null;
  },
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = genPunchCode();
    const rows = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        INSERT INTO punch_items (organization_id, project_id, villa_id, code, location, trade, description, priority,
                                 vendor_id, assignee_user_id, due_date, drawing_id, sheet_ref, created_by)
        VALUES (${c.organizationId}, ${d.projectId}, ${d.villaId}, ${code}, ${d.location}, ${d.trade}, ${d.description}, ${d.priority},
                ${d.vendorId}, ${d.assigneeUserId}, ${d.dueDate}, ${d.drawingId}, ${d.sheetRef}, ${c.userId})
        ON CONFLICT (organization_id, code) DO NOTHING
        RETURNING id`),
    );
    if (rows[0]) return rows[0].id;
  }
  throw new Error("Could not allocate a snag code.");
}

export async function createPunchItemAction(input: z.input<typeof createSchema>): Promise<Result<{ id: string }>> {
  const c = await ctx();
  const p = createSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  const bad = await checkRefs(c, d);
  if (bad) return { ok: false, error: bad };
  const id = await insertItem(c, d);
  await audit(c, "punch_item.create", id, { projectId: d.projectId, villaId: d.villaId, priority: d.priority });
  revalidatePath(BASE);
  return { ok: true, id };
}

const bulkSchema = z.object({
  ...fields,
  text: z.string().min(1).max(40_000),
});

/** Walk-through quick-add: one snag per line (see parseBulkLines). Shared defaults apply to all. */
export async function bulkCreatePunchItemsAction(
  input: z.input<typeof bulkSchema>,
): Promise<Result<{ created: number; skipped: number }>> {
  const c = await ctx();
  const p = bulkSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  const bad = await checkRefs(c, d);
  if (bad) return { ok: false, error: bad };
  const { lines, skipped } = parseBulkLines(d.text);
  if (lines.length === 0) return { ok: false, error: "No snags found. Write one per line." };
  const ids: string[] = [];
  for (const l of lines) {
    ids.push(
      await insertItem(c, {
        projectId: d.projectId, villaId: d.villaId, location: l.location, trade: l.trade ?? d.trade,
        description: l.description, priority: d.priority, vendorId: d.vendorId, assigneeUserId: d.assigneeUserId,
        dueDate: d.dueDate, drawingId: null, sheetRef: null,
      }),
    );
  }
  await audit(c, "punch_item.bulk_create", ids[0], { projectId: d.projectId, villaId: d.villaId, count: ids.length, ids: ids.slice(0, 50) });
  revalidatePath(BASE);
  return { ok: true, created: ids.length, skipped };
}

const updateSchema = z.object({
  id: uuid,
  villaId: optUuid,
  location: optText(200),
  trade: z.enum(PUNCH_TRADES),
  description: z.string().trim().min(1).max(2000),
  priority: z.enum(PUNCH_PRIORITIES),
  vendorId: optUuid,
  assigneeUserId: optUuid,
  dueDate: optDate,
  drawingId: optUuid,
  sheetRef: optText(100),
});

export async function updatePunchItemAction(input: z.input<typeof updateSchema>): Promise<Result> {
  const c = await ctx();
  const p = updateSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  const item = await ownItem(c, d.id);
  if (!item) return { ok: false, error: "Snag not found." };
  const bad = await checkRefs(c, { ...d, projectId: item.project_id });
  if (bad) return { ok: false, error: bad };
  await c.db.execute(sql`
    UPDATE punch_items SET villa_id = ${d.villaId}, location = ${d.location}, trade = ${d.trade}, description = ${d.description},
           priority = ${d.priority}, vendor_id = ${d.vendorId}, assignee_user_id = ${d.assigneeUserId}, due_date = ${d.dueDate},
           drawing_id = ${d.drawingId}, sheet_ref = ${d.sheetRef}, updated_at = now()
     WHERE id = ${d.id} AND organization_id = ${c.organizationId}`);
  await audit(c, "punch_item.update", d.id, { code: item.code });
  revalidatePath(BASE);
  return { ok: true };
}

const transitionSchema = z.object({
  id: uuid,
  to: z.enum(PUNCH_STATUSES),
  reason: z.string().trim().max(1000).nullish(),
});

export async function transitionPunchItemAction(input: z.input<typeof transitionSchema>): Promise<Result> {
  const c = await ctx();
  const p = transitionSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const { id, to } = p.data;
  const item = await ownItem(c, id);
  if (!item) return { ok: false, error: "Snag not found." };
  if (!canTransition(item.status, to)) return { ok: false, error: `Cannot move a ${item.status.replace(/_/g, " ")} snag to ${to.replace(/_/g, " ")}.` };
  const rejection = isRejection(item.status, to);
  const reason = p.data.reason?.trim() || null;
  if (rejection && !reason) return { ok: false, error: "Give a reason when sending a snag back." };
  // Guarded by the observed status so two concurrent moves cannot both win.
  const upd = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      UPDATE punch_items SET status = ${to},
             rejection_reason = ${rejection ? reason : to === "open" ? sql`rejection_reason` : null},
             rejected_count = rejected_count + ${rejection ? 1 : 0},
             closed_at = ${to === "closed" ? sql`now()` : null},
             updated_at = now()
       WHERE id = ${id} AND organization_id = ${c.organizationId} AND status = ${item.status}
       RETURNING id`),
  );
  if (!upd[0]) return { ok: false, error: "Snag changed meanwhile. Reload and try again." };
  await audit(c, rejection ? "punch_item.reject" : "punch_item.status", id, { code: item.code, from: item.status, to, reason });
  revalidatePath(BASE);
  return { ok: true };
}

export async function deletePunchItemAction(id: string): Promise<Result> {
  const c = await ctx();
  if (!uuid.safeParse(id).success) return { ok: false, error: "Invalid snag." };
  const item = await ownItem(c, id);
  if (!item) return { ok: false, error: "Snag not found." };
  await c.db.execute(sql`DELETE FROM punch_items WHERE id = ${id} AND organization_id = ${c.organizationId}`);
  await audit(c, "punch_item.delete", id, { code: item.code });
  revalidatePath(BASE);
  return { ok: true };
}
