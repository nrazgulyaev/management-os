"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { findMismatches } from "@/lib/development/sales/unit-availability-pure";
import { getUnitAvailability } from "./unit-availability";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * "Sync stored status" for the unit consistency report. It only rewrites the
 * unit board's own control row (unit_sales_controls: hold fields and the
 * release flag) to agree with the canonical state — reservations, contracts,
 * prices, buyer records and villas.status are never touched. Every unit it
 * changes is audited with the before/after values.
 */

type Result = { ok: true; synced: number; skipped: number } | { ok: false; error: string };

export async function syncUnitStoredStatusAction(input: { villaIds: string[] }): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ villaIds: z.array(z.string().uuid()).min(1).max(500) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick at least one unit." };
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) return { ok: false, error: "Database unavailable" };
  const userId = user.appUser?.id ?? null;
  const villaIds = [...new Set(parsed.data.villaIds)];

  // Re-resolve server-side: only units of THIS org are returned, and only the
  // mismatches that are really present now are fixed.
  const units = await getUnitAvailability(organizationId, { unitIds: villaIds });
  let synced = 0;
  let skipped = villaIds.length - units.length;
  for (const u of units) {
    const fixes = findMismatches(u.state, u.stored).filter((m) => m.fixable).map((m) => m.kind);
    if (fixes.length === 0) {
      skipped++;
      continue;
    }
    const clearHold = fixes.includes("stale_hold");
    const fixRelease = fixes.includes("stale_release_flag");
    await db.execute(sql`
      UPDATE unit_sales_controls
         SET hold_until = CASE WHEN ${clearHold} THEN NULL ELSE hold_until END,
             hold_note = CASE WHEN ${clearHold} THEN NULL ELSE hold_note END,
             held_by = CASE WHEN ${clearHold} THEN NULL ELSE held_by END,
             release_status = CASE WHEN ${fixRelease} THEN 'released' ELSE release_status END,
             updated_by = ${userId}, updated_at = now()
       WHERE villa_id = ${u.villaId} AND organization_id = ${organizationId}`);
    await recordAuditEvent({
      organizationId,
      actorUserId: userId,
      action: "dev.unit_board.sync_stored_status",
      entityType: "villa",
      entityId: u.villaId,
      metadata: {
        canonicalState: u.state,
        reason: u.reason,
        fixed: fixes,
        before: { holdActive: u.stored.holdActive, releaseStatus: u.stored.releaseStatus },
      },
    }).catch(() => undefined);
    synced++;
  }
  revalidatePath("/development-os/sales/units");
  revalidatePath("/development-os/sales/units/consistency");
  return { ok: true, synced, skipped };
});
}
