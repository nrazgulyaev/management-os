import "server-only";

import { and, eq, notInArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { assetTypes } from "@/lib/db/schema/asset-types";
import { freeVillaIds } from "@/features/availability/occupancy";
import { activeSalesTypes, fitsInType, typeMembers } from "@/features/sales-types/calendar";
import { requireOrgId } from "@/features/auth/require-org";

/**
 * Types on sale (villas/types) come first and hold their own villas; the rest is
 * grouped by the kind of the villa.
 *
 * Type-based availability for the bookings flow. For a [checkIn, checkOut)
 * window, returns each rentable villa TYPE with the villas of that type
 * that are FREE (no overlapping non-cancelled booking, no active calendar
 * block / hold). A type with `freeVillaIds.length === 0` is not bookable
 * for those dates — the form hides it.
 */
export interface AvailableVillaType {
  /** Of the sales type, or of the kind of villa. */
  assetTypeId: string;
  typeName: string;
  totalVillas: number;
  /** Free for the whole stay as things stand. */
  freeVillaIds: string[];
  /** A sales type that can take the stay once other bookings change villa. */
  fitsAfterMoves?: boolean;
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
  const salesTypes = await activeSalesTypes(db, organizationId);
  const members = (await typeMembers(db, salesTypes)).filter((m) => m.from <= checkIn && checkOut <= m.to);
  const allVillaIds = [...new Set([...villaRows, ...members.map((m) => ({ id: m.villaId }))].map((v) => v.id))];
  if (allVillaIds.length === 0) return [];

  const free = await freeVillaIds(db, allVillaIds, checkIn, checkOut);

  const byType = new Map<string, AvailableVillaType>();
  for (const v of villaRows) {
    if (members.some((m) => m.villaId === v.id)) continue;
    let t = byType.get(v.assetTypeId);
    if (!t) {
      t = { assetTypeId: v.assetTypeId, typeName: v.typeName, totalVillas: 0, freeVillaIds: [] };
      byType.set(v.assetTypeId, t);
    }
    t.totalVillas++;
    if (free.has(v.id)) t.freeVillaIds.push(v.id);
  }
  const sold = await Promise.all(
    salesTypes.map(async (t): Promise<AvailableVillaType> => {
      const own = members.filter((m) => m.salesTypeId === t.id).map((m) => m.villaId);
      const freeVillaIds = own.filter((id) => free.has(id));
      const fitsAfterMoves = own.length > 0 && freeVillaIds.length === 0 && (await fitsInType(db, t, { from: checkIn, to: checkOut }));
      return { assetTypeId: t.id, typeName: t.name, totalVillas: own.length, freeVillaIds, ...(fitsAfterMoves ? { fitsAfterMoves } : {}) };
    }),
  );
  return [...sold.filter((t) => t.totalVillas > 0), ...Array.from(byType.values()).sort((a, b) => a.typeName.localeCompare(b.typeName))];
}
