"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { salesOffers } from "@/lib/db/schema/unit-board";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { OFFER_VALIDITY_DAYS } from "@/lib/development/sales/unit-board-pure";
import { checkBoardWrite, isSellable, refusalMessage } from "@/lib/development/sales/unit-availability-pure";
import { getUnitAvailability } from "./unit-availability";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Unit board writes. Org + actor come from the session; every villa id from
 * the client is re-checked against the caller's org (villas → projects).
 * These actions never touch reservations, contracts or prices — the board's
 * own release/hold controls and offer links only. Release/hold are refused for
 * units whose stronger record (reservation, contract, sale, handover) wins —
 * see unit-availability-pure.ts.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BOARD_PATH = "/development-os/sales/units";
const ids = z.array(z.string().uuid()).min(1).max(500);

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}

/** All ids must be units of this org; returns the count that matched. */
async function countOwnedUnits(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  villaIds: string[],
): Promise<number> {
  const [r] = rowsOf<{ n: number }>(
    await db.execute(sql`
      SELECT count(*)::int AS n FROM villas v JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${organizationId}
         AND v.id IN (${sql.join(villaIds.map((id) => sql`${id}`), sql`, `)})`),
  );
  return r?.n ?? 0;
}

/** Refuse board writes that would contradict a stronger record; null = allowed. */
async function boardWriteRefusal(
  organizationId: string,
  villaIds: string[],
  kind: "release" | "unrelease" | "hold" | "unhold",
  action: string,
): Promise<string | null> {
  const units = await getUnitAvailability(organizationId, { unitIds: villaIds });
  const refusals = checkBoardWrite(units.map((u) => ({ villaId: u.villaId, label: u.label, state: u.state, reason: u.reason })), kind);
  return refusals.length ? refusalMessage(refusals, action) : null;
}

export async function setUnitsReleaseAction(input: {
  villaIds: string[];
  releaseStatus: "released" | "not_released";
}): Promise<Result<{ updated: number }>> {
  return userFacing(async () => {
  const parsed = z
    .object({ villaIds: ids, releaseStatus: z.enum(["released", "not_released"]) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick at least one unit." };
  const { db, organizationId, userId } = await ctx();
  const villaIds = [...new Set(parsed.data.villaIds)];
  if ((await countOwnedUnits(db, organizationId, villaIds)) !== villaIds.length) {
    return { ok: false, error: "Some units were not found." };
  }
  const refusedRelease = await boardWriteRefusal(
    organizationId,
    villaIds,
    parsed.data.releaseStatus === "released" ? "release" : "unrelease",
    parsed.data.releaseStatus === "released" ? "mark as released" : "mark as not released",
  );
  if (refusedRelease) return { ok: false, error: refusedRelease };
  for (const villaId of villaIds) {
    await db.execute(sql`
      INSERT INTO unit_sales_controls (villa_id, organization_id, release_status, updated_by, updated_at)
      VALUES (${villaId}, ${organizationId}, ${parsed.data.releaseStatus}, ${userId}, now())
      ON CONFLICT (villa_id) DO UPDATE
        SET release_status = EXCLUDED.release_status, updated_by = EXCLUDED.updated_by, updated_at = now()
      WHERE unit_sales_controls.organization_id = ${organizationId}`);
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: `dev.unit_board.${parsed.data.releaseStatus === "released" ? "release" : "unrelease"}`,
    entityType: "villa",
    metadata: { villaIds },
  }).catch(() => undefined);
  revalidatePath(BOARD_PATH);
  return { ok: true, updated: villaIds.length };
});
}

export async function holdUnitsAction(input: {
  villaIds: string[];
  days: number;
  note?: string;
}): Promise<Result<{ updated: number }>> {
  return userFacing(async () => {
  const parsed = z
    .object({ villaIds: ids, days: z.number().int().min(0).max(90), note: z.string().max(300).optional() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick units and a hold length (0-90 days)." };
  const { db, organizationId, userId } = await ctx();
  const villaIds = [...new Set(parsed.data.villaIds)];
  if ((await countOwnedUnits(db, organizationId, villaIds)) !== villaIds.length) {
    return { ok: false, error: "Some units were not found." };
  }
  const days = parsed.data.days;
  const note = parsed.data.note?.trim() || null;
  const refusedHold = await boardWriteRefusal(organizationId, villaIds, days > 0 ? "hold" : "unhold", "put on hold");
  if (refusedHold) return { ok: false, error: refusedHold };
  for (const villaId of villaIds) {
    // days = 0 clears the hold.
    await db.execute(sql`
      INSERT INTO unit_sales_controls (villa_id, organization_id, hold_until, hold_note, held_by, updated_by, updated_at)
      VALUES (${villaId}, ${organizationId},
              ${days > 0 ? sql`now() + make_interval(days => ${days})` : sql`NULL`},
              ${days > 0 ? note : null}, ${days > 0 ? userId : null}, ${userId}, now())
      ON CONFLICT (villa_id) DO UPDATE
        SET hold_until = EXCLUDED.hold_until, hold_note = EXCLUDED.hold_note, held_by = EXCLUDED.held_by,
            updated_by = EXCLUDED.updated_by, updated_at = now()
      WHERE unit_sales_controls.organization_id = ${organizationId}`);
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: days > 0 ? "dev.unit_board.hold" : "dev.unit_board.unhold",
    entityType: "villa",
    metadata: { villaIds, days, note },
  }).catch(() => undefined);
  revalidatePath(BOARD_PATH);
  return { ok: true, updated: villaIds.length };
});
}

const createOfferSchema = z.object({
  villaId: z.string().uuid(),
  schemeIds: z.array(z.string().uuid()).min(1).max(4),
  buyerName: z.string().max(120).optional(),
  note: z.string().max(600).optional(),
  validDays: z.number().int().refine((d) => (OFFER_VALIDITY_DAYS as readonly number[]).includes(d)),
});

export async function createOfferAction(
  input: z.input<typeof createOfferSchema>,
): Promise<Result<{ token: string; offerId: string }>> {
  return userFacing(async () => {
  const parsed = createOfferSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick at least one payment plan and a validity period." };
  const { db, organizationId, userId } = await ctx();
  const d = parsed.data;

  // Unit must be this org's, priced, and on the market (canonical availability).
  const [avail] = await getUnitAvailability(organizationId, { unitIds: [d.villaId] });
  if (!avail) return { ok: false, error: "Unit not found." };
  if (!isSellable(avail.state)) return { ok: false, error: "This unit is not available for an offer." };
  const [u] = rowsOf<{ project_id: string; price: string | null }>(
    await db.execute(sql`
      SELECT v.project_id,
             COALESCE(
               (SELECT s.price_usd_minor FROM unit_price_snapshots s WHERE s.villa_id = v.id ORDER BY s.snapshot_date DESC LIMIT 1),
               CASE WHEN m.current_market_currency = 'USD' THEN m.current_market_price_minor END)::text AS price
        FROM villas v
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN unit_development_meta m ON m.villa_id = v.id
       WHERE v.id = ${d.villaId} AND p.organization_id = ${organizationId}`),
  );
  if (!u) return { ok: false, error: "Unit not found." };
  const price = u.price == null ? 0 : Number(u.price);
  if (!(price > 0)) return { ok: false, error: "Set a price for this unit first (pricing rule or price snapshot)." };

  // Schemes must be this org's, active, and either company-wide or this project's.
  const schemeIds = [...new Set(d.schemeIds)];
  const [okSchemes] = rowsOf<{ n: number }>(
    await db.execute(sql`
      SELECT count(*)::int AS n FROM sales_schemes
       WHERE organization_id = ${organizationId} AND is_active = true
         AND (project_id IS NULL OR project_id = ${u.project_id})
         AND id IN (${sql.join(schemeIds.map((id) => sql`${id}`), sql`, `)})`),
  );
  if ((okSchemes?.n ?? 0) !== schemeIds.length) return { ok: false, error: "Payment plan not found for this project." };

  const token = randomBytes(24).toString("base64url");
  const [row] = await db
    .insert(salesOffers)
    .values({
      organizationId,
      villaId: d.villaId,
      token,
      priceUsdMinor: BigInt(Math.round(price)),
      schemeIds,
      buyerName: d.buyerName?.trim() || null,
      note: d.note?.trim() || null,
      validUntil: new Date(Date.now() + d.validDays * 86_400_000),
      createdBy: userId,
    })
    .returning({ id: salesOffers.id });

  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: "dev.offer.created",
    entityType: "sales_offer",
    entityId: row.id,
    metadata: { villaId: d.villaId, schemeIds, priceUsdMinor: Math.round(price), validDays: d.validDays },
  }).catch(() => undefined);
  revalidatePath(BOARD_PATH);
  return { ok: true, token, offerId: row.id };
});
}

export async function revokeOfferAction(input: { offerId: string }): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ offerId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Offer not found." };
  const { db, organizationId, userId } = await ctx();
  const updated = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE sales_offers SET revoked_at = now()
       WHERE id = ${parsed.data.offerId} AND organization_id = ${organizationId} AND revoked_at IS NULL
      RETURNING id`),
  );
  if (!updated[0]) return { ok: false, error: "Offer not found." };
  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: "dev.offer.revoked",
    entityType: "sales_offer",
    entityId: parsed.data.offerId,
  }).catch(() => undefined);
  revalidatePath(BOARD_PATH);
  return { ok: true };
});
}
