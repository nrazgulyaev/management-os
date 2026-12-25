import "server-only";

import { inArray, sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import { guestTip } from "./guest-tip-pure";

/** Booking id to its one or two lines. A guest we know nothing about has no entry. `time: false` where the page shows the arrival time itself. */
export async function listGuestTips(organizationId: string, bookingIds: string[], opts: { time?: boolean } = {}): Promise<Record<string, string[]>> {
  const db = getDb();
  if (!db || bookingIds.length === 0) return {};
  const rows = rowsOf<{
    id: string;
    children: number | null;
    language: string | null;
    dietary: string | null;
    mobility: string | null;
    request: string | null;
    arrival_time: string | null;
    past_stays: string;
    last_villa: string | null;
    last_check_out: string | null;
  }>(
    await db.execute(sql`
      SELECT ${bookings.id}::text AS id,
             ${bookings.children} AS children,
             g.preferred_language AS language,
             m.dietary, m.mobility,
             COALESCE(r.special_requests, c.special_requests) AS request,
             COALESCE(
               (SELECT to_char(e.event_at AT TIME ZONE 'Asia/Makassar', 'HH24:MI') FROM booking_stay_events e
                 WHERE e.booking_id = ${bookings.id} AND e.event_type = 'expected_arrival_updated'
                   AND abs((e.event_at AT TIME ZONE 'Asia/Makassar')::date - ${bookings.checkIn}) <= 1
                 ORDER BY e.created_at DESC LIMIT 1),
               r.arrival_time) AS arrival_time,
             COALESCE(past.stays, 0)::text AS past_stays,
             past.last_villa,
             past.last_check_out::text AS last_check_out
        FROM ${bookings}
        LEFT JOIN guests g ON g.id = ${bookings.guestId}
        LEFT JOIN booking_meta m ON m.booking_id = ${bookings.id}
        LEFT JOIN LATERAL (
          SELECT special_requests, arrival_time FROM direct_booking_requests
           WHERE booking_id = ${bookings.id} ORDER BY created_at DESC LIMIT 1
        ) r ON true
        LEFT JOIN LATERAL (
          SELECT special_requests FROM channel_reservations
           WHERE internal_booking_id = ${bookings.id} AND organization_id = ${organizationId} ORDER BY received_at DESC LIMIT 1
        ) c ON true
        LEFT JOIN LATERAL (
          SELECT count(*) AS stays,
                 (array_agg(COALESCE(v.name, v.unit_code) ORDER BY p.check_out DESC))[1] AS last_villa,
                 max(p.check_out) AS last_check_out
            FROM bookings p JOIN villas v ON v.id = p.villa_id
           WHERE p.guest_id = ${bookings.guestId}
             AND p.organization_id = ${organizationId}
             AND p.id <> ${bookings.id}
             AND p.status = 'checked_out'
             AND p.check_out <= ${bookings.checkIn}
        ) past ON true
       WHERE ${bookings.organizationId} = ${organizationId}
         AND ${inArray(bookings.id, bookingIds)}
    `),
  );
  return Object.fromEntries(
    rows
      .map((r) => [
        r.id,
        guestTip({
          pastStays: Number(r.past_stays),
          lastVilla: r.last_villa,
          lastCheckOut: r.last_check_out,
          language: r.language,
          children: r.children ?? 0,
          dietary: r.dietary,
          mobility: r.mobility,
          request: r.request,
          arrivalTime: opts.time === false ? null : r.arrival_time,
        }),
      ] as const)
      .filter(([, lines]) => lines.length > 0),
  );
}
