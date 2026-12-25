"use server";

/** Public actions of a group trip: no session. The link gives reading, the cookie of a joined person gives writing. */

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookingTripComments, bookingTripLikes, bookingTripMembers, bookingTrips, bookingTripVillas, type BookingTrip, type BookingTripMember } from "@/lib/db/schema/booking-trips";
import { baliDate } from "@/features/availability/villa-availability";
import { checkAndRecordRateLimit } from "@/features/direct-booking/services";
import { generateHoldToken, hashHoldToken, hashPublicIp } from "@/features/direct-booking/token";
import { stayProblem } from "./pure";
import { getPublicSite, siteLang, type PublicSite } from "./services";
import { cleanComment, cleanLine, TRIP_LIMITS, tripEndsAt } from "./trips-pure";
import type { TripProblem } from "./trip-text";
import { currentMember, findTrip, LAST_TRIP_COOKIE, memberCookie, tripPath } from "./trips";

/** `text` gives back what was typed, so a refusal never loses it. `at` tells two equal answers apart. */
export type TripState = { ok: true; at: number } | { ok: false; problem: TripProblem; at: number; text?: string } | null;
const yes = (): TripState => ({ ok: true, at: Date.now() });
const no = (problem: TripProblem, text?: string): TripState => ({ ok: false, problem, at: Date.now(), text });

const field = (f: FormData, key: string) => String(f.get(key) ?? "").slice(0, 5000);

/** Friends in one villa share an address, so the limit for writing is generous. */
async function allowed(kind: "new" | "write"): Promise<boolean> {
  const h = await headers();
  const ip = hashPublicIp(h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")) ?? "anonymous";
  const limit = kind === "new" ? { maxHolds: 10, windowMinutes: 60, blockMinutes: 10 } : { maxHolds: 150, windowMinutes: 10, blockMinutes: 5 };
  return (await checkAndRecordRateLimit({ ipHash: `trip-${kind}:${ip}`, ...limit })).allowed;
}

async function remember(site: PublicSite, name: string, value: string) {
  (await cookies()).set(name, value, { path: `/book/${site.slug}`, maxAge: 60 * 60 * 24 * 210, sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
}

/** Dates and guests from a form. No dates is fine; wrong dates are not. */
function stayOf(f: FormData): { checkIn: string | null; checkOut: string | null; guests: number } | null {
  const guests = Math.min(50, Math.max(1, Math.trunc(Number(field(f, "guests"))) || 2));
  const checkIn = field(f, "in");
  const checkOut = field(f, "out");
  if (!checkIn && !checkOut) return { checkIn: null, checkOut: null, guests };
  return stayProblem(checkIn, checkOut, baliDate()) ? null : { checkIn, checkOut, guests };
}

/** Starts a trip with the villa the person came from. */
export async function startTripAction(_: TripState, f: FormData): Promise<TripState> {
  const site = await getPublicSite(field(f, "slug"));
  if (!site) return no("gone");
  const name = cleanLine(f.get("name"), TRIP_LIMITS.name);
  if (!name) return no("name");
  const stay = stayOf(f);
  if (!stay) return no("dates");
  if (!(await allowed("new"))) return no("slow");
  const villaId = field(f, "villaId");
  const lang = siteLang(site, f.get("lang"));
  const token = generateHoldToken();
  const secret = generateHoldToken();
  const tripId = await requireDb().transaction(async (tx) => {
    const [trip] = await tx
      .insert(bookingTrips)
      .values({ organizationId: site.organizationId, tokenHash: hashHoldToken(token), title: cleanLine(f.get("title"), TRIP_LIMITS.title) || site.title.slice(0, TRIP_LIMITS.title), ...stay, expiresAt: tripEndsAt(new Date(), stay.checkOut) })
      .returning({ id: bookingTrips.id });
    const [owner] = await tx.insert(bookingTripMembers).values({ tripId: trip.id, name, secretHash: hashHoldToken(secret), isOwner: true }).returning({ id: bookingTripMembers.id });
    if (site.villaIds.includes(villaId)) await tx.insert(bookingTripVillas).values({ tripId: trip.id, villaId, addedBy: owner.id });
    return trip.id;
  });
  await remember(site, memberCookie(tripId), secret);
  await remember(site, LAST_TRIP_COOKIE, token);
  redirect(`${tripPath(site.slug, token)}?lang=${lang}`);
}

export async function joinTripAction(_: TripState, f: FormData): Promise<TripState> {
  const site = await getPublicSite(field(f, "slug"));
  const token = field(f, "token");
  const trip = site ? await findTrip(site.organizationId, token) : null;
  if (!site || !trip) return no("gone");
  const name = cleanLine(f.get("name"), TRIP_LIMITS.name);
  if (!name) return no("name");
  if (await currentMember(trip.id)) return yes();
  if (!(await allowed("write"))) return no("slow");
  const secret = generateHoldToken();
  const joined = await requireDb().transaction(async (tx) => {
    if (!(await touch(tx, trip.id))) return "gone" as const;
    const people = await tx.select({ name: bookingTripMembers.name }).from(bookingTripMembers).where(eq(bookingTripMembers.tripId, trip.id));
    if (people.length >= TRIP_LIMITS.members) return "full" as const;
    // Two people under one name could speak for each other.
    if (people.some((p) => p.name.toLowerCase() === name.toLowerCase())) return "taken" as const;
    await tx.insert(bookingTripMembers).values({ tripId: trip.id, name, secretHash: hashHoldToken(secret) });
    return null;
  });
  if (joined) return no(joined, name);
  await remember(site, memberCookie(trip.id), secret);
  await remember(site, LAST_TRIP_COOKIE, token);
  revalidatePath(tripPath(site.slug, token));
  return yes();
}

type Tx = Parameters<Parameters<ReturnType<typeof requireDb>["transaction"]>[0]>[0];

/** Locks the trip, so limits are counted one writer at a time, and moves its clock. */
async function touch(tx: Tx, tripId: string): Promise<boolean> {
  const rows = await tx.update(bookingTrips).set({ updatedAt: sql`clock_timestamp()` }).where(eq(bookingTrips.id, tripId)).returning({ id: bookingTrips.id });
  return rows.length === 1;
}

/** Runs a change on behalf of a joined person, or says why not. */
async function asMember(f: FormData, change: (tx: Tx, who: { site: PublicSite; trip: BookingTrip; me: BookingTripMember }) => Promise<TripProblem | null>, text?: string): Promise<TripState> {
  const site = await getPublicSite(field(f, "slug"));
  const token = field(f, "token");
  const trip = site ? await findTrip(site.organizationId, token) : null;
  if (!site || !trip) return no("gone", text);
  const me = await currentMember(trip.id);
  if (!me) return no("join", text);
  if (!(await allowed("write"))) return no("slow", text);
  const problem = await requireDb().transaction(async (tx) => ((await touch(tx, trip.id)) ? change(tx, { site, trip, me }) : ("gone" as const)));
  revalidatePath(tripPath(site.slug, token));
  return problem ? no(problem, text) : yes();
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function inTrip(tx: Tx, tripId: string, villaId: string): Promise<{ addedBy: string | null } | null> {
  if (!UUID.test(villaId)) return null;
  const [row] = await tx.select({ addedBy: bookingTripVillas.addedBy }).from(bookingTripVillas).where(and(eq(bookingTripVillas.tripId, tripId), eq(bookingTripVillas.villaId, villaId)));
  return row ?? null;
}

/** From a villa page: puts the villa into the trip and opens it. */
export async function addVillaAction(_: TripState, f: FormData): Promise<TripState> {
  const villaId = field(f, "villaId");
  const result = await asMember(f, async (tx, { site, trip, me }) => {
    if (!site.villaIds.includes(villaId)) return "gone";
    const have = await tx.select({ id: bookingTripVillas.villaId }).from(bookingTripVillas).where(eq(bookingTripVillas.tripId, trip.id));
    if (have.some((v) => v.id === villaId)) return null;
    if (have.length >= TRIP_LIMITS.villas) return "full_villas";
    await tx.insert(bookingTripVillas).values({ tripId: trip.id, villaId, addedBy: me.id });
    return null;
  });
  if (!result?.ok) return result;
  redirect(`${tripPath(field(f, "slug"), field(f, "token"))}?lang=${encodeURIComponent(field(f, "lang"))}`);
}

/** The person who added a villa, or the one who started the trip. Its likes and comments go too. */
export async function removeVillaAction(_: TripState, f: FormData): Promise<TripState> {
  const villaId = field(f, "villaId");
  return asMember(f, async (tx, { trip, me }) => {
    const row = await inTrip(tx, trip.id, villaId);
    if (!row) return null;
    if (!me.isOwner && row.addedBy !== me.id) return "not_yours";
    await tx.delete(bookingTripVillas).where(and(eq(bookingTripVillas.tripId, trip.id), eq(bookingTripVillas.villaId, villaId)));
    return null;
  });
}

/** `like` says what the person wants to end up with, so a double tap is harmless. */
export async function likeVillaAction(_: TripState, f: FormData): Promise<TripState> {
  const villaId = field(f, "villaId");
  return asMember(f, async (tx, { trip, me }) => {
    if (!(await inTrip(tx, trip.id, villaId))) return "gone";
    if (field(f, "like") === "1") await tx.insert(bookingTripLikes).values({ tripId: trip.id, villaId, memberId: me.id }).onConflictDoNothing();
    else await tx.delete(bookingTripLikes).where(and(eq(bookingTripLikes.tripId, trip.id), eq(bookingTripLikes.villaId, villaId), eq(bookingTripLikes.memberId, me.id)));
    return null;
  });
}

export async function commentAction(_: TripState, f: FormData): Promise<TripState> {
  const typed = field(f, "body");
  const body = cleanComment(typed);
  if (!body) return no("empty");
  const villaId = field(f, "villaId") || null;
  return asMember(
    f,
    async (tx, { trip, me }) => {
      if (villaId && !(await inTrip(tx, trip.id, villaId))) return "gone";
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(bookingTripComments).where(eq(bookingTripComments.tripId, trip.id));
      if (n >= TRIP_LIMITS.comments) return "full_comments";
      await tx.insert(bookingTripComments).values({ tripId: trip.id, villaId, memberId: me.id, body });
      return null;
    },
    typed,
  );
}

/** Your own comment, or any comment for the one who started the trip. */
export async function deleteCommentAction(_: TripState, f: FormData): Promise<TripState> {
  const id = field(f, "commentId");
  if (!UUID.test(id)) return no("gone");
  return asMember(f, async (tx, { trip, me }) => {
    const [row] = await tx.select({ by: bookingTripComments.memberId }).from(bookingTripComments).where(and(eq(bookingTripComments.id, id), eq(bookingTripComments.tripId, trip.id)));
    if (!row) return null;
    if (!me.isOwner && row.by !== me.id) return "not_yours";
    await tx.delete(bookingTripComments).where(and(eq(bookingTripComments.id, id), eq(bookingTripComments.tripId, trip.id)));
    return null;
  });
}

export async function changeStayAction(_: TripState, f: FormData): Promise<TripState> {
  const stay = stayOf(f);
  if (!stay) return no("dates");
  return asMember(f, async (tx, { trip }) => {
    await tx.update(bookingTrips).set({ ...stay, expiresAt: tripEndsAt(trip.createdAt, stay.checkOut) }).where(eq(bookingTrips.id, trip.id));
    return null;
  });
}

export async function deleteTripAction(_: TripState, f: FormData): Promise<TripState> {
  const result = await asMember(f, async (tx, { trip, me }) => {
    if (!me.isOwner) return "not_yours";
    await tx.delete(bookingTrips).where(eq(bookingTrips.id, trip.id));
    return null;
  });
  if (!result?.ok) return result;
  redirect(`/book/${encodeURIComponent(field(f, "slug"))}?lang=${encodeURIComponent(field(f, "lang"))}`);
}
