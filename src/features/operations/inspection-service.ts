import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  DEFAULT_VILLA_TEMPLATE,
  completionBlockers,
  scoreInspection,
  turnoverStatusAfterInspection,
  type ItemResult,
  type ItemSeverity,
  type TemplateItemInput,
} from "./inspection-pure";

/**
 * Inspections — org-scoped mutation core (no auth here: callers in
 * inspection-actions.ts authenticate and pass the session org + actor).
 * EVERY statement filters by organization_id; client-supplied ids are
 * re-verified against it (villas/turnovers have no org column -> via projects).
 */

type Db = NonNullable<ReturnType<typeof getDb>>;
export type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SEVERITY_TO_PRIORITY: Record<ItemSeverity, "p1" | "p2" | "p3"> = { critical: "p1", major: "p2", minor: "p3" };

function mustDb(): Db {
  const db = getDb();
  if (!db) throw new Error("Database is not configured.");
  return db;
}

export async function villaInOrg(db: Db, villaId: string, org: string) {
  const r = rowsOf<{ id: string; project_id: string; unit_code: string }>(
    await db.execute(sql`
      SELECT v.id::text, v.project_id::text, v.unit_code FROM villas v
        JOIN projects p ON p.id = v.project_id
       WHERE v.id = ${villaId}::uuid AND p.organization_id = ${org}::uuid LIMIT 1`),
  );
  return r[0] ?? null;
}

async function turnoverInOrg(db: Db, turnoverId: string, org: string) {
  const r = rowsOf<{
    id: string; villa_id: string; status: string; source_booking_id: string | null;
  }>(
    await db.execute(sql`
      SELECT t.id::text, t.villa_id::text, t.status, t.source_booking_id::text
        FROM turnovers t JOIN villas v ON v.id = t.villa_id
        JOIN projects p ON p.id = v.project_id
       WHERE t.id = ${turnoverId}::uuid AND p.organization_id = ${org}::uuid LIMIT 1`),
  );
  return r[0] ?? null;
}

export async function ensureDefaultTemplate(db: Db, org: string, actor: string | null): Promise<string> {
  const ex = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT id::text FROM inspection_templates
       WHERE organization_id = ${org}::uuid AND archived_at IS NULL
       ORDER BY is_default DESC, created_at ASC LIMIT 1`),
  );
  if (ex[0]) return ex[0].id;
  return createTemplate(db, org, actor, {
    name: DEFAULT_VILLA_TEMPLATE.name,
    description: DEFAULT_VILLA_TEMPLATE.description,
    items: DEFAULT_VILLA_TEMPLATE.items,
    isDefault: true,
  });
}

export async function createTemplate(
  db: Db,
  org: string,
  actor: string | null,
  t: { name: string; description: string | null; items: TemplateItemInput[]; isDefault: boolean },
): Promise<string> {
  return db.transaction(async (tx) => {
    if (t.isDefault) {
      await tx.execute(sql`UPDATE inspection_templates SET is_default = false WHERE organization_id = ${org}::uuid`);
    }
    const [row] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO inspection_templates (organization_id, name, description, is_default, created_by)
        VALUES (${org}::uuid, ${t.name}, ${t.description}, ${t.isDefault}, ${actor}::uuid) RETURNING id::text`),
    );
    await insertTemplateItems(tx, org, row.id, t.items);
    return row.id;
  });
}

async function insertTemplateItems(
  tx: Pick<Db, "execute">,
  org: string,
  templateId: string,
  items: TemplateItemInput[],
) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    await tx.execute(sql`
      INSERT INTO inspection_template_items (organization_id, template_id, area, label, severity, photo_required, sort_order)
      VALUES (${org}::uuid, ${templateId}::uuid, ${it.area}, ${it.label}, ${it.severity}, ${it.photoRequired}, ${i})`);
  }
}

export async function updateTemplate(
  db: Db,
  org: string,
  id: string,
  t: { name: string; description: string | null; items: TemplateItemInput[]; isDefault: boolean },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (t.isDefault) {
      await tx.execute(sql`UPDATE inspection_templates SET is_default = false WHERE organization_id = ${org}::uuid`);
    }
    const upd = rowsOf<{ id: string }>(
      await tx.execute(sql`
        UPDATE inspection_templates SET name = ${t.name}, description = ${t.description},
               is_default = ${t.isDefault}, updated_at = now()
         WHERE id = ${id}::uuid AND organization_id = ${org}::uuid AND archived_at IS NULL RETURNING id::text`),
    );
    if (!upd[0]) return false;
    // Running inspections hold their own snapshot, so replacing items is safe.
    await tx.execute(sql`DELETE FROM inspection_template_items WHERE template_id = ${id}::uuid AND organization_id = ${org}::uuid`);
    await insertTemplateItems(tx, org, id, t.items);
    return true;
  });
}

export async function archiveTemplate(db: Db, org: string, id: string): Promise<boolean> {
  const r = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE inspection_templates SET archived_at = now(), is_default = false, updated_at = now()
       WHERE id = ${id}::uuid AND organization_id = ${org}::uuid AND archived_at IS NULL RETURNING id::text`),
  );
  return r.length > 0;
}

export interface StartInput {
  villaId?: string | null;
  turnoverId?: string | null;
  templateId?: string | null;
  reinspectOf?: string | null;
}

export async function startInspection(org: string, actor: string | null, input: StartInput): Promise<Res<{ id: string; existing: boolean; villaId: string }>> {
  const db = mustDb();
  let villaId = input.villaId ?? null;
  let turnoverId: string | null = null;
  let templateId = input.templateId ?? null;
  let reinspectOf: string | null = null;

  if (input.reinspectOf) {
    const prev = rowsOf<{ id: string; villa_id: string; turnover_id: string | null; template_id: string | null }>(
      await db.execute(sql`
        SELECT id::text, villa_id::text, turnover_id::text, template_id::text FROM inspections
         WHERE id = ${input.reinspectOf}::uuid AND organization_id = ${org}::uuid AND status = 'completed' LIMIT 1`),
    )[0];
    if (!prev) return { ok: false, error: "Inspection to re-inspect not found." };
    reinspectOf = prev.id;
    villaId = prev.villa_id;
    turnoverId = prev.turnover_id;
    templateId = templateId ?? prev.template_id;
  }
  if (input.turnoverId) {
    const t = await turnoverInOrg(db, input.turnoverId, org);
    if (!t) return { ok: false, error: "Turnover not found." };
    if (villaId && villaId !== t.villa_id) return { ok: false, error: "Turnover does not belong to that villa." };
    villaId = t.villa_id;
    turnoverId = t.id;
  }
  if (!villaId) return { ok: false, error: "Pick a villa." };
  const villa = await villaInOrg(db, villaId, org);
  if (!villa) return { ok: false, error: "Villa not found." };

  // One open inspection per villa/turnover at a time: reopen it instead of duplicating.
  const open = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT id::text FROM inspections
       WHERE organization_id = ${org}::uuid AND status = 'in_progress' AND villa_id = ${villaId}::uuid
         AND (${turnoverId}::uuid IS NULL OR turnover_id = ${turnoverId}::uuid)
       ORDER BY started_at DESC LIMIT 1`),
  );
  if (open[0]) return { ok: true, id: open[0].id, existing: true, villaId };

  let tpl = null as { id: string; name: string } | null;
  if (templateId) {
    tpl = rowsOf<{ id: string; name: string }>(
      await db.execute(sql`
        SELECT id::text, name FROM inspection_templates
         WHERE id = ${templateId}::uuid AND organization_id = ${org}::uuid AND archived_at IS NULL LIMIT 1`),
    )[0] ?? null;
    if (!tpl) return { ok: false, error: "Template not found." };
  } else {
    const id = await ensureDefaultTemplate(db, org, actor);
    tpl = rowsOf<{ id: string; name: string }>(
      await db.execute(sql`SELECT id::text, name FROM inspection_templates WHERE id = ${id}::uuid AND organization_id = ${org}::uuid`),
    )[0];
  }
  const items = rowsOf<{ area: string; label: string; severity: string; photo_required: boolean; sort_order: number }>(
    await db.execute(sql`
      SELECT area, label, severity, photo_required, sort_order FROM inspection_template_items
       WHERE template_id = ${tpl.id}::uuid AND organization_id = ${org}::uuid ORDER BY sort_order`),
  );
  if (items.length === 0) return { ok: false, error: "That template has no items." };

  const id = await db.transaction(async (tx) => {
    const [row] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO inspections (organization_id, villa_id, turnover_id, template_id, template_name, kind,
                                 inspector_user_id, reinspect_of, items_total)
        VALUES (${org}::uuid, ${villaId}::uuid, ${turnoverId}::uuid, ${tpl!.id}::uuid, ${tpl!.name},
                ${turnoverId ? "turnover" : "adhoc"}, ${actor}::uuid, ${reinspectOf}::uuid, ${items.length})
        RETURNING id::text`),
    );
    for (const it of items) {
      await tx.execute(sql`
        INSERT INTO inspection_items (organization_id, inspection_id, area, label, severity, photo_required, sort_order)
        VALUES (${org}::uuid, ${row.id}::uuid, ${it.area}, ${it.label}, ${it.severity}, ${it.photo_required}, ${it.sort_order})`);
    }
    return row.id;
  });
  return { ok: true, id, existing: false, villaId };
}

interface ItemCtx {
  id: string; inspection_id: string; result: string; severity: string; label: string;
  photo_required: boolean; photo_path: string | null; area: string; note: string | null;
  maintenance_ticket_id: string | null; damage_report_id: string | null;
  villa_id: string; turnover_id: string | null; status: string;
}

async function loadItem(db: Db, org: string, itemId: string): Promise<ItemCtx | null> {
  return rowsOf<ItemCtx>(
    await db.execute(sql`
      SELECT i.id::text, i.inspection_id::text, i.result, i.severity, i.label, i.photo_required, i.photo_path,
             i.area, i.note, i.maintenance_ticket_id::text, i.damage_report_id::text,
             n.villa_id::text, n.turnover_id::text, n.status
        FROM inspection_items i JOIN inspections n ON n.id = i.inspection_id
       WHERE i.id = ${itemId}::uuid AND i.organization_id = ${org}::uuid AND n.organization_id = ${org}::uuid LIMIT 1`),
  )[0] ?? null;
}

export async function setItemResult(
  org: string,
  itemId: string,
  result: ItemResult,
  note: string | null,
): Promise<Res> {
  const db = mustDb();
  const it = await loadItem(db, org, itemId);
  if (!it) return { ok: false, error: "Item not found." };
  if (it.status !== "in_progress") return { ok: false, error: "This inspection is already closed." };
  if (result === "pending") return { ok: false, error: "Pick pass, fail or N/A." };
  await db.execute(sql`
    UPDATE inspection_items SET result = ${result}, note = ${note}, checked_at = now()
     WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid`);
  return { ok: true };
}

export async function attachItemPhoto(org: string, itemId: string, bucket: string, path: string): Promise<Res> {
  const db = mustDb();
  const it = await loadItem(db, org, itemId);
  if (!it) return { ok: false, error: "Item not found." };
  if (it.status !== "in_progress") return { ok: false, error: "This inspection is already closed." };
  await db.execute(sql`
    UPDATE inspection_items SET photo_bucket = ${bucket}, photo_path = ${path}
     WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid`);
  return { ok: true };
}

export async function getItemForUpload(org: string, itemId: string) {
  const it = await loadItem(mustDb(), org, itemId);
  return it && it.status === "in_progress" ? it : null;
}

export async function raiseFromItem(
  org: string,
  actor: string | null,
  itemId: string,
  opts: { kind: "maintenance" | "damage"; category?: string; cause?: "wear" | "guest"; title?: string },
): Promise<Res<{ kind: "maintenance" | "damage"; id: string; code?: string }>> {
  const db = mustDb();
  const it = await loadItem(db, org, itemId);
  if (!it) return { ok: false, error: "Item not found." };
  if (it.result !== "fail") return { ok: false, error: "Only failed items can raise a ticket." };
  if (it.maintenance_ticket_id || it.damage_report_id) return { ok: false, error: "A ticket is already linked to this item." };
  const villa = await villaInOrg(db, it.villa_id, org);
  if (!villa) return { ok: false, error: "Villa not found." };
  const title = (opts.title?.trim() || `${it.area}: ${it.label}`).slice(0, 200);
  const description = `Raised from inspection. ${it.note ?? ""}`.trim().slice(0, 4000);
  const priority = SEVERITY_TO_PRIORITY[it.severity as ItemSeverity] ?? "p2";

  if (opts.kind === "maintenance") {
    const { nextDailyCounter } = await import("./services");
    const { buildOpsCode, MAINTENANCE_CODE_PREFIX } = await import("./codes");
    const code = buildOpsCode(MAINTENANCE_CODE_PREFIX, await nextDailyCounter("MNT"));
    const category = opts.category ?? "other";
    return db.transaction(async (tx) => {
      // Row lock so a double tap can't raise two tickets.
      const claim = rowsOf<{ id: string }>(
        await tx.execute(sql`
          SELECT id::text FROM inspection_items
           WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid
             AND maintenance_ticket_id IS NULL AND damage_report_id IS NULL FOR UPDATE`),
      );
      if (!claim[0]) return { ok: false as const, error: "A ticket is already linked to this item." };
      const [t] = rowsOf<{ id: string }>(
        await tx.execute(sql`
          INSERT INTO maintenance_tickets (ticket_code, villa_id, project_id, reported_by, title, description,
                                           issue_category, severity, owner_chargeable, inspection_item_id)
          VALUES (${code}, ${it.villa_id}::uuid, ${villa.project_id}::uuid, ${actor}::uuid, ${title}, ${description},
                  ${category}, ${priority}, true, ${itemId}::uuid) RETURNING id::text`),
      );
      await tx.execute(sql`UPDATE inspection_items SET maintenance_ticket_id = ${t.id}::uuid WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid`);
      return { ok: true as const, kind: "maintenance" as const, id: t.id, code };
    });
  }

  // Damage report. Guest-caused needs the booking whose checkout triggered this turnover.
  const cause = opts.cause ?? "wear";
  let bookingId: string | null = null;
  let guestId: string | null = null;
  if (cause === "guest") {
    if (it.turnover_id) {
      const b = rowsOf<{ id: string; guest_id: string | null }>(
        await db.execute(sql`
          SELECT b.id::text, b.guest_id::text FROM turnovers t JOIN bookings b ON b.id = t.source_booking_id
           WHERE t.id = ${it.turnover_id}::uuid AND b.organization_id = ${org}::uuid LIMIT 1`),
      )[0];
      if (b) { bookingId = b.id; guestId = b.guest_id; }
    }
    if (!bookingId) return { ok: false, error: "No departing booking is linked to this inspection, so it can't be charged to a guest. Log it as wear and tear or add the damage report manually." };
  }
  return db.transaction(async (tx) => {
    const claim = rowsOf<{ id: string }>(
      await tx.execute(sql`
        SELECT id::text FROM inspection_items
         WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid
           AND maintenance_ticket_id IS NULL AND damage_report_id IS NULL FOR UPDATE`),
    );
    if (!claim[0]) return { ok: false as const, error: "A ticket is already linked to this item." };
    const [d] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO damage_reports (villa_id, booking_id, guest_id, reported_by, title, description, severity,
                                    owner_chargeable, guest_chargeable, inspection_item_id)
        VALUES (${it.villa_id}::uuid, ${bookingId}::uuid, ${guestId}::uuid, ${actor}::uuid, ${title}, ${description}, ${priority},
                ${cause !== "guest"}, ${cause === "guest"}, ${itemId}::uuid) RETURNING id::text`),
    );
    await tx.execute(sql`UPDATE inspection_items SET damage_report_id = ${d.id}::uuid WHERE id = ${itemId}::uuid AND organization_id = ${org}::uuid`);
    return { ok: true as const, kind: "damage" as const, id: d.id };
  });
}

export async function completeInspection(
  org: string,
  actor: string | null,
  inspectionId: string,
  notes: string | null,
): Promise<Res<{ result: "passed" | "failed"; scorePct: number | null; failed: number; turnoverStatus: string | null; already?: boolean }>> {
  const db = mustDb();
  const insp = rowsOf<{ id: string; status: string; turnover_id: string | null; result: string | null; score_pct: number | null; items_failed: number }>(
    await db.execute(sql`
      SELECT id::text, status, turnover_id::text, result, score_pct, items_failed FROM inspections
       WHERE id = ${inspectionId}::uuid AND organization_id = ${org}::uuid LIMIT 1`),
  )[0];
  if (!insp) return { ok: false, error: "Inspection not found." };
  if (insp.status === "completed") {
    return { ok: true, result: (insp.result as "passed" | "failed") ?? "failed", scorePct: insp.score_pct, failed: insp.items_failed, turnoverStatus: null, already: true };
  }
  if (insp.status !== "in_progress") return { ok: false, error: "This inspection was cancelled." };

  const items = rowsOf<{ severity: string; result: string; photo_required: boolean; photo_path: string | null; label: string }>(
    await db.execute(sql`
      SELECT severity, result, photo_required, photo_path, label FROM inspection_items
       WHERE inspection_id = ${inspectionId}::uuid AND organization_id = ${org}::uuid`),
  );
  const blockers = completionBlockers(
    items.map((i) => ({ severity: i.severity as ItemSeverity, result: i.result as ItemResult, photoRequired: i.photo_required, hasPhoto: !!i.photo_path, label: i.label })),
  );
  if (blockers.length > 0) return { ok: false, error: blockers.slice(0, 3).join(" ") };
  const score = scoreInspection(items.map((i) => ({ severity: i.severity as ItemSeverity, result: i.result as ItemResult })));
  if (score.scorePct === null) return { ok: false, error: "Every item is N/A — nothing was inspected." };

  return db.transaction(async (tx) => {
    const upd = rowsOf<{ id: string }>(
      await tx.execute(sql`
        UPDATE inspections SET status = 'completed', completed_at = now(), result = ${score.result},
               score_pct = ${score.scorePct}, items_failed = ${score.failed}, notes = ${notes}
         WHERE id = ${inspectionId}::uuid AND organization_id = ${org}::uuid AND status = 'in_progress' RETURNING id::text`),
    );
    if (!upd[0]) return { ok: false as const, error: "This inspection was already closed." };
    let turnoverStatus: string | null = null;
    if (insp.turnover_id) {
      const cur = rowsOf<{ status: string }>(
        await tx.execute(sql`
          SELECT t.status FROM turnovers t JOIN villas v ON v.id = t.villa_id JOIN projects p ON p.id = v.project_id
           WHERE t.id = ${insp.turnover_id}::uuid AND p.organization_id = ${org}::uuid FOR UPDATE OF t`),
      )[0];
      if (cur) {
        const next = turnoverStatusAfterInspection(cur.status, score.result);
        turnoverStatus = next ?? cur.status;
        await tx.execute(sql`
          UPDATE turnovers SET inspected_at = now(), inspected_by = ${actor}::uuid, inspection_result = ${score.result},
                 status = ${next ?? cur.status},
                 completed_at = CASE WHEN ${next === "done"} AND completed_at IS NULL THEN now() ELSE completed_at END,
                 updated_at = now()
           WHERE id = ${insp.turnover_id}::uuid`);
      }
    }
    return { ok: true as const, result: score.result, scorePct: score.scorePct, failed: score.failed, turnoverStatus };
  });
}

export async function cancelInspection(org: string, inspectionId: string): Promise<Res> {
  const db = mustDb();
  const r = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE inspections SET status = 'cancelled' WHERE id = ${inspectionId}::uuid
         AND organization_id = ${org}::uuid AND status = 'in_progress' RETURNING id::text`),
  );
  return r[0] ? { ok: true } : { ok: false, error: "Open inspection not found." };
}
