import "server-only";

import { and, asc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { bookings, guests } from "@/lib/db/schema/bookings";
import type { WithSource } from "@/features/types";

export interface GuestRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  preferredLanguage: string | null;
  whatsapp: string | null;
  status: string;
  isVip: boolean;
}

const fallback: WithSource<GuestRow>[] = [
  { source: "mock", id: "g1", fullName: "A. Martin", email: "a.martin@example.com", phone: "+33100000000", nationality: "French", preferredLanguage: "en", whatsapp: "+33100000000", status: "active", isVip: false },
  { source: "mock", id: "g2", fullName: "H. Williams", email: "h.williams@example.com", phone: "+44207100000", nationality: "British", preferredLanguage: "en", whatsapp: "+44207100000", status: "active", isVip: true },
  { source: "mock", id: "g3", fullName: "Family Nielsen", email: "nielsen@example.com", phone: "+4530000000", nationality: "Danish", preferredLanguage: "en", whatsapp: "+4530000000", status: "active", isVip: false },
  { source: "mock", id: "g4", fullName: "Mr. Tanaka", email: "tanaka@example.com", phone: "+8190000000", nationality: "Japanese", preferredLanguage: "ja", whatsapp: "+8190000000", status: "active", isVip: false },
];

export async function listGuests(): Promise<WithSource<GuestRow>[]> {
  const db = getDb();
  if (!db) return fallback;
  // TENANCY (mig 0176): scope to the caller's org. guests.organization_id is
  // backfilled from each guest's earliest booking + stamped by every writer.
  const organizationId = await requireOrgId();
  const rows = await db
    .select()
    .from(guests)
    .where(eq(guests.organizationId, organizationId))
    .orderBy(asc(guests.fullName));
  return rows.map((r) => ({
    source: "db",
    id: r.id,
    fullName: r.fullName,
    email: r.email,
    phone: r.phone,
    nationality: r.nationality,
    preferredLanguage: r.preferredLanguage,
    whatsapp: r.whatsapp,
    status: r.status,
    isVip: r.isVip,
  }));
}

/** How many stays each guest of the company has, and the newest one. Cancelled stays and mere questions do not count. */
export async function guestStays(): Promise<Map<string, { count: number; lastCheckIn: string }>> {
  const db = getDb();
  if (!db) return new Map();
  const organizationId = await requireOrgId();
  const rows = await db
    .select({ guestId: bookings.guestId, count: sql<number>`count(*)::int`, lastCheckIn: sql<string>`max(${bookings.checkIn})::text` })
    .from(bookings)
    .where(and(eq(bookings.organizationId, organizationId), isNotNull(bookings.guestId), notInArray(bookings.status, ["cancelled", "no_show", "inquiry"])))
    .groupBy(bookings.guestId);
  return new Map(rows.map((r) => [r.guestId!, { count: r.count, lastCheckIn: r.lastCheckIn }]));
}

/**
 * Load a single guest for the edit route. TENANCY (mig 0176): scoped to the
 * caller's org so a foreign guest id reads as null (→ notFound()). Returns null
 * when the DB is unconfigured (the /new + edit forms only exist for db rows).
 */
export async function getGuestById(id: string): Promise<GuestRow | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [r] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.organizationId, organizationId)))
    .limit(1);
  if (!r) return null;
  return {
    id: r.id,
    fullName: r.fullName,
    email: r.email,
    phone: r.phone,
    nationality: r.nationality,
    preferredLanguage: r.preferredLanguage,
    whatsapp: r.whatsapp,
    status: r.status,
    isVip: r.isVip,
  };
}
