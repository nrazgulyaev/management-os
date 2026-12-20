import "server-only";

import { and, eq, inArray, lte, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { suggestTriage, type TriageSuggestion } from "./triage-pure";

/**
 * Is a guest staying at this villa right now? Org-scoped (bookings carry
 * organization_id). In-house = status checked_in, or a confirmed booking whose
 * stay window covers today (check_in <= today < check_out).
 */
export async function isGuestInHouse(
  villaId: string | null,
  organizationId: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<boolean> {
  if (!villaId) return false;
  const db = getDb();
  if (!db) return false;
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organizationId),
        eq(bookings.villaId, villaId),
        inArray(bookings.status, ["checked_in", "confirmed"]),
        lte(bookings.checkIn, today),
        gt(bookings.checkOut, today),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function suggestTriageForTicket(
  ticket: {
    villaId: string | null;
    issueCategory: string;
    title: string;
    description: string | null;
  },
  organizationId: string,
): Promise<TriageSuggestion & { guestInHouse: boolean }> {
  const guestInHouse = await isGuestInHouse(ticket.villaId, organizationId);
  return {
    ...suggestTriage({
      category: ticket.issueCategory,
      title: ticket.title,
      description: ticket.description,
      guestInHouse,
    }),
    guestInHouse,
  };
}
