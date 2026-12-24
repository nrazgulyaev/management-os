import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { recordAuditEvent } from "@/features/audit/services";
import { appendMessage } from "./services";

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

/**
 * What "Take over" does, for the button and for a reply typed into the chat.
 * The caller has checked that the session is this company's. False = a person already had it.
 */
export async function takeOver(sessionId: string, organizationId: string, me: { id: string; fullName: string | null } | null): Promise<boolean> {
  if (await isTakenOver(sessionId)) return false;
  // Sessions are only active or archived: taking over is an acknowledged handoff.
  if (!(await markTakenOver(sessionId))) {
    await requireDb().execute(sql`
      insert into guest_ai_handoffs (organization_id, guest_ai_concierge_session_id, guest_stay_token_id, booking_id, handoff_type, status, guest_summary, safety_flags, priority)
      select ${organizationId}, id, guest_stay_token_id, booking_id, 'ask_human', 'acknowledged', ${TAKEOVER_SUMMARY}, '{"takeover": true}'::jsonb, 'normal'
        from guest_ai_concierge_sessions where id = ${sessionId}`);
  }
  await appendMessage({
    sessionId,
    role: "system",
    content: `${me?.fullName ?? "A staff member"} has taken over this conversation.`,
    safetyStatus: "ok",
    model: "staff",
    toolContextJson: { author: "staff", staffUserId: me?.id ?? null },
  });
  await recordAuditEvent({
    organizationId,
    actorUserId: me?.id ?? null,
    action: "concierge.session.takeover",
    entityType: "concierge_session",
    entityId: sessionId,
    after: { takenOver: true },
  });
  return true;
}
