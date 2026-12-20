import "server-only";

import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { CLOSING_LEAD_STATUSES, scheduleStep } from "@/lib/development/sales/nurture-pure";

type Db = NonNullable<ReturnType<typeof getDb>>;

/**
 * Enroll lead roles into a sequence. Only open leads of `orgId` that aren't
 * opted out and aren't already active in the sequence are enrolled; the
 * rest are reported as skipped. The first step is scheduled from now +
 * its delay, inside the daytime send window.
 */
export async function enrollLeadRoles(
  db: Db,
  orgId: string,
  sequenceId: string,
  roleIds: string[],
  enrolledBy: string | null,
  now: Date = new Date(),
): Promise<{ enrolled: number; skipped: number }> {
  if (roleIds.length === 0) return { enrolled: 0, skipped: 0 };
  const [first] = rowsOf<{ delay_hours: number }>(
    await db.execute(sql`
      SELECT st.delay_hours FROM nurture_steps st JOIN nurture_sequences s ON s.id = st.sequence_id
       WHERE s.id = ${sequenceId} AND s.organization_id = ${orgId} AND s.archived_at IS NULL AND st.step_order = 1`),
  );
  if (!first) return { enrolled: 0, skipped: roleIds.length };
  const runAt = scheduleStep(now, Number(first.delay_hours)).toISOString();
  const closing = sql.join(CLOSING_LEAD_STATUSES.map((s) => sql`${s}`), sql`, `);
  const eligible = rowsOf<{ id: string; contact_id: string }>(
    await db.execute(sql`
      SELECT r.id, r.contact_id FROM contact_roles r JOIN contacts c ON c.id = r.contact_id
       WHERE r.organization_id = ${orgId} AND r.role = 'lead' AND r.ended_at IS NULL
         AND r.status NOT IN (${closing}) AND c.marketing_opt_out_at IS NULL
         AND r.id IN (${sql.join(roleIds.map((id) => sql`${id}`), sql`, `)})`),
  );
  let enrolled = 0;
  for (const r of eligible) {
    const ins = rowsOf<{ id: string }>(
      await db.execute(sql`
        INSERT INTO nurture_enrollments
          (organization_id, sequence_id, contact_role_id, contact_id, next_step_order, next_run_at, unsubscribe_token, enrolled_by)
        VALUES (${orgId}, ${sequenceId}, ${r.id}, ${r.contact_id}, 1, ${runAt}::timestamptz,
                ${randomBytes(24).toString("base64url")}, ${enrolledBy})
        ON CONFLICT (sequence_id, contact_role_id) WHERE status = 'active' DO NOTHING
        RETURNING id`),
    );
    enrolled += ins.length;
  }
  return { enrolled, skipped: roleIds.length - enrolled };
}

/**
 * Auto-enroll a freshly created lead into every active sequence of the org
 * that has auto-enroll on and matches the lead's project (or is
 * company-wide). Best effort — never throws into lead creation.
 */
export async function autoEnrollNewLead(
  orgId: string,
  roleId: string,
  projectId: string | null,
  enrolledBy: string | null,
): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  try {
    const seqs = rowsOf<{ id: string }>(
      await db.execute(sql`
        SELECT id FROM nurture_sequences
         WHERE organization_id = ${orgId} AND is_active AND auto_enroll_new_leads AND archived_at IS NULL
           AND (project_id IS NULL ${projectId ? sql`OR project_id = ${projectId}` : sql``})`),
    );
    let n = 0;
    for (const s of seqs) n += (await enrollLeadRoles(db, orgId, s.id, [roleId], enrolledBy)).enrolled;
    return n;
  } catch {
    return 0;
  }
}
