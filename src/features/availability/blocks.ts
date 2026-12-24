import "server-only";

import { and, eq } from "drizzle-orm";
import { bookings } from "@/lib/db/schema/bookings";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { findVillaConflicts, unavailableMessage, unavailableReason, type DbExecutor } from "./occupancy";

/**
 * Why a block cannot be put on nights [from, to), or null. A guest who has
 * already left does not stop work on the villa, and a block needs no cleaning
 * time around it. Call inside `withVillaLock`.
 */
export async function blockRefusal(
  tx: DbExecutor,
  organizationId: string,
  input: { villaId: string; from: string; to: string },
): Promise<string | null> {
  const conflict = (await findVillaConflicts(tx, input)).find(
    (c) => c.bookingStatus !== "checked_out" && c.reason !== "turnover",
  );
  if (!conflict) return null;
  if (conflict.source !== "booking") return unavailableMessage(unavailableReason(conflict));
  const [b] = await tx
    .select({ code: bookings.bookingCode })
    .from(bookings)
    .where(and(eq(bookings.id, conflict.sourceId!), eq(bookings.organizationId, organizationId)))
    .limit(1);
  return `Conflicts with booking ${b?.code ?? ""} on those nights.`;
}

export async function insertManualBlock(
  tx: DbExecutor,
  row: Omit<typeof villaCalendarBlocks.$inferInsert, "sourceType" | "sourceId" | "status">,
): Promise<string> {
  const [saved] = await tx
    .insert(villaCalendarBlocks)
    .values({ ...row, sourceType: "manual", sourceId: null, status: "active" })
    .returning({ id: villaCalendarBlocks.id });
  return saved!.id;
}
