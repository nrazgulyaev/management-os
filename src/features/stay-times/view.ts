import "server-only";

import { sql } from "drizzle-orm";
import type { StayTimeVM } from "@/components/stay-times/stay-time";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { getDb, rowsOf } from "@/lib/db/client";
import { loadStayTimes } from "./store";
import { timeLine, whyNotAsk, type Side } from "./stay-times-pure";

export interface StayToShow {
  id: string;
  side: Side;
  /** The day the guest arrives or leaves. */
  date: string;
  /** False = only shown when known, for example on another day or before the booking is confirmed. */
  mayAsk: boolean;
}

/** Booking id to the line on the screen; stays with nothing to show or ask are left out. */
export async function stayTimeViews(organizationId: string, stays: StayToShow[]): Promise<Record<string, StayTimeVM>> {
  if (stays.length === 0) return {};
  const [times, access] = await Promise.all([loadStayTimes(organizationId, stays.map((s) => s.id)), inboxAccess()]);
  const writes = access.write.includes("thread");
  const now = new Date();
  const out: Record<string, StayTimeVM> = {};
  for (const s of stays) {
    const t = times[s.id];
    if (!t) continue;
    const line = timeLine(s.side, s.date, t);
    const canAsk = s.mayAsk && writes && t.canWrite && whyNotAsk(s.side, t[s.side], now) === null;
    if (!line && !canAsk) continue;
    // The words come from a private conversation: only for those who may open it.
    out[s.id] = { side: s.side, text: line?.text ?? null, words: writes ? t[s.side].words : null, outside: line?.outside ?? false, known: line?.known ?? false, canAsk };
  }
  return out;
}

/** Bookings with a car somebody still has to arrange or drive. */
export async function openCars(organizationId: string, bookingIds: string[]): Promise<Set<string>> {
  const db = getDb();
  if (!db || bookingIds.length === 0) return new Set();
  const ids = sql.join(bookingIds.map((i) => sql`${i}::uuid`), sql`, `);
  return new Set(
    rowsOf<{ id: string }>(
      await db.execute(sql`
        select distinct r.booking_id::text as id from service_requests r join bookings b on b.id = r.booking_id
         where b.organization_id = ${organizationId} and b.id in (${ids}) and r.request_type = 'transfer' and r.status not in ('completed', 'cancelled')`),
    ).map((r) => r.id),
  );
}
