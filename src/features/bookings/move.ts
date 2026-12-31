import "server-only";

import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { differenceInCalendarDays } from "date-fns";
import { requireDb } from "@/lib/db/client";
import { bookingPayments } from "@/lib/db/schema/booking-detail";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { revenueLines } from "@/lib/db/schema/finance";
import { operationTasks } from "@/lib/db/schema/operations";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { askPlatformsNow } from "@/features/integrations/calendar-sync/fresh";
import { findVillaConflicts, unavailableMessage, unavailableReason, withVillaLock, type DbExecutor } from "@/features/availability/occupancy";
import { resyncBookingCalendarBlock } from "@/features/availability/services";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { moveLock, platformBookings } from "@/features/calendar/board";
import type { MovePlan, Outcome } from "@/features/calendar/board-types";
import { channelNights } from "@/features/dynamic-pricing/quote-pure";
import { loadVillaPricing } from "@/features/dynamic-pricing/services";
import { followVilla, getSalesType, typeMembers } from "@/features/sales-types/calendar";
import { formatMoneyMinor } from "@/lib/money";

/**
 * Change the villa or the dates of a booking. The only way to do it from the
 * calendar and from "Extend stay": checks the rules, shows the price difference,
 * writes under the villa lock and takes the open tasks along.
 */

export interface MoveTarget {
  villaId: string;
  checkIn: string;
  checkOut: string;
}

type BookingRow = typeof bookings.$inferSelect;

const minorOf = (amount: string) => Math.round(Number(amount) * 100);
const nightsBetween = (a: string, b: string) => differenceInCalendarDays(new Date(b), new Date(a));

async function readBooking(db: DbExecutor, organizationId: string, bookingId: string) {
  const [row] = await db
    .select({ b: bookings, guest: guests.fullName })
    .from(bookings)
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)))
    .limit(1);
  return row;
}

/** Null = the move is allowed as far as the booking itself goes. */
async function refusal(db: DbExecutor, organizationId: string, b: BookingRow, to: MoveTarget): Promise<string | null> {
  const today = baliDate();
  const platform = (await platformBookings(db, organizationId, [b.id])).get(b.id) ?? null;
  const lock = moveLock(b.status, platform, b.salesTypeId);
  if (lock) return lock;
  if (platform) {
    if (to.checkIn !== b.checkIn || to.checkOut !== b.checkOut) return `The dates of a ${platform} booking are changed in ${platform}, and the calendar follows. Here you can choose another villa of the same pool.`;
    if (to.villaId !== b.villaId && !(await inType(db, organizationId, b, to))) return `The guest booked any villa of the pool on ${platform}. Choose another villa of the same pool.`;
  }
  if (to.checkIn >= to.checkOut) return "Check-out must be after check-in.";
  if (nightsBetween(to.checkIn, to.checkOut) > 365) return "A stay can be at most a year.";
  if (b.status === "checked_in") {
    if (to.villaId !== b.villaId || to.checkIn !== b.checkIn) return "The guest is already in the villa. Only the check-out date can change.";
    if (to.checkOut < today) return "The new check-out has already passed.";
  } else if (to.checkIn !== b.checkIn && to.checkIn < today) {
    return "The new check-in has already passed.";
  }
  if (to.villaId === b.villaId && to.checkIn === b.checkIn && to.checkOut === b.checkOut) return "Nothing changes: these are the same dates and villa.";
  return null;
}

async function inType(db: DbExecutor, organizationId: string, b: BookingRow, to: MoveTarget): Promise<boolean> {
  const type = await getSalesType(db, organizationId, b.salesTypeId!);
  return type !== null && (await typeMembers(db, [type])).some((m) => m.villaId === to.villaId && m.from <= to.checkIn && to.checkOut <= m.to);
}

/** Only nights the booking does not hold yet are checked, so a stay can always be shortened. */
async function conflictOf(db: DbExecutor, b: BookingRow, to: MoveTarget): Promise<string | null> {
  const overlaps = to.villaId === b.villaId && to.checkIn < b.checkOut && b.checkIn < to.checkOut;
  const added = overlaps
    ? [
        { from: to.checkIn, to: b.checkIn },
        { from: b.checkOut, to: to.checkOut },
      ].filter((r) => r.from < r.to)
    : [{ from: to.checkIn, to: to.checkOut }];
  for (const range of added) {
    const [conflict] = await findVillaConflicts(db, { villaId: to.villaId, ...range, exclude: { bookingId: b.id } });
    if (conflict) return unavailableMessage(unavailableReason(conflict));
  }
  return null;
}

export async function planMove(organizationId: string, bookingId: string, to: MoveTarget): Promise<Outcome<{ plan: MovePlan }>> {
  const db = requireDb();
  const row = await readBooking(db, organizationId, bookingId);
  if (!row) return { ok: false, error: "Booking not found." };
  const { b } = row;
  const places = await db
    .select({ id: villas.id, name: villas.name, code: villas.unitCode, projectId: villas.projectId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(inArray(villas.id, [...new Set([b.villaId, to.villaId])]), eq(projects.organizationId, organizationId)));
  const oldVilla = places.find((v) => v.id === b.villaId);
  const newVilla = places.find((v) => v.id === to.villaId);
  if (!oldVilla || !newVilla) return { ok: false, error: "Villa not found." };
  const refused = (await refusal(db, organizationId, b, to)) ?? (await conflictOf(db, b, to));
  if (refused) return { ok: false, error: refused };

  const warnings: string[] = [];
  const priceFixed = (await platformBookings(db, organizationId, [b.id])).has(b.id);
  const lo = b.checkIn < to.checkIn ? b.checkIn : to.checkIn;
  const hi = b.checkOut > to.checkOut ? b.checkOut : to.checkOut;
  const [pricing, paid, lines] = await Promise.all([
    loadVillaPricing(places, organizationId, lo, hi),
    db
      .select({ amount: sql<string>`coalesce(sum(${bookingPayments.amount}), 0)::text`, currency: bookingPayments.currency })
      .from(bookingPayments)
      .where(and(eq(bookingPayments.bookingId, b.id), eq(bookingPayments.status, "captured")))
      .groupBy(bookingPayments.currency),
    db.select({ id: revenueLines.id }).from(revenueLines).where(eq(revenueLines.bookingId, b.id)).limit(1),
  ]);
  const nightsOf = (villaId: string, from: string, until: string) => {
    const p = pricing.get(villaId)!;
    if (!p.bundle || p.bundle.ruleSet.currency !== b.currency) return null;
    return channelNights({ from, to: until, today: baliDate(), channelKey: "direct", bundle: p.bundle, settings: p.settings });
  };
  const sum = (n: ReturnType<typeof nightsOf>) =>
    n && n.every((x) => x.priceMinor !== null) ? n.reduce((t, x) => t + Number(x.priceMinor), 0) : null;
  const next = nightsOf(to.villaId, to.checkIn, to.checkOut);
  const oldPrice = sum(nightsOf(b.villaId, b.checkIn, b.checkOut));
  const newPrice = sum(next);
  const total = minorOf(b.grossAmount);
  const suggested = oldPrice === null || newPrice === null ? null : Math.max(0, total + newPrice - oldPrice);

  if (suggested === null && !priceFixed) warnings.push("The price difference cannot be worked out: a villa has no price rules in the currency of the booking. Set the total yourself.");
  if (b.salesTypeId && to.villaId !== b.villaId) warnings.push("The booking will stay in the villa you chose: the system will no longer change it by itself.");
  const nights = nightsBetween(to.checkIn, to.checkOut);
  const settings = pricing.get(to.villaId)!.settings;
  if (to.checkIn !== b.checkIn || to.villaId !== b.villaId) {
    if (next && next[0].minStay > nights) warnings.push(`Shorter than the minimum stay for this arrival (${next[0].minStay} nights).`);
    if (settings[to.checkIn]?.closedToArrival) warnings.push("Arrivals are closed on the new check-in date.");
  }
  if (next?.some((n) => n.closed)) warnings.push("Some of the new nights are closed for sale.");
  const received = paid.find((p) => p.currency === b.currency);
  if (received && Number(received.amount) > 0) warnings.push(`The guest has already paid ${formatMoneyMinor(minorOf(received.amount), b.currency)}. Refunds and extra payments are not made automatically.`);
  if (lines.length > 0) warnings.push("This booking already has lines in the owner's accounts. Check the owner statement after the change.");

  return {
    ok: true,
    plan: {
      bookingId: b.id,
      label: row.guest ?? b.bookingCode,
      currency: b.currency,
      from: { villaId: b.villaId, villa: oldVilla.name ?? oldVilla.code, checkIn: b.checkIn, checkOut: b.checkOut, nights: nightsBetween(b.checkIn, b.checkOut) },
      to: { villaId: to.villaId, villa: newVilla.name ?? newVilla.code, checkIn: to.checkIn, checkOut: to.checkOut, nights },
      totalMinor: total,
      priceFixed,
      priceOldDatesMinor: oldPrice,
      priceNewDatesMinor: newPrice,
      suggestedTotalMinor: suggested,
      warnings,
    },
  };
}

export async function moveBooking(input: {
  organizationId: string;
  actorUserId: string | null;
  bookingId: string;
  to: MoveTarget;
  /** What the person saw. A booking changed since then is not touched. */
  expected: MoveTarget;
  /** New total, or null to keep the price. */
  totalMinor: number | null;
}): Promise<Outcome<{ tasksMoved: number }>> {
  const { organizationId, bookingId, to, expected } = input;
  const db = requireDb();
  const [target] = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, to.villaId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!target) return { ok: false, error: "Villa not found." };

  await askPlatformsNow(to.villaId);
  const result = await withVillaLock([to.villaId, expected.villaId], async (tx) => {
    const row = await readBooking(tx, organizationId, bookingId);
    if (!row) return { error: "Booking not found." };
    const { b } = row;
    if (b.villaId !== expected.villaId || b.checkIn !== expected.checkIn || b.checkOut !== expected.checkOut) {
      return { error: "Someone changed this booking a moment ago. Look at it again before moving it." };
    }
    const refused = (await refusal(tx, organizationId, b, to)) ?? (await conflictOf(tx, b, to));
    if (refused) return { error: refused };

    const totalMinor = (await platformBookings(tx, organizationId, [b.id])).has(b.id) ? null : input.totalMinor;
    const gross = totalMinor === null ? minorOf(b.grossAmount) : totalMinor;
    const net = gross + minorOf(b.cleaningFeeAmount) - minorOf(b.channelFeeAmount) - minorOf(b.paymentFeeAmount);
    const after = {
      villaId: to.villaId,
      checkIn: to.checkIn,
      checkOut: to.checkOut,
      nights: nightsBetween(to.checkIn, to.checkOut),
      ...(totalMinor === null ? {} : { grossAmount: (gross / 100).toFixed(2), netExpectedAmount: (net / 100).toFixed(2) }),
    };
    await tx
      .update(bookings)
      .set({ ...after, ...(b.salesTypeId && to.villaId !== b.villaId ? { villaPinnedAt: new Date() } : {}), updatedAt: new Date() })
      .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)));
    const tasksMoved = await moveTasks(tx, organizationId, b, to);
    if (to.villaId !== b.villaId) await followVilla(tx, organizationId, bookingId, to.villaId);
    await recordAuditEvent(
      {
        organizationId,
        actorUserId: input.actorUserId,
        action: "booking.move",
        entityType: "booking",
        entityId: bookingId,
        before: { villaId: b.villaId, checkIn: b.checkIn, checkOut: b.checkOut, grossAmount: b.grossAmount },
        after,
        metadata: { tasksMoved, currency: b.currency },
      },
      { tx: tx as never },
    );
    return { tasksMoved };
  });
  if ("error" in result) return { ok: false, error: result.error! };
  await resyncBookingCalendarBlock(bookingId);
  return { ok: true, tasksMoved: result.tasksMoved };
}

/** The person takes back their choice of villa: the system may change it again to let other guests in. */
export async function letSystemChooseVilla(input: { organizationId: string; actorUserId: string | null; bookingId: string }): Promise<Outcome> {
  const [row] = await requireDb()
    .update(bookings)
    .set({ villaPinnedAt: null, updatedAt: new Date() })
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.organizationId, input.organizationId), isNotNull(bookings.salesTypeId), isNotNull(bookings.villaPinnedAt)))
    .returning({ id: bookings.id });
  if (!row) return { ok: false, error: "The system already chooses the villa of this booking, or it was booked for this very villa." };
  await recordAuditEvent({ organizationId: input.organizationId, actorUserId: input.actorUserId, action: "booking.villa_unpin", entityType: "booking", entityId: row.id });
  return { ok: true };
}

/** Cleaning and inspection made for the booking follow it; started or finished ones stay. */
export async function moveTasks(tx: DbExecutor, organizationId: string, b: BookingRow, to: MoveTarget): Promise<number> {
  const tasks = await tx
    .select({ id: operationTasks.id, category: operationTasks.category, scheduledFor: operationTasks.scheduledFor, dueAt: operationTasks.dueAt })
    .from(operationTasks)
    .where(
      and(
        eq(operationTasks.bookingId, b.id),
        eq(operationTasks.organizationId, organizationId),
        eq(operationTasks.source, "booking"),
        inArray(operationTasks.status, ["open", "scheduled", "blocked"]),
      ),
    );
  const outDays = nightsBetween(b.checkOut, to.checkOut);
  const inDays = nightsBetween(b.checkIn, to.checkIn);
  // The due time hangs on the arrival or on the departure (booking automation); the nearer one tells which.
  const arrival = Date.parse(`${b.checkIn}T15:00:00Z`);
  const departure = Date.parse(`${b.checkOut}T11:00:00Z`);
  for (const t of tasks) {
    const due = t.dueAt?.getTime();
    const forArrival = t.category === "inspection" || (due !== undefined && Math.abs(due - arrival) < Math.abs(due - departure));
    const dueDays = forArrival ? inDays : outDays;
    await tx
      .update(operationTasks)
      .set({
        villaId: to.villaId,
        scheduledFor: t.scheduledFor && addDaysIso(t.scheduledFor, t.scheduledFor === b.checkOut ? outDays : dueDays),
        dueAt: t.dueAt && new Date(t.dueAt.getTime() + dueDays * 86_400_000),
        updatedAt: new Date(),
      })
      .where(eq(operationTasks.id, t.id));
  }
  return tasks.length;
}
