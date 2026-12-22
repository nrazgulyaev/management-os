import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import type { InboxKind, InboxStatus } from "./inbox-pure";
import { holdChildOwnedByOrg } from "@/features/direct-booking/org-scope";

/**
 * Writes to the inbox triage tables. Callers (the "use server" actions) have ALREADY verified that the
 * conversation belongs to `org` and that any user id belongs to `org`; every statement still carries
 * the org so a row can never be created or touched outside it.
 */

export async function touchRead(org: string, kind: InboxKind, id: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.execute(sql`
    INSERT INTO inbox_conversation_state (organization_id, kind, source_id, last_read_at)
    VALUES (${org}, ${kind}, ${id}, now())
    ON CONFLICT (organization_id, kind, source_id)
    DO UPDATE SET last_read_at = now(), updated_at = now()`);
}

/** Clear the source store's own unread counter too, so legacy screens agree. Org-scoped. */
export async function clearNativeUnread(org: string, kind: InboxKind, id: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  if (kind === "thread") {
    await db.execute(sql`UPDATE conversation_threads SET unread_count = 0, updated_at = now()
                          WHERE id = ${id} AND organization_id = ${org}`);
  } else if (kind === "owner") {
    await db.execute(sql`UPDATE owner_threads SET unread_count = 0, updated_at = now()
                          WHERE id = ${id} AND organization_id = ${org}`);
  } else if (kind === "direct") {
    await db.execute(sql`UPDATE direct_booking_guest_message_threads SET staff_unread_count = 0, updated_at = now()
                          WHERE id = ${id}
                            AND ${holdChildOwnedByOrg(
                              sql`direct_booking_guest_message_threads.organization_id`,
                              sql`direct_booking_guest_message_threads.hold_id`,
                              org,
                            )}`);
  }
}

export async function setAssignee(org: string, kind: InboxKind, id: string, userId: string | null): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.execute(sql`
    INSERT INTO inbox_conversation_state (organization_id, kind, source_id, assigned_to_user_id)
    VALUES (${org}, ${kind}, ${id}, ${userId}::uuid)
    ON CONFLICT (organization_id, kind, source_id)
    DO UPDATE SET assigned_to_user_id = ${userId}::uuid, updated_at = now()`);
}

export async function setStatus(
  org: string,
  kind: InboxKind,
  id: string,
  status: InboxStatus,
  snoozedUntil: Date | null,
): Promise<void> {
  const db = getDb();
  if (!db) return;
  const until = status === "snoozed" ? snoozedUntil : null;
  await db.execute(sql`
    INSERT INTO inbox_conversation_state (organization_id, kind, source_id, status, snoozed_until, status_changed_at)
    VALUES (${org}, ${kind}, ${id}, ${status}, ${until}, now())
    ON CONFLICT (organization_id, kind, source_id)
    DO UPDATE SET status = ${status}, snoozed_until = ${until}, status_changed_at = now(), updated_at = now()`);
}

export async function insertNote(
  org: string,
  kind: InboxKind,
  id: string,
  authorUserId: string | null,
  body: string,
): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{ id: string }>(
    await db.execute(sql`
      INSERT INTO inbox_conversation_notes (organization_id, kind, source_id, author_user_id, body)
      VALUES (${org}, ${kind}, ${id}, ${authorUserId}::uuid, ${body})
      RETURNING id::text AS id`),
  );
  return r?.id ?? null;
}

export async function userInOrg(org: string, userId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  return rowsOf(await db.execute(sql`SELECT 1 FROM app_users WHERE id = ${userId} AND organization_id = ${org}`)).length > 0;
}
