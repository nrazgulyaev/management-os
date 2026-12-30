import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";

/**
 * A short word that changes whenever something on the calendar changes: stays,
 * holds (also when one runs out), blocks, owner stays, platform conflicts, prices
 * by hand. One cheap query, so open calendars can ask for it every few seconds.
 */
export async function calendarStamp(organizationId: string): Promise<string> {
  const from = addDaysIso(baliDate(), -30);
  const [row] = rowsOf<{ stamp: string }>(
    await requireDb().execute(sql`
      with v as (
        select v.id from villas v join projects p on p.id = v.project_id where p.organization_id = ${organizationId}
      ), parts as (
        select hashtextextended(concat_ws('|', 'b', b.id, b.villa_id, b.check_in, b.check_out, b.status, b.guest_id, b.channel_id, b.gross_amount), 0) as h
          from bookings b where b.organization_id = ${organizationId} and b.check_out >= ${from}::date
        union all
        select hashtextextended(concat_ws('|', 'h', h.id, h.check_in, h.check_out), 0)
          from direct_booking_holds h where h.villa_id in (select id from v) and h.status = 'active' and h.expires_at > now()
        union all
        select hashtextextended(concat_ws('|', 'c', c.id, c.villa_id, c.starts_at, c.ends_at, c.title, c.block_type), 0)
          from villa_calendar_blocks c where c.villa_id in (select id from v) and c.status = 'active' and c.ends_at >= ${from}::date
        union all
        select hashtextextended(concat_ws('|', 'o', o.id, o.requested_start, o.requested_end, o.status), 0)
          from owner_stay_requests o where o.villa_id in (select id from v) and o.requested_end >= ${from}::date
        union all
        select hashtextextended(concat_ws('|', 'r', r.id, r.check_in, r.check_out), 0)
          from channel_reservations r where r.organization_id = ${organizationId} and r.conflict_pending
        union all
        select hashtextextended(concat_ws('|', 'p', count(*), max(x.updated_at)), 0)
          from villa_rate_overrides x where x.villa_id in (select id from v)
      )
      select count(*) || ':' || coalesce(sum(h), 0) as stamp from parts`),
  );
  return row.stamp;
}
