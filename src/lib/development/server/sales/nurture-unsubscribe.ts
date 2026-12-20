import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";

const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/** Public, token-gated: who is unsubscribing from which company. */
export async function getUnsubscribeInfo(
  token: string,
): Promise<{ company: string; optedOut: boolean } | null> {
  if (!TOKEN.test(token)) return null;
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{ company: string; opted_out: boolean }>(
    await db.execute(sql`
      SELECT COALESCE(o.display_name, o.name) AS company, (c.marketing_opt_out_at IS NOT NULL) AS opted_out
        FROM nurture_enrollments e
        JOIN contacts c ON c.id = e.contact_id
        JOIN organizations o ON o.id = e.organization_id
       WHERE e.unsubscribe_token = ${token}`),
  );
  return r ? { company: r.company, optedOut: r.opted_out } : null;
}

/**
 * Opt the contact behind `token` out of marketing messages from that org and
 * stop every running sequence for them. Idempotent; false for a bad token.
 */
export async function unsubscribeByToken(token: string): Promise<boolean> {
  if (!TOKEN.test(token)) return false;
  const db = getDb();
  if (!db) return false;
  const [e] = rowsOf<{ contact_id: string; organization_id: string }>(
    await db.execute(sql`SELECT contact_id, organization_id FROM nurture_enrollments WHERE unsubscribe_token = ${token}`),
  );
  if (!e) return false;
  await db.execute(sql`
    UPDATE contacts SET marketing_opt_out_at = now(), marketing_opt_out_source = 'email_link', updated_at = now()
     WHERE id = ${e.contact_id} AND organization_id = ${e.organization_id} AND marketing_opt_out_at IS NULL`);
  await db.execute(sql`
    UPDATE nurture_enrollments SET status = 'stopped', stop_reason = 'opted_out', stopped_at = now(), next_run_at = NULL
     WHERE contact_id = ${e.contact_id} AND organization_id = ${e.organization_id} AND status = 'active'`);
  return true;
}
