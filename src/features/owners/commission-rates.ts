import { and, eq } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import { owners } from "@/lib/db/schema/ownership";
import { ownerCommissionRates } from "@/lib/db/schema/owner-commission-rates";
import { commissionAsOf, toAsOfDate, type DatedCommission } from "./commission-pure";

type Db = NonNullable<ReturnType<typeof getDb>>;

/** All dated rates + the legacy value for one owner of `orgId`. */
export async function loadOwnerCommission(
  db: Db,
  orgId: string,
  ownerId: string,
): Promise<{ rates: DatedCommission[]; legacy: number | null; found: boolean }> {
  const [owner] = await db
    .select({ commissionPct: owners.commissionPct, organizationId: owners.organizationId })
    .from(owners)
    .where(eq(owners.id, ownerId))
    .limit(1);
  // Foreign-org owner → behave as "no rate" (caller defaults), never leak.
  if (!owner || (owner.organizationId !== null && owner.organizationId !== orgId)) {
    return { rates: [], legacy: null, found: false };
  }
  const rows = await db
    .select({ commissionPct: ownerCommissionRates.commissionPct, effectiveFrom: ownerCommissionRates.effectiveFrom })
    .from(ownerCommissionRates)
    .where(and(eq(ownerCommissionRates.ownerId, ownerId), eq(ownerCommissionRates.organizationId, orgId)));
  return {
    rates: rows.map((r) => ({ commissionPct: Number(r.commissionPct), effectiveFrom: String(r.effectiveFrom) })),
    legacy: owner.commissionPct !== null && owner.commissionPct !== "" ? Number(owner.commissionPct) : null,
    found: true,
  };
}

/** Owner commission FRACTION in effect on `asOf` (YYYY-MM-DD); NULL = unset. */
export async function resolveOwnerCommissionAsOf(
  db: Db,
  orgId: string,
  ownerId: string,
  asOf: string,
): Promise<number | null> {
  const { rates, legacy } = await loadOwnerCommission(db, orgId, ownerId);
  return commissionAsOf(rates, toAsOfDate(asOf), legacy);
}
