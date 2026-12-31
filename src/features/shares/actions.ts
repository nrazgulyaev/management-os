"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { ownershipShares, owners } from "@/lib/db/schema/ownership";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { addMonths, monthEnd, monthName } from "@/features/finance/month-pure";
import { baliDate } from "@/lib/stay-dates";
import { handoverMonths, ownersInWords } from "./pure";
import { createShareSchema, setOwnerSchema } from "./schema";
import { readVillaOwners } from "./villa-owners";
import type { ActionResult } from "@/features/projects/actions";

const idSchema = z.string().uuid();

/**
 * Sum of OTHER active shares on the same villa (or pooled project) whose date
 * range overlaps [startsOn, endsOn]. Mirrors computeShareTotals' scoping.
 * Used to refuse a save that would push the total above 100%.
 */
async function overlappingActiveTotal(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  scope: { villaId: string | null; projectId: string | null; model: string },
  startsOn: string,
  endsOn: string | null,
  excludeId?: string,
): Promise<{ total: number; scoped: boolean }> {
  const scopeCond = scope.villaId
    ? eq(ownershipShares.villaId, scope.villaId)
    : scope.projectId && scope.model === "pooled"
      ? and(eq(ownershipShares.projectId, scope.projectId), eq(ownershipShares.model, "pooled"), isNull(ownershipShares.villaId))
      : null;
  if (!scopeCond) return { total: 0, scoped: false };
  const rows = await db
    .select({ id: ownershipShares.id, sharePercent: ownershipShares.sharePercent })
    .from(ownershipShares)
    .where(
      and(
        eq(ownershipShares.organizationId, organizationId),
        eq(ownershipShares.status, "active"),
        scopeCond,
        or(isNull(ownershipShares.endsOn), gte(ownershipShares.endsOn, startsOn)),
        ...(endsOn ? [lte(ownershipShares.startsOn, endsOn)] : []),
        ...(excludeId ? [ne(ownershipShares.id, excludeId)] : []),
      ),
    );
  return { total: rows.reduce((acc, r) => acc + Number(r.sharePercent), 0), scoped: true };
}

function overHundredError(existing: number): string {
  const left = Math.max(0, Math.round((100 - existing) * 1000) / 1000);
  return `Shares for this villa would exceed 100%: other owners already hold ${Math.round(existing * 1000) / 1000}% for these dates, so at most ${left}% is left.`;
}

class Refused extends Error {}

const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/**
 * Sets who owns a villa. A free villa goes to its owner whole. When it already has one, `change`
 * says why: they own it together, it was sold, or the first owner was set by mistake.
 */
export async function createShareAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("share"))) {
    return { ok: false, error: "Not authorised." };
  }
  const parsed = setOwnerSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Look at the fields marked in red.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const d = parsed.data;
  const me = await getCurrentAppUser();
  // TENANCY: the owner and the villa must both belong to the caller's company.
  const organizationId = await requireOrgId();
  const [owner] = await db
    .select({ id: owners.id, name: owners.displayName })
    .from(owners)
    .where(and(eq(owners.id, d.ownerId), eq(owners.organizationId, organizationId)))
    .limit(1);
  if (!owner) return { ok: false, error: "Owner is not available in your organisation." };

  try {
    await db.transaction(async (tx) => {
      // One change of a villa's owners at a time, so two saves cannot both find it free.
      const [villa] = rowsOf<{ code: string }>(
        await tx.execute(sql`select v.unit_code as code from villas v join projects p on p.id = v.project_id where v.id = ${d.villaId}::uuid and p.organization_id = ${organizationId}::uuid for update of v`),
      );
      const now = (await readVillaOwners(tx, organizationId, [d.villaId])).get(d.villaId);
      if (!villa || !now) throw new Refused("Villa is not available in your organisation.");
      if (now.owners.some((o) => o.id === d.ownerId)) throw new Refused(`${owner.name} already owns ${villa.code}. Change their part in the list of shares.`);

      const current = and(eq(ownershipShares.villaId, d.villaId), eq(ownershipShares.status, "active"));
      let startsOn = now.from;
      let percent = d.sharePercent;
      if (now.owners.length > 0) {
        const names = ownersInWords(now.owners);
        if (!d.change) throw new Refused(`${villa.code} already belongs to ${names}. Say what changed.`);
        if (d.change === "together") {
          startsOn = now.owners.map((o) => o.startsOn).sort()[0]!;
          const held = round(now.owners.reduce((sum, o) => sum + o.percent, 0));
          if (held + percent > 100.0001) {
            if (now.owners.length > 1) throw new Refused(overHundredError(held));
            if (percent >= 100) throw new Refused(`Write a part below 100, so that ${names} keeps the rest.`);
            await tx.update(ownershipShares).set({ sharePercent: String(round(100 - percent)), updatedAt: new Date() }).where(current);
          }
        } else {
          percent = 100;
          const sold = d.change === "sold";
          if (sold && (!d.month || !handoverMonths(baliDate(), now.owners.map((o) => o.startsOn)).includes(d.month))) throw new Refused("Pick the first month of the new owner.");
          startsOn = sold ? `${d.month}-01` : now.owners.map((o) => o.startsOn).sort()[0]!;
          // What was already stated to the last owner must not be stated to the new one again.
          const [stated] = rowsOf<{ month: string; name: string }>(
            await tx.execute(sql`
              select s.period_month::text as month, o.display_name as name from owner_statements s join owners o on o.id = s.owner_id
               where s.organization_id = ${organizationId}::uuid and s.owner_id in (${sql.join(now.owners.map((o) => sql`${o.id}::uuid`), sql`, `)})
                 and (s.villa_id = ${d.villaId}::uuid or s.villa_id is null) and s.period_month >= ${startsOn}::date and s.status not in ('voided', 'cancelled')
               order by s.period_month desc limit 1`),
          );
          if (stated) throw new Refused(`${stated.name} already has a statement for ${monthName(stated.month)}. ${sold ? "Pick a later month." : "Withdraw it first."}`);
          await tx
            .update(ownershipShares)
            .set({ status: "ended", endsOn: sold ? monthEnd(addMonths(d.month!, -1)) : null, updatedAt: new Date() })
            .where(current);
        }
      }
      const [row] = await tx
        .insert(ownershipShares)
        .values({ organizationId, ownerId: d.ownerId, villaId: d.villaId, sharePercent: String(percent), model: "individual", startsOn, status: "active" })
        .returning({ id: ownershipShares.id });
      await recordAuditEvent(
        { organizationId, actorUserId: me?.id ?? null, action: "share.create", entityType: "ownership_share", entityId: row.id, before: { owners: now.owners }, after: { ...d, sharePercent: percent, startsOn } },
        { tx },
      );
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    throw e;
  }

  revalidatePath("/dashboard/shares");
  revalidatePath("/dashboard/owners", "layout");
  redirect("/dashboard/shares");
}

export async function archiveShareAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("share"))) return { ok: false, error: "Not authorised." };
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return { ok: false, error: "Missing share id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  // TENANCY: only end a share in the caller's org (cross-org id → not found).
  const [before] = await db
    .select()
    .from(ownershipShares)
    .where(
      and(
        eq(ownershipShares.id, id.data),
        eq(ownershipShares.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Share not found." };
  await db
    .update(ownershipShares)
    .set({ status: "ended" })
    .where(
      and(
        eq(ownershipShares.id, id.data),
        eq(ownershipShares.organizationId, organizationId),
      ),
    );
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "share.end",
    entityType: "ownership_share",
    entityId: id.data,
    before: { status: before.status },
    after: { status: "ended" },
  });
  revalidatePath("/dashboard/shares");
  return { ok: true };
}

// =============================================================================
// Stage 10.E.3 — Edit (constrained).
//
// Audit found shares had Add but no Edit/Delete affordance. Shares are
// historically-significant ledger rows (driving distribution math), so
// `ownerId`, `villaId`, `projectId`, and `model` stay immutable post-
// create. Edit is constrained to operationally-correctable fields:
// sharePercent, startsOn, endsOn, status. The full row is re-validated
// against createShareSchema (which enforces the model ↔ villa/project
// invariants), then mutated on a small subset.
// =============================================================================

export async function updateShareAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await canManageEntity("share"))) {
    return { ok: false, error: "Not authorised." };
  }
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return { ok: false, error: "Missing share id." };
  const parsed = createShareSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Look at the fields marked in red.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;
  // TENANCY: only edit a share in the caller's org (cross-org id → not found).
  const [before] = await db
    .select()
    .from(ownershipShares)
    .where(
      and(
        eq(ownershipShares.id, id.data),
        eq(ownershipShares.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!before) return { ok: false, error: "Share not found." };
  if (d.status === "active") {
    const { total, scoped } = await overlappingActiveTotal(
      db,
      organizationId,
      { villaId: before.villaId, projectId: before.projectId, model: before.model },
      d.startsOn,
      d.endsOn && d.endsOn !== "" ? d.endsOn : null,
      before.id,
    );
    if (scoped && total + Number(d.sharePercent) > 100.0001) {
      return { ok: false, error: overHundredError(total) };
    }
  }
  // Mutate only the operationally-correctable fields. The form may post
  // ownerId / villaId / projectId / model as part of the round-tripped
  // payload — we ignore them on update to preserve ledger integrity.
  await db
    .update(ownershipShares)
    .set({
      sharePercent: String(d.sharePercent),
      startsOn: d.startsOn,
      endsOn: d.endsOn && d.endsOn !== "" ? d.endsOn : null,
      status: d.status,
    })
    .where(
      and(
        eq(ownershipShares.id, id.data),
        eq(ownershipShares.organizationId, organizationId),
      ),
    );
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "share.update",
    entityType: "ownership_share",
    entityId: id.data,
    before: {
      sharePercent: before.sharePercent,
      startsOn: before.startsOn,
      endsOn: before.endsOn,
      status: before.status,
    },
    after: {
      sharePercent: d.sharePercent,
      startsOn: d.startsOn,
      endsOn: d.endsOn ?? null,
      status: d.status,
    },
  });
  revalidatePath("/dashboard/shares");
  if (before.ownerId) revalidatePath(`/dashboard/owners/${before.ownerId}`);
  return { ok: true };
}
