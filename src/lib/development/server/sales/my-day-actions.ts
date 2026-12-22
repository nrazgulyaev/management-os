"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { recordAuditEvent } from "@/features/audit/services";
import { updateLeadStatus } from "@/lib/development/server/lead-actions";
import { isLeadStatus, leadTransitionError } from "@/lib/development/server/lead-stage-machine";
import {
  DEBRIEF_OUTCOMES, debriefBody, debriefTitle, dueAtForDay, isDay,
} from "@/lib/development/sales/my-day-pure";
import { userFacing } from "@/lib/errors/user-error-pure";

const DEV = "/development-os";

const debriefSchema = z.object({
  contactRoleId: z.string().uuid(),
  outcome: z.enum(DEBRIEF_OUTCOMES),
  notes: z.string().max(4000).default(""),
  nextStep: z.string().max(280).default(""),
  /** YYYY-MM-DD (Bali day); empty = no follow-up task. */
  nextTaskDate: z.string().default(""),
  /** "" = leave the status alone. */
  newStatus: z.string().default(""),
});

export type DebriefResult =
  | { ok: true; taskCreated: boolean; statusChanged: boolean; warning?: string }
  | { ok: false; error: string };

/**
 * One-card post-call debrief. Records the call on the lead's timeline (a real,
 * non-automated call, so it counts as the first reply for speed-to-lead),
 * optionally creates a follow-up task for the caller, and optionally moves
 * the lead's status through the SAME guarded stage rules as the status control.
 * Org comes from the session; the lead is verified to belong to it.
 */
export async function submitCallDebrief(input: z.input<typeof debriefSchema>): Promise<DebriefResult> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = debriefSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the form." };
  const d = parsed.data;
  if (d.nextTaskDate && !isDay(d.nextTaskDate)) return { ok: false, error: "Pick a valid follow-up date." };
  if (d.newStatus && !isLeadStatus(d.newStatus)) return { ok: false, error: "Unknown lead status." };
  if (!d.notes.trim() && !d.nextStep.trim() && d.outcome === "reached") {
    return { ok: false, error: "Add a short note about the call." };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const actorId = ctx.appUser?.id ?? null;
  const actorName = ctx.appUser?.fullName ?? null;

  const [lead] = rowsOf<{ id: string; contact_id: string; full_name: string; status: string }>(
    await db.execute(sql`
      SELECT r.id, r.contact_id, c.full_name, r.status
        FROM contact_roles r
        JOIN contacts c ON c.id = r.contact_id
        LEFT JOIN projects p ON p.id = r.scope_project_id
       WHERE r.id = ${d.contactRoleId} AND r.role = 'lead'
         AND COALESCE(p.organization_id, r.organization_id) = ${organizationId}`),
  );
  if (!lead) return { ok: false, error: "Lead not found." };

  // Validate the status move up front so a bad choice never leaves a half-done debrief.
  const target = isLeadStatus(d.newStatus) ? d.newStatus : null;
  if (target && target !== lead.status) {
    if (!isLeadStatus(lead.status)) return { ok: false, error: `Lead is in an unrecognized stage ('${lead.status}').` };
    const err = leadTransitionError(lead.status, target);
    if (err) return { ok: false, error: err };
  }
  const wantsStatus = !!d.newStatus && d.newStatus !== lead.status;
  const now = new Date();
  const taskTitle = d.nextStep.trim() || `Follow up with ${lead.full_name}`;

  const taskCreated = await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO crm_activities (organization_id, subject_type, subject_id, kind, title, body, actor_app_user_id, actor_name, metadata, occurred_at)
      VALUES (${organizationId}, 'lead', ${lead.id}, 'call', ${debriefTitle(d.outcome)}, ${debriefBody(d.notes, d.nextStep)},
              ${actorId}, ${actorName},
              ${JSON.stringify({ outcome: d.outcome, source: "my_day_debrief", automated: false })}::jsonb, ${now.toISOString()}::timestamptz)`);
    if (!d.nextTaskDate) return false;
    await tx.execute(sql`
      INSERT INTO crm_tasks (organization_id, subject_type, subject_id, title, body, due_at, priority, assignee_user_id, created_by_app_user_id)
      VALUES (${organizationId}, 'lead', ${lead.id}, ${taskTitle.slice(0, 280)}, ${d.notes.trim() ? d.notes.trim().slice(0, 2000) : null},
              ${dueAtForDay(d.nextTaskDate).toISOString()}::timestamptz, 'normal', ${actorId}, ${actorId})`);
    return true;
  });

  await recordAuditEvent({
    actorUserId: actorId,
    action: "lead.call_debrief",
    entityType: "contact_role",
    entityId: lead.id,
    metadata: { organizationId, outcome: d.outcome, taskCreated, statusRequested: wantsStatus ? d.newStatus : null },
  });

  let statusChanged = false;
  let warning: string | undefined;
  if (wantsStatus) {
    const fd = new FormData();
    fd.append("contactRoleId", lead.id);
    fd.append("newStatus", d.newStatus);
    fd.append("notes", `After call: ${debriefTitle(d.outcome).replace("Call: ", "")}`);
    const r = await updateLeadStatus(fd);
    statusChanged = r.ok;
    if (!r.ok) warning = `Call saved, but the status was not changed: ${r.error ?? "unknown error"}`;
  }

  revalidatePath(`${DEV}/sales/my-day`);
  revalidatePath(`${DEV}/sales/${lead.id}`);
  return { ok: true, taskCreated, statusChanged, warning };
});
}

/** Turn the 08:00 Bali "morning summary" notification on/off for the logged-in user. */
export async function setSalesDigestOptIn(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const userId = ctx.appUser?.id;
  if (!userId) return { ok: false, error: "Your account is not linked to a user profile." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database unavailable." };
  await db.execute(sql`
    INSERT INTO dev_sales_digest_prefs (organization_id, user_id, enabled)
    VALUES (${organizationId}, ${userId}, ${enabled === true})
    ON CONFLICT (organization_id, user_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`);
  revalidatePath(`${DEV}/sales/my-day`);
  return { ok: true };
});
}
