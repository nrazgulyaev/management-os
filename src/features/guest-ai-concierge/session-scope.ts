import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { bookings } from "@/lib/db/schema/bookings";
import {
  guestAiConciergeSessions,
  guestAiHandoffs,
} from "@/lib/db/schema/guest-ai-concierge";
import {
  orgOfHandoff,
  orgOfStayToken,
  ownedRow,
  type Ref,
} from "@/lib/tenancy/row-owner";

/** A handoff without a stamp belongs to the org of the stay link it came in on. */
export const handoffOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    guestAiHandoffs.organizationId,
    organizationId,
    orgOfStayToken(guestAiHandoffs.guestStayTokenId),
  );

/** Replies, attachments and read receipts hang off a handoff. */
export const handoffChildOwnedByOrg = (
  organizationColumn: Ref,
  handoffIdColumn: Ref,
  organizationId: string,
): SQL => ownedRow(organizationColumn, organizationId, orgOfHandoff(handoffIdColumn));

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
