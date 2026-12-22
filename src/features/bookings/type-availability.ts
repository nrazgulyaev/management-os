import "server-only";

import { and, eq, notInArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { assetTypes } from "@/lib/db/schema/asset-types";
import { freeVillaIds } from "@/features/availability/occupancy";
import { requireOrgId } from "@/features/auth/require-org";

/**
 * Type-based availability for the bookings flow. For a [checkIn, checkOut)
 * window, returns each rentable villa TYPE with the villas of that type
 * that are FREE (no overlapping non-cancelled booking, no active calendar
 * block / hold). A type with `freeVillaIds.length === 0` is not bookable
 * for those dates — the form hides it.
 */
export interface AvailableVillaType {
  assetTypeId: string;
  typeName: string;
  totalVillas: number;
  freeVillaIds: string[];
}

export async function listAvailableVillaTypes(
  checkIn: string,
  checkOut: string,
): Promise<AvailableVillaType[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();

  // TENANCY: villas anchor org via projects — only the caller's rentable
  // villas seed the availability map (the bookings/blocks reads below then
  // inherit the boundary through allVillaIds).
  const villaRows = await db
    .select({
      id: villas.id,
      assetTypeId: villas.assetTypeId,
      typeName: assetTypes.displayName,
    })
    .from(villas)
    .innerJoin(assetTypes, eq(assetTypes.id, villas.assetTypeId))
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        notInArray(villas.status, ["archived", "out_of_service"]),
        eq(assetTypes.isRentable, true),
      ),
    );
  if (villaRows.length === 0) return [];
  const allVillaIds = villaRows.map((v) => v.id);

  const free = await freeVillaIds(db, allVillaIds, checkIn, checkOut);

  const byType = new Map<string, AvailableVillaType>();
  for (const v of villaRows) {
    let t = byType.get(v.assetTypeId);
    if (!t) {
      t = { assetTypeId: v.assetTypeId, typeName: v.typeName, totalVillas: 0, freeVillaIds: [] };
      byType.set(v.assetTypeId, t);
    }
    t.totalVillas++;
    if (free.has(v.id)) t.freeVillaIds.push(v.id);
  }
  return Array.from(byType.values()).sort((a, b) => a.typeName.localeCompare(b.typeName));
}
