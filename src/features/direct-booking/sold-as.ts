import "server-only";

/**
 * A hold on a pool of identical villas already sits in one of them, but the guest
 * bought the pool: the villa may still change, so they see the pool's name until the
 * villa is final (`villaSettled`). What was sold is written in the hold's snapshot.
 */

import { and, eq } from "drizzle-orm";
import { bookings } from "@/lib/db/schema/bookings";
import { villas } from "@/lib/db/schema/projects";
import { villaSalesTypes } from "@/lib/db/schema/sales-types";
import type { DbExecutor } from "@/features/availability/occupancy";
import { baliDate } from "@/features/availability/villa-availability";
import { villaSettled } from "@/features/sales-types/settled";

export interface SoldAs {
  id: string;
  name: string;
}

export function soldAs(snapshot: unknown): SoldAs | null {
  const t = ((snapshot ?? {}) as { salesType?: Partial<SoldAs> }).salesType;
  return t && typeof t.id === "string" && typeof t.name === "string" ? { id: t.id, name: t.name } : null;
}

/** For the team: what the guest bought, and where the stay is now. */
export const soldAsLabel = (snapshot: unknown, villa: string | null): string | null => {
  const type = soldAs(snapshot);
  return type ? [type.name, villa && `now ${villa}`].filter(Boolean).join(", ") : villa;
};

/** The name of the villa as the guest may see it now. */
export async function guestVillaName(
  db: Pick<DbExecutor, "select">,
  hold: { organizationId: string | null; villaId: string; quoteSnapshotJson: unknown },
  bookingId: string | null | undefined,
): Promise<string> {
  const type = soldAs(hold.quoteSnapshotJson);
  let villaId = hold.villaId;
  if (type) {
    const [b] = bookingId && hold.organizationId
      ? await db
          .select({ villaId: bookings.villaId, salesTypeId: bookings.salesTypeId, villaPinnedAt: bookings.villaPinnedAt, status: bookings.status, checkIn: bookings.checkIn, settleDays: villaSalesTypes.settleDays })
          .from(bookings)
          .leftJoin(villaSalesTypes, eq(villaSalesTypes.id, bookings.salesTypeId))
          .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, hold.organizationId)))
          .limit(1)
      : [];
    if (!b || !villaSettled(b, b.settleDays, baliDate())) return type.name;
    villaId = b.villaId;
  }
  const [villa] = await db.select({ name: villas.name, code: villas.unitCode }).from(villas).where(eq(villas.id, villaId)).limit(1);
  return villa?.name ?? villa?.code ?? "Villa";
}
