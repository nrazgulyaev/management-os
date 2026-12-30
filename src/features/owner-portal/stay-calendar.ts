import "server-only";
import { and, eq, gt, gte, inArray, lt, notInArray } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { ownerStayRequests } from "@/lib/db/schema/owner-stays";
import { ownershipShares } from "@/lib/db/schema/ownership";
import { projects, villas } from "@/lib/db/schema/projects";
import { loadOccupancyFacts } from "@/features/availability/occupancy";
import { occupiedRanges, villaNights, type OccupancyReason } from "@/features/availability/villa-availability";
import { calculateAllowanceUsage, getApplicableOwnerStayPolicy } from "@/features/owner-stays/services";
import { getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { maskedGuestLabel } from "@/features/owner-portal/guest-privacy";
import { listVillaPools } from "@/features/villa-pools/queries";
import { baliDate } from "@/lib/stay-dates";
import { addDays, horizon, type CalendarRange, type CalendarVilla } from "./stay-pure";

/** Requests nobody has answered yet. */
export const WAITING = ["requested", "availability_check", "requires_relocation", "pending_admin_approval"];

const CLOSED: Partial<Record<OccupancyReason, string>> = {
  maintenance_block: "Maintenance",
  out_of_order: "Out of order",
  channel_hold: "Booking being checked",
  internal_hold: "Held for a guest",
  turnover: "Cleaning",
};

/**
 * Who sleeps in each of the owner's villas, from the same source that sells the
 * nights, so the owner never sees a free night that is taken. Guests are initials
 * only; reasons of a closure are a kind, never our notes.
 */
export async function getStayCalendar(ownerId: string): Promise<{ today: string; villas: CalendarVilla[] }> {
  const db = requireDb();
  const today = baliDate();
  const from = `${today.slice(0, 7)}-01`;
  const to = horizon(today);
  const organizationId = await getOwnerOrgId(ownerId);
  if (!organizationId) return { today, villas: [] };
  const homes = await db
    .selectDistinct({ id: villas.id, code: villas.unitCode, name: villas.name, projectId: villas.projectId })
    .from(ownershipShares)
    .innerJoin(villas, eq(villas.id, ownershipShares.villaId))
    .innerJoin(projects, and(eq(projects.id, villas.projectId), eq(projects.organizationId, organizationId)))
    .where(and(eq(ownershipShares.ownerId, ownerId), eq(ownershipShares.status, "active")))
    .orderBy(villas.unitCode);
  if (homes.length === 0) return { today, villas: [] };
  const ids = homes.map((v) => v.id);
  const [facts, names, asked, mine, pools] = await Promise.all([
    loadOccupancyFacts(db, ids, from, to),
    db
      .select({ id: bookings.id, code: bookings.bookingCode, guest: guests.fullName })
      .from(bookings)
      .leftJoin(guests, eq(guests.id, bookings.guestId))
      .where(and(inArray(bookings.villaId, ids), lt(bookings.checkIn, to), gt(bookings.checkOut, from))),
    db
      .select({ id: ownerStayRequests.id, villaId: ownerStayRequests.villaId, from: ownerStayRequests.requestedStart, to: ownerStayRequests.requestedEnd })
      .from(ownerStayRequests)
      .where(and(eq(ownerStayRequests.ownerId, ownerId), inArray(ownerStayRequests.villaId, ids), inArray(ownerStayRequests.status, WAITING), gt(ownerStayRequests.requestedEnd, from))),
    db
      .select({ id: ownerStayRequests.id })
      .from(ownerStayRequests)
      .where(and(eq(ownerStayRequests.ownerId, ownerId), gte(ownerStayRequests.requestedEnd, from), notInArray(ownerStayRequests.status, WAITING))),
    listVillaPools(organizationId, ids, today),
  ]);
  const poolOf = new Map(pools.map((p) => [p.villaId, { name: p.poolName, others: p.villas - 1 }]));
  const guest = new Map(names.map((b) => [b.id, maskedGuestLabel(b.guest, b.code)]));
  const own = new Set(mine.map((r) => r.id));
  const year = Number(today.slice(0, 4));

  const out = await Promise.all(
    homes.map(async (v): Promise<CalendarVilla> => {
      const f = facts.get(v.id);
      const ranges: CalendarRange[] = [];
      if (f) {
        const taken = occupiedRanges(f, { now: new Date() });
        for (const r of taken) {
          // The block of a stay repeats the stay itself.
          if (r.source === "block" && r.reason === "owner_stay" && taken.some((s) => s.source === "owner_stay" && s.from === r.from && s.to === r.to)) continue;
          if (r.source === "booking") ranges.push({ from: r.from, to: r.to, kind: "guest", label: guest.get(r.sourceId ?? "") ?? "Guest" });
          else if (r.source === "owner_stay" && own.has(r.sourceId ?? "")) ranges.push({ from: r.from, to: r.to, kind: "mine", label: "Your stay", requestId: r.sourceId ?? undefined });
          else ranges.push({ from: r.from, to: r.to, kind: "closed", label: r.reason === "owner_stay" ? "Owner stay" : (CLOSED[r.reason] ?? "Closed") });
        }
        // Empty nights that cleaning needs between two stays.
        for (const n of villaNights(f, from, to, { now: new Date() })) {
          if (n.reason !== "turnover") continue;
          const last = ranges[ranges.length - 1];
          if (last?.label === CLOSED.turnover && last.to === n.date) last.to = addDays(n.date, 1);
          else ranges.push({ from: n.date, to: addDays(n.date, 1), kind: "closed", label: CLOSED.turnover! });
        }
      }
      for (const r of asked.filter((a) => a.villaId === v.id)) ranges.push({ from: r.from, to: r.to, kind: "asked", label: "Your request", requestId: r.id });
      const policy = await getApplicableOwnerStayPolicy(v.id, v.projectId);
      const scope = policy?.villaId ? v.id : undefined;
      const used = policy ? await Promise.all([year, year + 1, year + 2].map((y) => calculateAllowanceUsage(ownerId, y, scope))) : [0, 0, 0];
      return {
        id: v.id, code: v.code, name: v.name,
        ranges: ranges.sort((a, b) => a.from.localeCompare(b.from)),
        freeNights: policy ? policy.freeNightsPerYear : null,
        used: { [year]: used[0], [year + 1]: used[1], [year + 2]: used[2] },
        canMoveGuests: Boolean(policy?.allowDisplacingGuestBookings && policy.relocationAllowed),
        pool: poolOf.get(v.id) ?? null,
      };
    }),
  );
  return { today, villas: out };
}
