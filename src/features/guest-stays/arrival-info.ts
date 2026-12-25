import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { villaListingProfiles } from "@/lib/db/schema/channel-delivery";
import { projects, villas } from "@/lib/db/schema/projects";
import { readCoordinates, type LatLng } from "@/features/villas/geo";

export interface ArrivalInfo {
  coordinates: LatLng | null;
  /** The address in Indonesian, for a taxi driver. */
  driverAddress: string | null;
}

/** How to reach the guest's villa. Both ids must come from a resolved stay token. */
export async function getArrivalInfo(organizationId: string | null, villaId: string): Promise<ArrivalInfo> {
  const none = { coordinates: null, driverAddress: null };
  const db = getDb();
  if (!db || !organizationId) return none;
  // The cabinet opens without this block too, so a failed read hides it and nothing else.
  const [row] = await db
    .select({ coordinates: villas.coordinates, driverAddress: villaListingProfiles.driverAddress })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .leftJoin(villaListingProfiles, and(eq(villaListingProfiles.villaId, villas.id), eq(villaListingProfiles.organizationId, organizationId)))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)))
    .limit(1)
    .catch(() => []);
  return row ? { coordinates: readCoordinates(row.coordinates), driverAddress: row.driverAddress?.trim() || null } : none;
}
