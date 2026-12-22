"use server";

/**
 * Buyer-portal selections. The buyer comes from getBuyerSession() (never from the
 * client); org = the buyer's own org. Every unit / category / option id is re-checked:
 * the unit must be assigned to THIS buyer and portal-visible, the category must belong
 * to the unit's project, the option to the category and to the unit's type, and the
 * category must not be past its deadline. Buyers can only ever move their own choices
 * none/draft/rejected -> draft -> submitted; the decision belongs to the operator.
 * Exports are async functions only (every export is an RPC).
 */

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { recordAuditEvent } from "@/features/audit/services";
import { queueNotification } from "@/features/notifications/services";
import { getBuyerUnitAccess } from "@/lib/development/server/selections/selections";
import { isCategoryLocked, optionAppliesToUnitType, todayWita } from "@/lib/development/selections/selections-pure";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.string().uuid();

async function buyerCtx() {
  const session = await getBuyerSession();
  if (!session) throw new Error("Not authenticated.");
  const db = getDb();
  if (!db) throw new Error("Database is not configured.");
  return { db, session, orgId: session.organizationId, buyerId: session.buyerId };
}

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof z.ZodError) return { ok: false, error: "Invalid request." };
  return { ok: false, error: errorText(e, "Something went wrong.") };
}

const pickSchema = z.object({ unitId: uuid, categoryId: uuid, optionId: uuid });

/** Choose (or change) the option for one category on the buyer's own unit. Saved as a draft. */
export async function selectUnitOption(input: z.input<typeof pickSchema>): Promise<Result> {
  return userFacing(async () => {
  try {
    const { db, orgId, buyerId } = await buyerCtx();
    const p = pickSchema.parse(input);
    const access = await getBuyerUnitAccess(buyerId, orgId, p.unitId);
    if (!access) return { ok: false, error: "Unit not found." };

    const [cat] = rowsOf<{ id: string; deadline: string | null }>(
      await db.execute(sql`
        SELECT id, deadline::text AS deadline FROM selection_categories
        WHERE id = ${p.categoryId} AND organization_id = ${orgId} AND project_id = ${access.project_id} AND NOT is_archived`),
    );
    if (!cat) return { ok: false, error: "Category not found." };
    if (isCategoryLocked(cat.deadline)) return { ok: false, error: "The deadline for this category has passed. Contact your sales contact to request a change." };

    const [opt] = rowsOf<{ id: string; price: string; unit_type_ids: string[] }>(
      await db.execute(sql`
        SELECT id, price_delta_usd_minor::text AS price, unit_type_ids FROM selection_options
        WHERE id = ${p.optionId} AND category_id = ${p.categoryId} AND organization_id = ${orgId} AND NOT is_archived`),
    );
    if (!opt) return { ok: false, error: "Option not found." };
    if (!optionAppliesToUnitType(opt.unit_type_ids ?? [], access.unit_type_id)) return { ok: false, error: "This option is not available for your unit type." };

    // Insert, or replace an existing draft/rejected choice. A submitted/approved one is never overwritten.
    const rows = rowsOf<{ id: string }>(
      await db.execute(sql`
        INSERT INTO unit_selections (organization_id, villa_id, buyer_id, category_id, option_id, price_delta_usd_minor, status)
        VALUES (${orgId}, ${p.unitId}, ${buyerId}, ${p.categoryId}, ${p.optionId}, ${opt.price}::bigint, 'draft')
        ON CONFLICT (villa_id, category_id) DO UPDATE
          SET option_id = EXCLUDED.option_id, buyer_id = EXCLUDED.buyer_id, price_delta_usd_minor = EXCLUDED.price_delta_usd_minor,
              status = 'draft', review_note = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = now()
          WHERE unit_selections.status IN ('draft', 'rejected') AND unit_selections.organization_id = ${orgId}
        RETURNING id`),
    );
    if (rows.length === 0) return { ok: false, error: "This choice is already submitted or approved and can no longer be changed here." };
    revalidatePath(`/buyer-portal/selections/${p.unitId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}

const unitSchema = z.object({ unitId: uuid });

/** Submit every open draft on this unit for review (categories past their deadline are skipped). */
export async function submitUnitSelections(input: z.input<typeof unitSchema>): Promise<Result<{ submitted: number }>> {
  return userFacing(async () => {
  try {
    const { db, orgId, buyerId, session } = await buyerCtx();
    const p = unitSchema.parse(input);
    const access = await getBuyerUnitAccess(buyerId, orgId, p.unitId);
    if (!access) return { ok: false, error: "Unit not found." };

    const rows = rowsOf<{ id: string; price: string }>(
      await db.execute(sql`
        UPDATE unit_selections s SET status = 'submitted', submitted_at = now(), buyer_id = ${buyerId}, updated_at = now(),
          price_delta_usd_minor = o.price_delta_usd_minor
        FROM selection_options o, selection_categories c
        WHERE s.villa_id = ${p.unitId} AND s.organization_id = ${orgId} AND s.status = 'draft'
          AND o.id = s.option_id AND o.organization_id = ${orgId} AND NOT o.is_archived
          AND c.id = s.category_id AND c.organization_id = ${orgId} AND c.project_id = ${access.project_id} AND NOT c.is_archived
          AND (c.deadline IS NULL OR c.deadline >= ${todayWita()}::date)
        RETURNING s.id, s.price_delta_usd_minor::text AS price`),
    );
    if (rows.length === 0) return { ok: false, error: "Nothing to submit: choose an option first (categories past their deadline are closed)." };

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: null,
      action: "unit_selection.submitted",
      entityType: "villa",
      entityId: p.unitId,
      metadata: { buyerId, count: rows.length, selectionIds: rows.map((r) => r.id) },
    });
    // Tell the sales team (role fan-out is bounded to this org). Deduped while a notice is still open.
    for (const role of ["sales_manager", "director"]) {
      await queueNotification({
        organizationId: orgId,
        recipientType: "role",
        channel: "in_app",
        templateKey: "buyer_selections_submitted",
        title: `Selections submitted for ${access.unit_code}`,
        body: `${session.displayName} submitted ${rows.length} selection${rows.length === 1 ? "" : "s"} for ${access.unit_code}. Review them in Development OS > Selections.`,
        priority: "normal",
        payload: { recipientRole: role, villaId: p.unitId, href: "/development-os/selections" },
        dedupeKey: `selections-submitted:${p.unitId}:${role}`,
      });
    }
    revalidatePath(`/buyer-portal/selections/${p.unitId}`);
    return { ok: true, submitted: rows.length };
  } catch (e) {
    return fail(e);
  }
});
}

const clearSchema = z.object({ unitId: uuid, categoryId: uuid });

/** Remove a draft/rejected choice (never a submitted or approved one). */
export async function clearUnitSelection(input: z.input<typeof clearSchema>): Promise<Result> {
  return userFacing(async () => {
  try {
    const { db, orgId, buyerId } = await buyerCtx();
    const p = clearSchema.parse(input);
    const access = await getBuyerUnitAccess(buyerId, orgId, p.unitId);
    if (!access) return { ok: false, error: "Unit not found." };
    const [cat] = rowsOf<{ deadline: string | null }>(
      await db.execute(sql`SELECT deadline::text AS deadline FROM selection_categories WHERE id = ${p.categoryId} AND organization_id = ${orgId} AND project_id = ${access.project_id}`),
    );
    if (!cat) return { ok: false, error: "Category not found." };
    if (isCategoryLocked(cat.deadline)) return { ok: false, error: "The deadline for this category has passed." };
    const rows = rowsOf<{ id: string }>(
      await db.execute(sql`
        DELETE FROM unit_selections WHERE villa_id = ${p.unitId} AND category_id = ${p.categoryId} AND organization_id = ${orgId}
          AND status IN ('draft', 'rejected') RETURNING id`),
    );
    if (rows.length === 0) return { ok: false, error: "There is no editable choice to remove." };
    revalidatePath(`/buyer-portal/selections/${p.unitId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
});
}
