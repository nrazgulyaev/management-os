import "server-only";

import { sql } from "drizzle-orm";
import { bookings } from "@/lib/db/schema/bookings";
import { guestAiConciergeSessions } from "@/lib/db/schema/guest-ai-concierge";

/**
 * A concierge session belongs to its own org or, for rows written before the
 * stamp existed (NULL), to the org that owns its booking. A bare
 * `organization_id IS NULL` must never match: that showed it to everyone.
 */
export function sessionOwnedByOrg(organizationId: string) {
  const s = guestAiConciergeSessions;
  return sql`(${s.organizationId} = ${organizationId} or (${s.organizationId} is null and exists (
    select 1 from ${bookings}
     where ${bookings.id} = ${s.bookingId} and ${bookings.organizationId} = ${organizationId})))`;
}
