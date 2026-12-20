import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { queueNotification } from "@/features/notifications/services";
import { baliToday } from "@/lib/development/sales/deal-room-pure";
import { digestBody, digestTitle, digestTotal } from "@/lib/development/sales/my-day-pure";
import { getMyDay } from "./my-day";

/** Is the morning summary on for this user? (org-scoped) */
export async function getSalesDigestOptIn(organizationId: string, userId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const rows = rowsOf<{ enabled: boolean }>(await db.execute(sql`
    SELECT enabled FROM dev_sales_digest_prefs WHERE organization_id = ${organizationId} AND user_id = ${userId}`));
  return rows[0]?.enabled === true;
}

export interface DigestMetrics { optedIn: number; sent: number; skippedZero: number; alreadySent: number; failed: number }

/**
 * dev_sales_digest (00:00 UTC = 08:00 Bali): one in-app notification per opted-in
 * user of this org with their My Day counts. Skips users with nothing open.
 * Idempotent per user per Bali date via an atomic last_sent_on claim.
 */
export async function runSalesDigestForOrg(organizationId: string, now: Date = new Date()): Promise<DigestMetrics> {
  const m: DigestMetrics = { optedIn: 0, sent: 0, skippedZero: 0, alreadySent: 0, failed: 0 };
  const db = getDb();
  if (!db) return m;
  const today = baliToday(now);
  const users = rowsOf<{ user_id: string; last_sent_on: unknown }>(await db.execute(sql`
    SELECT p.user_id, p.last_sent_on::text AS last_sent_on
      FROM dev_sales_digest_prefs p
      JOIN app_users u ON u.id = p.user_id AND u.organization_id = p.organization_id
     WHERE p.organization_id = ${organizationId} AND p.enabled`));
  m.optedIn = users.length;
  for (const u of users) {
    try {
      if (u.last_sent_on === today) { m.alreadySent++; continue; }
      const day = await getMyDay(organizationId, u.user_id, now);
      const total = digestTotal(day.counts);
      if (total === 0) { m.skippedZero++; continue; }
      const claimed = rowsOf<{ user_id: string }>(await db.execute(sql`
        UPDATE dev_sales_digest_prefs SET last_sent_on = ${today}::date
         WHERE organization_id = ${organizationId} AND user_id = ${u.user_id} AND enabled
           AND last_sent_on IS DISTINCT FROM ${today}::date
        RETURNING user_id`));
      if (!claimed[0]) { m.alreadySent++; continue; }
      try {
        await queueNotification({
          organizationId, channel: "in_app", templateKey: "dev_sales_morning_digest",
          recipientType: "internal_user", recipientId: u.user_id,
          title: digestTitle(total),
          body: digestBody(day.counts) + (day.failed.length ? " (some counts could not be loaded)" : ""),
          priority: "normal",
          payload: { href: "/development-os/sales/my-day", counts: day.counts },
          dedupeKey: `sales-digest:${u.user_id}:${today}`,
        });
      } catch (e) {
        // release the claim so the next run can retry
        await db.execute(sql`UPDATE dev_sales_digest_prefs SET last_sent_on = NULL
          WHERE organization_id = ${organizationId} AND user_id = ${u.user_id} AND last_sent_on = ${today}::date`);
        throw e;
      }
      m.sent++;
    } catch (e) {
      console.error("[sales-digest] user failed", e);
      m.failed++;
    }
  }
  return m;
}
