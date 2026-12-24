import "server-only";

/**
 * A group chooses a villa together: a secret link, names, likes, comments.
 * No accounts. Whoever has the link reads; to write, a person joins by name and
 * their device keeps a secret in a cookie. Every read starts from the link and
 * is bound to the company of the site.
 */

import { cache } from "react";
import { cookies } from "next/headers";
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  bookingTripComments,
  bookingTripLikes,
  bookingTripMembers,
  bookingTrips,
  bookingTripVillas,
  type BookingTrip,
  type BookingTripMember,
} from "@/lib/db/schema/booking-trips";
import { hashHoldToken } from "@/features/direct-booking/token";

export const tripPath = (slug: string, token: string) => `/book/${slug}/together/${token}`;

/** Holds the link of the trip this device used last, so a villa page can offer to add to it. */
export const LAST_TRIP_COOKIE = "trip";
export const memberCookie = (tripId: string) => `trip_${tripId.replaceAll("-", "")}`;

export const findTrip = cache(async (organizationId: string, token: string): Promise<BookingTrip | null> => {
  const db = getDb();
  if (!db || !/^[\w-]{43}$/.test(token)) return null;
  const [trip] = await db
    .select()
    .from(bookingTrips)
    .where(and(eq(bookingTrips.organizationId, organizationId), eq(bookingTrips.tokenHash, hashHoldToken(token)), gt(bookingTrips.expiresAt, sql`now()`)))
    .limit(1);
  return trip ?? null;
});

/** The person on this device, if they joined this trip. */
export async function currentMember(tripId: string): Promise<BookingTripMember | null> {
  const db = getDb();
  const secret = (await cookies()).get(memberCookie(tripId))?.value;
  if (!db || !secret) return null;
  const [member] = await db
    .select()
    .from(bookingTripMembers)
    .where(and(eq(bookingTripMembers.tripId, tripId), eq(bookingTripMembers.secretHash, hashHoldToken(secret))))
    .limit(1);
  return member ?? null;
}

/** The trip this device used last on this site, if the person can still write in it. */
export async function lastTrip(organizationId: string): Promise<{ trip: BookingTrip; token: string } | null> {
  const token = (await cookies()).get(LAST_TRIP_COOKIE)?.value;
  const trip = token ? await findTrip(organizationId, token) : null;
  return trip && (await currentMember(trip.id)) ? { trip, token: token! } : null;
}

export async function loadTripBoard(tripId: string) {
  const db = getDb();
  if (!db) return { members: [], villas: [], likes: [], comments: [] };
  const [members, villas, likes, comments] = await Promise.all([
    db
      .select({ id: bookingTripMembers.id, name: bookingTripMembers.name })
      .from(bookingTripMembers)
      .where(eq(bookingTripMembers.tripId, tripId))
      .orderBy(asc(bookingTripMembers.createdAt)),
    db.select().from(bookingTripVillas).where(eq(bookingTripVillas.tripId, tripId)).orderBy(asc(bookingTripVillas.createdAt)),
    db.select().from(bookingTripLikes).where(eq(bookingTripLikes.tripId, tripId)),
    db.select().from(bookingTripComments).where(eq(bookingTripComments.tripId, tripId)).orderBy(asc(bookingTripComments.createdAt)),
  ]);
  return { members, villas, likes, comments };
}

/** Changes whenever anything in the trip does. Says nothing about what is in it. */
export async function tripPulse(token: string): Promise<string | null> {
  const db = getDb();
  if (!db || !/^[\w-]{43}$/.test(token)) return null;
  const [row] = await db
    .select({ at: bookingTrips.updatedAt })
    .from(bookingTrips)
    .where(and(eq(bookingTrips.tokenHash, hashHoldToken(token)), gt(bookingTrips.expiresAt, sql`now()`)))
    .limit(1);
  return row ? row.at.toISOString() : null;
}

/** Nightly: a trip past its date goes with its people and comments. */
export async function purgeEndedTrips(organizationId: string): Promise<void> {
  await getDb()
    ?.delete(bookingTrips)
    .where(and(eq(bookingTrips.organizationId, organizationId), lt(bookingTrips.expiresAt, sql`now()`)));
}
