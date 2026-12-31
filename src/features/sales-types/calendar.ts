import "server-only";

import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { rowsOf } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { operationTasks } from "@/lib/db/schema/operations";
import { villas } from "@/lib/db/schema/projects";
import { villaSalesTypes, villaSalesTypeVillas, type VillaSalesType } from "@/lib/db/schema/sales-types";
import { villaPoolMembers } from "@/lib/db/schema/villa-pools";
import { recordAuditEvent } from "@/features/audit/services";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, occupiedRanges, turnoverBufferNights } from "@/features/availability/villa-availability";
import { placeStay, sellableNights, type Placement, type Span, type TypeCalendar, type TypeVilla } from "./placement";

/**
 * Reads what `placement.ts` needs from the database, and writes down the moves it
 * decided. Whoever promises nights of a type locks all its villas first
 * (`withVillaLock(await typeVillaIds(...))`), then places the stay inside the lock.
 *
 * Tenancy: a type is always read together with its company; its villas belong to it.
 */

/** Stays are looked at this far ahead, so a moved one never lands on a stay we did not load. */
const FAR_NIGHTS = 900;
const NOT_RENTED = ["archived", "out_of_service"];
const FOREVER = "9999-12-31";

export async function getSalesType(db: DbExecutor, organizationId: string, id: string): Promise<VillaSalesType | null> {
  const [row] = await db
    .select()
    .from(villaSalesTypes)
    .where(and(eq(villaSalesTypes.id, id), eq(villaSalesTypes.organizationId, organizationId)));
  return row ?? null;
}

export async function activeSalesTypes(db: DbExecutor, organizationId: string): Promise<VillaSalesType[]> {
  return (await listSalesTypes(db, organizationId)).filter((t) => !t.archivedAt);
}

/** Archived ones too: old bookings still say what they were sold as. */
export async function listSalesTypes(db: Pick<DbExecutor, "select">, organizationId: string): Promise<VillaSalesType[]> {
  return db
    .select()
    .from(villaSalesTypes)
    .where(eq(villaSalesTypes.organizationId, organizationId))
    .orderBy(asc(villaSalesTypes.name));
}

export interface TypeMember extends Span {
  salesTypeId: string;
  villaId: string;
  code: string;
  name: string;
}

/** Villas of these types that can be rented, each with the nights it belongs to the type: [from, to). */
export async function typeMembers(db: Pick<DbExecutor, "select">, types: ReadonlyArray<Pick<VillaSalesType, "id" | "villaPoolId">>): Promise<TypeMember[]> {
  const pools = types.flatMap((t) => (t.villaPoolId ? [t.villaPoolId] : []));
  const lists = types.filter((t) => !t.villaPoolId).map((t) => t.id);
  const villa = { villaId: villas.id, code: villas.unitCode, name: villas.name };
  const [pooled, listed] = await Promise.all([
    pools.length === 0
      ? []
      : db
          .select({ ...villa, poolId: villaPoolMembers.poolId, from: villaPoolMembers.fromDate, last: villaPoolMembers.toDate })
          .from(villaPoolMembers)
          .innerJoin(villas, eq(villas.id, villaPoolMembers.villaId))
          .where(and(inArray(villaPoolMembers.poolId, pools), notInArray(villas.status, NOT_RENTED))),
    lists.length === 0
      ? []
      : db
          .select({ ...villa, salesTypeId: villaSalesTypeVillas.salesTypeId })
          .from(villaSalesTypeVillas)
          .innerJoin(villas, eq(villas.id, villaSalesTypeVillas.villaId))
          .where(and(inArray(villaSalesTypeVillas.salesTypeId, lists), notInArray(villas.status, NOT_RENTED))),
  ]);
  const natural = new Intl.Collator("en", { numeric: true });
  return [
    ...pooled.flatMap((m) =>
      types
        .filter((t) => t.villaPoolId === m.poolId)
        .map((t) => ({ salesTypeId: t.id, villaId: m.villaId, code: m.code, name: m.name ?? m.code, from: m.from, to: m.last ? addDaysIso(m.last, 1) : FOREVER })),
    ),
    ...listed.map((m) => ({ salesTypeId: m.salesTypeId, villaId: m.villaId, code: m.code, name: m.name ?? m.code, from: "2000-01-01", to: FOREVER })),
  ].sort((a, b) => natural.compare(a.code, b.code));
}

export async function typeVillaIds(db: DbExecutor, type: Pick<VillaSalesType, "id" | "villaPoolId">): Promise<string[]> {
  return [...new Set((await typeMembers(db, [type])).map((m) => m.villaId))];
}

/** Active types that these villas are in, on whatever dates. */
export async function typesOfVillas(db: DbExecutor, villaIds: string[]): Promise<string[]> {
  if (villaIds.length === 0) return [];
  const ids = sql.join(villaIds.map((id) => sql`${id}::uuid`), sql`, `);
  return rowsOf<{ id: string }>(
    await db.execute(sql`
      select t.id from villa_sales_types t
       where t.archived_at is null
         and (exists (select 1 from villa_sales_type_villas v where t.villa_pool_id is null and v.sales_type_id = t.id and v.villa_id in (${ids}))
           or exists (select 1 from villa_pool_members m where m.pool_id = t.villa_pool_id and m.villa_id in (${ids})))`),
  ).map((r) => r.id);
}

/**
 * Of the bookings sold as this type, those that may still change villa: far enough
 * from arrival, not put into a villa by a person, no door code, nothing in the
 * accounts yet, and no question open about their dates.
 */
async function movableBookings(
  db: DbExecutor,
  type: VillaSalesType,
  today: string,
  only?: { bookingId: string; channelReservationId: string | null },
): Promise<Set<string>> {
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`
      select b.id from bookings b
       where b.sales_type_id = ${type.id} and b.organization_id = ${type.organizationId}
         and b.villa_pinned_at is null and b.status in ('confirmed', 'tentative')
         and b.check_in > ${addDaysIso(today, type.settleDays)}::date
         and not exists (select 1 from smart_lock_access_codes c where c.booking_id = b.id and c.status = 'active')
         and not exists (select 1 from revenue_lines r where r.booking_id = b.id and r.status not in ('voided', 'reversed'))
         and not exists (select 1 from channel_reservations r where r.internal_booking_id = b.id and r.conflict_pending
                            ${only?.channelReservationId ? sql`and r.id <> ${only.channelReservationId}` : sql``})
         ${only ? sql`and b.id = ${only.bookingId}` : sql``}`),
  );
  return new Set(rows.map((r) => r.id));
}

/** May the system give this booking another villa of the type? A change of its own dates is not a question about them. */
export async function mayChangeVilla(db: DbExecutor, type: VillaSalesType, bookingId: string, channelReservationId: string | null): Promise<boolean> {
  return (await movableBookings(db, type, baliDate(), { bookingId, channelReservationId })).size > 0;
}

export interface LoadedType {
  calendar: TypeCalendar;
  /** Sold on a platform, no villa yet: a person decides. */
  promised: Span[];
}

export async function loadTypeCalendar(
  db: DbExecutor,
  type: VillaSalesType,
  opts: {
    /** The booking being placed must not stand in its own way. */
    exclude?: { bookingId?: string; channelReservationId?: string };
    /** Only these: the villas the caller has locked. */
    villaIds?: string[];
  } = {},
): Promise<LoadedType> {
  const today = baliDate();
  const members = (await typeMembers(db, [type])).filter((m) => !opts.villaIds || opts.villaIds.includes(m.villaId));
  const ids = [...new Set(members.map((m) => m.villaId))];
  const until = addDaysIso(today, FAR_NIGHTS);
  const [facts, movable, closed, promised] = await Promise.all([
    loadOccupancyFacts(db, ids, today, until),
    movableBookings(db, type, today),
    ids.length === 0
      ? []
      : db
          .execute(sql`
            select villa_id, stay_date::text as date from villa_rate_overrides
             where closed and stay_date >= ${today}::date and villa_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`)
          .then((r) => rowsOf<{ villa_id: string; date: string }>(r)),
    db
      .execute(sql`
        select r.id, r.check_in::text as "from", r.check_out::text as "to"
          from channel_reservations r join channel_connections c on c.id = r.channel_connection_id
         where c.sales_type_id = ${type.id} and r.conflict_pending and r.check_out > ${today}::date`)
      .then((r) => rowsOf<Span & { id: string }>(r)),
  ]);
  const now = new Date();
  let buffer = 0;
  const list = ids.map((id): TypeVilla => {
    const f = facts.get(id)!;
    buffer = Math.max(buffer, turnoverBufferNights(f.turnover));
    const ranges = occupiedRanges(f, { now, exclude: opts.exclude });
    const mine = members.filter((m) => m.villaId === id).sort((a, b) => (a.from < b.from ? -1 : 1));
    // Nights outside its time in the type are not for sale here.
    const outside: Span[] = [];
    let at = "2000-01-01";
    for (const m of mine) {
      if (at < m.from) outside.push({ from: at, to: m.from });
      at = m.to;
    }
    if (at < FOREVER) outside.push({ from: at, to: FOREVER });
    const canMove = (r: (typeof ranges)[number]) => r.source === "booking" && movable.has(r.sourceId!);
    return {
      id,
      movable: ranges.filter(canMove).map((r) => ({ id: r.sourceId!, from: r.from, to: r.to })),
      fixed: [
        ...ranges.filter((r) => !canMove(r)).map((r) => ({ from: r.from, to: r.to, stay: r.source !== "block" })),
        ...outside.map((o) => ({ ...o, stay: false })),
      ],
      closed: closed.filter((c) => c.villa_id === id).map((c) => ({ from: c.date, to: addDaysIso(c.date, 1) })),
    };
  });
  return {
    calendar: { villas: list, buffer, today },
    promised: promised.filter((p) => p.id !== opts.exclude?.channelReservationId).map(({ from, to }) => ({ from, to })),
  };
}

/** What a platform may sell of the type on each night of [from, to). */
export async function typeNights(db: DbExecutor, type: VillaSalesType, range: Span): Promise<Array<{ date: string; units: number }>> {
  const { calendar, promised } = await loadTypeCalendar(db, type);
  return sellableNights(calendar, range, promised);
}

/**
 * Find the villa for a stay and make room for it. Inside the lock of all villas of
 * the type. The caller writes the stay itself, then calls `afterMoves` once the
 * transaction is through.
 */
export async function placeInType(
  tx: DbExecutor,
  type: VillaSalesType,
  input: Span & {
    lockedVillaIds: string[];
    bookingId?: string;
    channelReservationId?: string;
    current?: { villaId: string } & Span;
    actorUserId?: string | null;
  },
): Promise<{ villaId: string; movedBookingIds: string[] } | null> {
  const { calendar } = await loadTypeCalendar(tx, type, {
    villaIds: input.lockedVillaIds,
    exclude: { bookingId: input.bookingId, channelReservationId: input.channelReservationId },
  });
  const placement = placeStay(calendar, input);
  if (!placement) return null;
  await writeMoves(tx, type, placement, input.actorUserId ?? null);
  return { villaId: placement.villaId, movedBookingIds: placement.moves.map((m) => m.id) };
}

/** Can the type take this stay, if other bookings may change villa? Reads only. */
export async function fitsInType(db: DbExecutor, type: VillaSalesType, stay: Span): Promise<boolean> {
  return placeStay((await loadTypeCalendar(db, type)).calendar, stay) !== null;
}

/** The same choice among villas that are not sold as a type: nobody is moved. */
export async function bestVilla(db: DbExecutor, villaIds: string[], stay: Span): Promise<string | null> {
  const today = baliDate();
  const facts = await loadOccupancyFacts(db, villaIds, today < stay.from ? today : stay.from, addDaysIso(stay.to, FAR_NIGHTS));
  let buffer = 0;
  const list = villaIds.map((id): TypeVilla => {
    const f = facts.get(id)!;
    buffer = Math.max(buffer, turnoverBufferNights(f.turnover));
    const fixed = occupiedRanges(f, { now: new Date() }).map((r) => ({ from: r.from, to: r.to, stay: r.source !== "block" }));
    return { id, fixed, movable: [], closed: [] };
  });
  return placeStay({ villas: list, buffer, today }, stay)?.villaId ?? null;
}

async function writeMoves(tx: DbExecutor, type: VillaSalesType, placement: Placement, actorUserId: string | null): Promise<void> {
  for (const m of placement.moves) {
    await tx
      .update(bookings)
      .set({ villaId: m.toVillaId, updatedAt: new Date() })
      .where(and(eq(bookings.id, m.id), eq(bookings.villaId, m.fromVillaId), eq(bookings.organizationId, type.organizationId)));
    await followVilla(tx, type.organizationId, m.id, m.toVillaId);
    await recordAuditEvent(
      {
        organizationId: type.organizationId,
        actorUserId,
        action: "booking.villa_reassigned",
        entityType: "booking",
        entityId: m.id,
        before: { villaId: m.fromVillaId },
        after: { villaId: m.toVillaId },
        metadata: { salesTypeId: type.id, reason: "Made room for another stay of the same type" },
      },
      { tx: tx as never },
    );
  }
}

/** What hangs on a booking and names its villa follows the guest: planned work, letters and orders still open. */
export async function followVilla(tx: DbExecutor, organizationId: string, bookingId: string, villaId: string): Promise<void> {
  await tx
    .update(operationTasks)
    .set({ villaId, updatedAt: new Date() })
    .where(
      and(
        eq(operationTasks.bookingId, bookingId),
        eq(operationTasks.organizationId, organizationId),
        eq(operationTasks.source, "booking"),
        inArray(operationTasks.status, ["open", "scheduled", "blocked"]),
      ),
    );
  await tx.execute(sql`update conversation_threads set villa_id = ${villaId} where booking_id = ${bookingId} and villa_id is not null`);
  await tx.execute(sql`update service_requests set villa_id = ${villaId} where booking_id = ${bookingId} and villa_id is not null and status not in ('completed', 'cancelled')`);
  await tx.execute(sql`update guest_service_orders set villa_id = ${villaId} where booking_id = ${bookingId} and villa_id is not null and status not in ('fulfilled', 'cancelled', 'rejected')`);
  await tx.execute(sql`update checkin_checkout_requests set villa_id = ${villaId} where booking_id = ${bookingId} and villa_id is not null`);
}

/** The calendar copies of moved bookings. After the transaction: it reads what was saved. */
export async function afterMoves(bookingIds: string[]): Promise<void> {
  // Loaded late: the calendar services read occupancy, which this file reads too.
  const { resyncBookingCalendarBlock } = await import("@/features/availability/services");
  for (const id of bookingIds) await resyncBookingCalendarBlock(id);
}
