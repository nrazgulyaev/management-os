import "server-only";

import { and, asc, count, eq, gte, inArray, lte, notInArray } from "drizzle-orm";
import { requireOrgId } from "@/features/auth/require-org";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { getDb } from "@/lib/db/client";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { projects, villas } from "@/lib/db/schema/projects";
import { buildWeek, WEEK_DAYS, type Week } from "./week-pure";

/** Arrivals, departures and nights sold for today and the six days after it. */
export async function loadWeek(now = new Date()): Promise<Week> {
  const db = getDb();
  if (!db) throw new Error("database is not configured");
  const organizationId = await requireOrgId();
  const start = baliDate(now);
  const end = addDaysIso(start, WEEK_DAYS - 1);

  const [stays, [total]] = await Promise.all([
    db
      .select({
        id: bookings.id,
        villaId: bookings.villaId,
        villa: villas.unitCode,
        guest: guests.fullName,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        status: bookings.status,
      })
      .from(bookings)
      .innerJoin(villas, eq(villas.id, bookings.villaId))
      .leftJoin(guests, eq(guests.id, bookings.guestId))
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          inArray(bookings.status, ["confirmed", "tentative", "checked_in", "checked_out"]),
          lte(bookings.checkIn, end),
          gte(bookings.checkOut, start),
        ),
      )
      .orderBy(asc(villas.unitCode)),
    db
      .select({ n: count() })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(and(eq(projects.organizationId, organizationId), notInArray(villas.status, ["archived", "out_of_service"]))),
  ]);
  return buildWeek(stays, total?.n ?? 0, start);
}
