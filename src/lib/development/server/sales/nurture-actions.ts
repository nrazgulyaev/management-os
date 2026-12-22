"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { unknownPlaceholders } from "@/lib/development/sales/nurture-pure";
import { enrollLeadRoles } from "./nurture-enroll";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Lead nurture + speed-to-lead writes. Org + actor come from the session;
 * every sequence / step / enrollment / lead id is re-checked against the
 * org. New sequences start switched OFF — nothing is sent until a user
 * activates one.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BASE = "/development-os/sales/nurture";
const uuid = z.string().uuid();

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action, entityType, entityId, metadata });
}

async function ownSequence(c: Ctx, sequenceId: string): Promise<boolean> {
  const [r] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      SELECT id FROM nurture_sequences WHERE id = ${sequenceId} AND organization_id = ${c.organizationId} AND archived_at IS NULL`),
  );
  return !!r;
}

async function ownProject(c: Ctx, projectId: string | null | undefined): Promise<boolean> {
  if (!projectId) return true;
  const [r] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM projects WHERE id = ${projectId} AND organization_id = ${c.organizationId}`),
  );
  return !!r;
}

function revalidate(sequenceId?: string) {
  revalidatePath(BASE);
  if (sequenceId) revalidatePath(`${BASE}/${sequenceId}`);
}

// ---------------------------------------------------------------------------
// Sequences
// ---------------------------------------------------------------------------
const STARTER_STEPS: Array<{ channel: "whatsapp" | "email"; delay: number; subject: string | null; body: string }> = [
  {
    channel: "whatsapp",
    delay: 0,
    subject: null,
    body: "Hi {{first_name}}, thanks for your interest in {{project}}. I'm happy to send the price list and available units — what size of villa are you looking for?",
  },
  {
    channel: "email",
    delay: 48,
    subject: "{{project}} — price list and payment plans",
    body: "Hi {{first_name}},\n\nFollowing up on your enquiry about {{project}}. Happy to share the current availability, prices and payment plans, or set up a video call or site visit.\n\nJust reply to this email with a good time.\n\nBest regards,\n{{company}}",
  },
  {
    channel: "whatsapp",
    delay: 120,
    subject: null,
    body: "Hi {{first_name}}, just checking in — would a short video walkthrough of {{project}} be helpful? I can send one today.",
  },
];

export async function createSequenceAction(input: {
  name: string;
  description?: string | null;
  projectId?: string | null;
  withStarterSteps?: boolean;
}): Promise<Result<{ sequenceId: string }>> {
  return userFacing(async () => {
  const p = z
    .object({
      name: z.string().trim().min(2).max(120),
      description: z.string().trim().max(500).nullable().optional(),
      projectId: uuid.nullable().optional(),
      withStarterSteps: z.boolean().optional(),
    })
    .safeParse(input);
  if (!p.success) return { ok: false, error: "Give the sequence a name." };
  const c = await ctx();
  if (!(await ownProject(c, p.data.projectId))) return { ok: false, error: "Project not found." };
  const [s] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      INSERT INTO nurture_sequences (organization_id, name, description, project_id, created_by)
      VALUES (${c.organizationId}, ${p.data.name}, ${p.data.description ?? null}, ${p.data.projectId ?? null}, ${c.userId})
      RETURNING id`),
  );
  if (p.data.withStarterSteps !== false) {
    let order = 1;
    for (const st of STARTER_STEPS) {
      await c.db.execute(sql`
        INSERT INTO nurture_steps (organization_id, sequence_id, step_order, channel, delay_hours, subject, body)
        VALUES (${c.organizationId}, ${s.id}, ${order++}, ${st.channel}, ${st.delay}, ${st.subject}, ${st.body})`);
    }
  }
  await audit(c, "dev.nurture.sequence_created", "nurture_sequence", s.id, { name: p.data.name });
  revalidate();
  return { ok: true, sequenceId: s.id };
});
}

export async function updateSequenceAction(input: {
  sequenceId: string;
  name: string;
  description?: string | null;
  projectId?: string | null;
  autoEnrollNewLeads: boolean;
}): Promise<Result> {
  return userFacing(async () => {
  const p = z
    .object({
      sequenceId: uuid,
      name: z.string().trim().min(2).max(120),
      description: z.string().trim().max(500).nullable().optional(),
      projectId: uuid.nullable().optional(),
      autoEnrollNewLeads: z.boolean(),
    })
    .safeParse(input);
  if (!p.success) return { ok: false, error: "Check the name." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  if (!(await ownProject(c, p.data.projectId))) return { ok: false, error: "Project not found." };
  await c.db.execute(sql`
    UPDATE nurture_sequences SET name = ${p.data.name}, description = ${p.data.description ?? null},
           project_id = ${p.data.projectId ?? null}, auto_enroll_new_leads = ${p.data.autoEnrollNewLeads}, updated_at = now()
     WHERE id = ${p.data.sequenceId} AND organization_id = ${c.organizationId}`);
  await audit(c, "dev.nurture.sequence_updated", "nurture_sequence", p.data.sequenceId, { autoEnroll: p.data.autoEnrollNewLeads });
  revalidate(p.data.sequenceId);
  return { ok: true };
});
}

export async function setSequenceActiveAction(input: { sequenceId: string; active: boolean }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ sequenceId: uuid, active: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid sequence." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  if (p.data.active) {
    const steps = rowsOf<{ step_order: number; body: string; subject: string | null; channel: string }>(
      await c.db.execute(sql`SELECT step_order, body, subject, channel FROM nurture_steps WHERE sequence_id = ${p.data.sequenceId} ORDER BY step_order`),
    );
    if (steps.length === 0) return { ok: false, error: "Add at least one step first." };
    const bad = steps.find((s) => unknownPlaceholders(`${s.subject ?? ""} ${s.body}`).length > 0);
    if (bad) return { ok: false, error: `Step ${bad.step_order} has an unknown {{placeholder}} — fix it before switching on.` };
    const noSubject = steps.find((s) => s.channel === "email" && !s.subject?.trim());
    if (noSubject) return { ok: false, error: `Step ${noSubject.step_order} is an email without a subject.` };
  }
  await c.db.execute(sql`
    UPDATE nurture_sequences SET is_active = ${p.data.active}, updated_at = now()
     WHERE id = ${p.data.sequenceId} AND organization_id = ${c.organizationId}`);
  await audit(c, p.data.active ? "dev.nurture.sequence_activated" : "dev.nurture.sequence_paused", "nurture_sequence", p.data.sequenceId);
  revalidate(p.data.sequenceId);
  return { ok: true };
});
}

export async function archiveSequenceAction(input: { sequenceId: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ sequenceId: uuid }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid sequence." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  await c.db.execute(sql`
    UPDATE nurture_sequences SET archived_at = now(), is_active = false, updated_at = now()
     WHERE id = ${p.data.sequenceId} AND organization_id = ${c.organizationId}`);
  await c.db.execute(sql`
    UPDATE nurture_enrollments SET status = 'stopped', stop_reason = 'manual', stopped_at = now(), next_run_at = NULL
     WHERE sequence_id = ${p.data.sequenceId} AND organization_id = ${c.organizationId} AND status = 'active'`);
  await audit(c, "dev.nurture.sequence_archived", "nurture_sequence", p.data.sequenceId);
  revalidate();
  return { ok: true };
});
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
const stepSchema = z
  .object({
    sequenceId: uuid,
    stepId: uuid.nullable().optional(),
    channel: z.enum(["whatsapp", "email"]),
    delayHours: z.number().int().min(0).max(2160),
    subject: z.string().trim().max(200).nullable().optional(),
    body: z.string().trim().min(2).max(4000),
    whatsappContentSid: z
      .string()
      .trim()
      .regex(/^HX[0-9a-fA-F]{32}$/, "Template SID looks like HX followed by 32 characters.")
      .nullable()
      .optional()
      .or(z.literal("")),
  })
  .refine((v) => v.channel !== "email" || (v.subject && v.subject.length > 0), { message: "Emails need a subject." });

export async function saveStepAction(input: z.input<typeof stepSchema>): Promise<Result<{ stepId: string }>> {
  return userFacing(async () => {
  const p = stepSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the step." };
  const unknown = unknownPlaceholders(`${p.data.subject ?? ""} ${p.data.body}`);
  if (unknown.length) return { ok: false, error: `Unknown placeholder: {{${unknown[0]}}}.` };
  const c = await ctx();
  const d = p.data;
  if (!(await ownSequence(c, d.sequenceId))) return { ok: false, error: "Sequence not found." };
  const sid = d.channel === "whatsapp" && d.whatsappContentSid ? d.whatsappContentSid : null;
  const subject = d.channel === "email" ? d.subject ?? null : null;
  let stepId = d.stepId ?? null;
  if (stepId) {
    const upd = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        UPDATE nurture_steps SET channel = ${d.channel}, delay_hours = ${d.delayHours}, subject = ${subject},
               body = ${d.body}, whatsapp_content_sid = ${sid}, updated_at = now()
         WHERE id = ${stepId} AND sequence_id = ${d.sequenceId} AND organization_id = ${c.organizationId}
        RETURNING id`),
    );
    if (!upd[0]) return { ok: false, error: "Step not found." };
  } else {
    const [o] = rowsOf<{ n: number }>(
      await c.db.execute(sql`SELECT COALESCE(max(step_order), 0)::int + 1 AS n FROM nurture_steps WHERE sequence_id = ${d.sequenceId}`),
    );
    const [ins] = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        INSERT INTO nurture_steps (organization_id, sequence_id, step_order, channel, delay_hours, subject, body, whatsapp_content_sid)
        VALUES (${c.organizationId}, ${d.sequenceId}, ${o.n}, ${d.channel}, ${d.delayHours}, ${subject}, ${d.body}, ${sid})
        RETURNING id`),
    );
    stepId = ins.id;
  }
  await audit(c, "dev.nurture.step_saved", "nurture_sequence", d.sequenceId, { stepId });
  revalidate(d.sequenceId);
  return { ok: true, stepId: stepId! };
});
}

/** Rewrite step orders 1..n in the given id order (two-phase to dodge the unique key). */
async function renumber(c: Ctx, sequenceId: string, orderedIds: string[]) {
  await c.db.execute(sql`
    UPDATE nurture_steps SET step_order = -step_order - 1000 WHERE sequence_id = ${sequenceId} AND organization_id = ${c.organizationId}`);
  let i = 1;
  for (const id of orderedIds) {
    await c.db.execute(sql`
      UPDATE nurture_steps SET step_order = ${i++}, updated_at = now()
       WHERE id = ${id} AND sequence_id = ${sequenceId} AND organization_id = ${c.organizationId}`);
  }
}

async function stepIds(c: Ctx, sequenceId: string): Promise<string[]> {
  return rowsOf<{ id: string }>(
    await c.db.execute(sql`
      SELECT id FROM nurture_steps WHERE sequence_id = ${sequenceId} AND organization_id = ${c.organizationId} ORDER BY step_order`),
  ).map((r) => r.id);
}

export async function deleteStepAction(input: { sequenceId: string; stepId: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ sequenceId: uuid, stepId: uuid }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid step." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  const ids = await stepIds(c, p.data.sequenceId);
  if (!ids.includes(p.data.stepId)) return { ok: false, error: "Step not found." };
  await c.db.execute(sql`DELETE FROM nurture_steps WHERE id = ${p.data.stepId} AND organization_id = ${c.organizationId}`);
  await renumber(c, p.data.sequenceId, ids.filter((id) => id !== p.data.stepId));
  await audit(c, "dev.nurture.step_deleted", "nurture_sequence", p.data.sequenceId, { stepId: p.data.stepId });
  revalidate(p.data.sequenceId);
  return { ok: true };
});
}

export async function moveStepAction(input: { sequenceId: string; stepId: string; direction: "up" | "down" }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ sequenceId: uuid, stepId: uuid, direction: z.enum(["up", "down"]) }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid step." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  const ids = await stepIds(c, p.data.sequenceId);
  const i = ids.indexOf(p.data.stepId);
  const j = p.data.direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return { ok: true };
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await renumber(c, p.data.sequenceId, ids);
  revalidate(p.data.sequenceId);
  return { ok: true };
});
}

// ---------------------------------------------------------------------------
// Enrollment
// ---------------------------------------------------------------------------
export async function enrollLeadsAction(input: { sequenceId: string; contactRoleIds: string[] }): Promise<Result<{ enrolled: number; skipped: number }>> {
  return userFacing(async () => {
  const p = z.object({ sequenceId: uuid, contactRoleIds: z.array(uuid).min(1).max(300) }).safeParse(input);
  if (!p.success) return { ok: false, error: "Pick at least one lead." };
  const c = await ctx();
  if (!(await ownSequence(c, p.data.sequenceId))) return { ok: false, error: "Sequence not found." };
  const r = await enrollLeadRoles(c.db, c.organizationId, p.data.sequenceId, p.data.contactRoleIds, c.userId);
  if (r.enrolled === 0 && r.skipped > 0)
    return { ok: false, error: "No lead could be added — the sequence has no steps, or the leads are closed, unsubscribed or already in it." };
  await audit(c, "dev.nurture.leads_enrolled", "nurture_sequence", p.data.sequenceId, r);
  revalidate(p.data.sequenceId);
  revalidatePath("/development-os/sales");
  return { ok: true, ...r };
});
}

export async function stopEnrollmentAction(input: { enrollmentId: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ enrollmentId: uuid }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid enrollment." };
  const c = await ctx();
  const rows = rowsOf<{ sequence_id: string; contact_role_id: string }>(
    await c.db.execute(sql`
      UPDATE nurture_enrollments SET status = 'stopped', stop_reason = 'manual', stopped_at = now(), next_run_at = NULL
       WHERE id = ${p.data.enrollmentId} AND organization_id = ${c.organizationId} AND status = 'active'
      RETURNING sequence_id, contact_role_id`),
  );
  if (!rows[0]) return { ok: false, error: "Not running." };
  await audit(c, "dev.nurture.enrollment_stopped", "nurture_sequence", rows[0].sequence_id, { enrollmentId: p.data.enrollmentId });
  revalidate(rows[0].sequence_id);
  revalidatePath(`/development-os/sales/${rows[0].contact_role_id}`);
  return { ok: true };
});
}

/** Manual unsubscribe / re-subscribe of a lead's contact. */
export async function setLeadOptOutAction(input: { contactRoleId: string; optedOut: boolean }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ contactRoleId: uuid, optedOut: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid lead." };
  const c = await ctx();
  const [r] = rowsOf<{ contact_id: string }>(
    await c.db.execute(sql`
      SELECT r.contact_id FROM contact_roles r JOIN contacts ct ON ct.id = r.contact_id
       WHERE r.id = ${p.data.contactRoleId} AND r.organization_id = ${c.organizationId} AND ct.organization_id = ${c.organizationId}`),
  );
  if (!r) return { ok: false, error: "Lead not found." };
  if (p.data.optedOut) {
    await c.db.execute(sql`
      UPDATE contacts SET marketing_opt_out_at = now(), marketing_opt_out_source = 'manual', updated_at = now()
       WHERE id = ${r.contact_id} AND organization_id = ${c.organizationId} AND marketing_opt_out_at IS NULL`);
    await c.db.execute(sql`
      UPDATE nurture_enrollments SET status = 'stopped', stop_reason = 'opted_out', stopped_at = now(), next_run_at = NULL
       WHERE contact_id = ${r.contact_id} AND organization_id = ${c.organizationId} AND status = 'active'`);
  } else {
    await c.db.execute(sql`
      UPDATE contacts SET marketing_opt_out_at = NULL, marketing_opt_out_source = NULL, marketing_opt_in_at = now(), updated_at = now()
       WHERE id = ${r.contact_id} AND organization_id = ${c.organizationId}`);
  }
  await audit(c, p.data.optedOut ? "dev.nurture.contact_opted_out" : "dev.nurture.contact_resubscribed", "contact", r.contact_id);
  revalidatePath(`/development-os/sales/${p.data.contactRoleId}`);
  return { ok: true };
});
}

// ---------------------------------------------------------------------------
// Speed to lead settings
// ---------------------------------------------------------------------------
export async function saveSlaSettingsAction(input: {
  targetMinutes: number;
  workingHoursOnly: boolean;
  workStartMinute: number;
  workEndMinute: number;
  alertsEnabled: boolean;
}): Promise<Result> {
  return userFacing(async () => {
  const p = z
    .object({
      targetMinutes: z.number().int().min(5).max(2880),
      workingHoursOnly: z.boolean(),
      workStartMinute: z.number().int().min(0).max(1439),
      workEndMinute: z.number().int().min(1).max(1440),
      alertsEnabled: z.boolean(),
    })
    .refine((v) => v.workEndMinute > v.workStartMinute, { message: "Working hours must end after they start." })
    .safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the settings." };
  const c = await ctx();
  const d = p.data;
  await c.db.execute(sql`
    INSERT INTO lead_sla_settings (organization_id, target_minutes, working_hours_only, work_start_minute, work_end_minute, alerts_enabled, updated_by)
    VALUES (${c.organizationId}, ${d.targetMinutes}, ${d.workingHoursOnly}, ${d.workStartMinute}, ${d.workEndMinute}, ${d.alertsEnabled}, ${c.userId})
    ON CONFLICT (organization_id) DO UPDATE SET
      target_minutes = EXCLUDED.target_minutes, working_hours_only = EXCLUDED.working_hours_only,
      work_start_minute = EXCLUDED.work_start_minute, work_end_minute = EXCLUDED.work_end_minute,
      alerts_enabled = EXCLUDED.alerts_enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  await audit(c, "dev.lead_sla.settings_saved", "organization", c.organizationId, d);
  revalidate();
  return { ok: true };
});
}
