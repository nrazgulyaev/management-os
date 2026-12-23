import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";

/**
 * A person who took a concierge chat over has it until they hand it back: the AI
 * stays silent. The mark lives on the open handoff, so resolving it ends it too.
 */

export const TAKEOVER_SUMMARY = "Conversation taken over by staff.";

const open = (sessionId: string) => sql`guest_ai_concierge_session_id = ${sessionId} and status not in ('resolved', 'cancelled')`;
/** Takeovers from before the mark are known by their summary. */
const takeover = sql`(safety_flags ->> 'takeover' = 'true' or guest_summary = ${TAKEOVER_SUMMARY})`;
const flags = sql`case when jsonb_typeof(safety_flags) = 'object' then safety_flags else '{}'::jsonb end`;

export async function isTakenOver(sessionId: string): Promise<boolean> {
  return rowsOf(await requireDb().execute(sql`select 1 from guest_ai_handoffs where ${open(sessionId)} and ${takeover} limit 1`)).length > 0;
}

/** Mark the handoffs already open. False = there is none, the caller creates one. */
export async function markTakenOver(sessionId: string): Promise<boolean> {
  const rows = rowsOf(
    await requireDb().execute(sql`
      update guest_ai_handoffs
         set safety_flags = ${flags} || '{"takeover": true}'::jsonb,
             status = case when status = 'created' then 'acknowledged' else status end
       where ${open(sessionId)}
      returning id`),
  );
  return rows.length > 0;
}

/** A handoff made by the takeover is finished; one the guest asked for stays open, without the mark. */
export async function handBack(sessionId: string): Promise<boolean> {
  const rows = rowsOf(
    await requireDb().execute(sql`
      update guest_ai_handoffs
         set safety_flags = ${flags} - 'takeover',
             status = case when guest_summary = ${TAKEOVER_SUMMARY} then 'resolved' else status end,
             resolved_at = case when guest_summary = ${TAKEOVER_SUMMARY} then now() else resolved_at end
       where ${open(sessionId)} and ${takeover}
      returning id`),
  );
  return rows.length > 0;
}
