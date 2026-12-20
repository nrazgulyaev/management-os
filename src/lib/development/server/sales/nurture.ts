import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { isResendConfigured } from "@/lib/env";
import { loadOrgWhatsAppCredentials } from "@/lib/whatsapp/org-credentials";
import {
  DEFAULT_SLA,
  median,
  slaMinutesBetween,
  type SlaSettings,
} from "@/lib/development/sales/nurture-pure";
import { listClosedDays } from "./deal-room";

/**
 * Lead nurture + speed-to-lead reads. Every query is filtered by the
 * caller's org (passed in from requireOrgId() or the per-org job).
 */

type Db = NonNullable<ReturnType<typeof getDb>>;
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);

/**
 * First HUMAN touch on a lead role `r` (alias) after it started:
 * an outbound interaction, or a CRM call / email / message / status change
 * that isn't an automated nurture send. Returns timestamptz or NULL.
 */
export function firstResponseSql(orgId: string): SQL {
  return sql`LEAST(
    (SELECT min(i.occurred_at) FROM contact_interactions i
      WHERE i.contact_id = r.contact_id AND i.direction = 'outbound'
        AND i.interaction_type <> 'ai_draft' AND i.occurred_at >= r.started_at),
    (SELECT min(a.occurred_at) FROM crm_activities a
      WHERE a.organization_id = ${orgId}
        AND ((a.subject_type = 'lead' AND a.subject_id = r.id) OR (a.subject_type = 'contact' AND a.subject_id = r.contact_id))
        AND a.kind IN ('call', 'email', 'message', 'status_change')
        AND COALESCE(a.metadata->>'automated', 'false') <> 'true'
        AND a.occurred_at >= r.started_at)
  )`;
}

export async function getSlaSettings(organizationId: string): Promise<SlaSettings> {
  const db = getDb();
  if (!db) return DEFAULT_SLA;
  const [r] = rowsOf<{
    target_minutes: number; working_hours_only: boolean; work_start_minute: number;
    work_end_minute: number; alerts_enabled: boolean;
  }>(await db.execute(sql`SELECT * FROM lead_sla_settings WHERE organization_id = ${organizationId}`));
  if (!r) return DEFAULT_SLA;
  return {
    targetMinutes: Number(r.target_minutes),
    workingHoursOnly: r.working_hours_only,
    workStartMinute: Number(r.work_start_minute),
    workEndMinute: Number(r.work_end_minute),
    alertsEnabled: r.alerts_enabled,
  };
}

// ---------------------------------------------------------------------------
// Channel status (shown so nobody thinks test-mode sends were delivered)
// ---------------------------------------------------------------------------
export interface ChannelStatus {
  whatsapp: "connected" | "test_mode" | "not_connected";
  email: "live" | "test_mode";
}

export async function getChannelStatus(organizationId: string): Promise<ChannelStatus> {
  const creds = await loadOrgWhatsAppCredentials(organizationId).catch(() => null);
  const forcedDry = process.env.WHATSAPP_PROVIDER === "dry_run";
  const flag = process.env.EMAIL_DRY_RUN;
  const emailDry = flag === undefined || flag === "1" || flag.toLowerCase() === "true";
  return {
    whatsapp: forcedDry ? "test_mode" : creds ? "connected" : "not_connected",
    email: !emailDry && isResendConfigured() ? "live" : "test_mode",
  };
}

// ---------------------------------------------------------------------------
// Sequences
// ---------------------------------------------------------------------------
export interface SequenceRow {
  id: string;
  name: string;
  description: string | null;
  projectId: string | null;
  projectName: string | null;
  isActive: boolean;
  autoEnrollNewLeads: boolean;
  steps: number;
  active: number;
  completed: number;
  stopped: number;
  replied: number;
  sent: number;
}

export async function listSequences(organizationId: string): Promise<SequenceRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT s.id, s.name, s.description, s.project_id, p.name AS project_name, s.is_active, s.auto_enroll_new_leads,
             (SELECT count(*)::int FROM nurture_steps st WHERE st.sequence_id = s.id) AS steps,
             (SELECT count(*)::int FROM nurture_enrollments e WHERE e.sequence_id = s.id AND e.status = 'active') AS active,
             (SELECT count(*)::int FROM nurture_enrollments e WHERE e.sequence_id = s.id AND e.status = 'completed') AS completed,
             (SELECT count(*)::int FROM nurture_enrollments e WHERE e.sequence_id = s.id AND e.status = 'stopped') AS stopped,
             (SELECT count(*)::int FROM nurture_enrollments e WHERE e.sequence_id = s.id AND e.stop_reason = 'replied') AS replied,
             (SELECT count(*)::int FROM nurture_sends ns JOIN nurture_enrollments e ON e.id = ns.enrollment_id
               WHERE e.sequence_id = s.id AND ns.status = 'sent') AS sent
        FROM nurture_sequences s
        LEFT JOIN projects p ON p.id = s.project_id
       WHERE s.organization_id = ${organizationId} AND s.archived_at IS NULL
       ORDER BY s.created_at DESC`),
  );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    projectName: (r.project_name as string | null) ?? null,
    isActive: Boolean(r.is_active),
    autoEnrollNewLeads: Boolean(r.auto_enroll_new_leads),
    steps: Number(r.steps),
    active: Number(r.active),
    completed: Number(r.completed),
    stopped: Number(r.stopped),
    replied: Number(r.replied),
    sent: Number(r.sent),
  }));
}

export interface StepRow {
  id: string;
  stepOrder: number;
  channel: "whatsapp" | "email";
  delayHours: number;
  subject: string | null;
  body: string;
  whatsappContentSid: string | null;
}

export interface EnrollmentRow {
  id: string;
  sequenceId: string;
  sequenceName: string;
  contactRoleId: string;
  leadName: string;
  status: string;
  stopReason: string | null;
  nextStepOrder: number;
  nextRunAt: string | null;
  enrolledAt: string;
  lastSentAt: string | null;
  sends: Array<{ stepOrder: number; channel: string; status: string; reason: string | null; createdAt: string }>;
}

async function enrollmentsWhere(db: Db, organizationId: string, where: SQL): Promise<EnrollmentRow[]> {
  const rows = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT e.id, e.sequence_id, s.name AS sequence_name, e.contact_role_id, c.full_name, e.status, e.stop_reason,
             e.next_step_order, e.next_run_at, e.enrolled_at, e.last_sent_at
        FROM nurture_enrollments e
        JOIN nurture_sequences s ON s.id = e.sequence_id
        JOIN contacts c ON c.id = e.contact_id
       WHERE e.organization_id = ${organizationId} AND ${where}
       ORDER BY e.enrolled_at DESC
       LIMIT 300`),
  );
  const ids = rows.map((r) => String(r.id));
  const sends = ids.length
    ? rowsOf<Record<string, unknown>>(
        await db.execute(sql`
          SELECT enrollment_id, step_order, channel, status, reason, created_at FROM nurture_sends
           WHERE organization_id = ${organizationId}
             AND enrollment_id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
           ORDER BY step_order`),
      )
    : [];
  return rows.map((r) => ({
    id: String(r.id),
    sequenceId: String(r.sequence_id),
    sequenceName: String(r.sequence_name),
    contactRoleId: String(r.contact_role_id),
    leadName: String(r.full_name),
    status: String(r.status),
    stopReason: (r.stop_reason as string | null) ?? null,
    nextStepOrder: Number(r.next_step_order),
    nextRunAt: iso(r.next_run_at),
    enrolledAt: iso(r.enrolled_at)!,
    lastSentAt: iso(r.last_sent_at),
    sends: sends
      .filter((s) => String(s.enrollment_id) === String(r.id))
      .map((s) => ({
        stepOrder: Number(s.step_order),
        channel: String(s.channel),
        status: String(s.status),
        reason: (s.reason as string | null) ?? null,
        createdAt: iso(s.created_at)!,
      })),
  }));
}

export async function getSequenceDetail(
  organizationId: string,
  sequenceId: string,
): Promise<{ sequence: SequenceRow; steps: StepRow[]; enrollments: EnrollmentRow[] } | null> {
  const db = getDb();
  if (!db) return null;
  const sequence = (await listSequences(organizationId)).find((s) => s.id === sequenceId);
  if (!sequence) return null;
  const steps = rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT id, step_order, channel, delay_hours, subject, body, whatsapp_content_sid FROM nurture_steps
       WHERE sequence_id = ${sequenceId} AND organization_id = ${organizationId} ORDER BY step_order`),
  ).map((s) => ({
    id: String(s.id),
    stepOrder: Number(s.step_order),
    channel: s.channel as "whatsapp" | "email",
    delayHours: Number(s.delay_hours),
    subject: (s.subject as string | null) ?? null,
    body: String(s.body),
    whatsappContentSid: (s.whatsapp_content_sid as string | null) ?? null,
  }));
  const enrollments = await enrollmentsWhere(db, organizationId, sql`e.sequence_id = ${sequenceId}`);
  return { sequence, steps, enrollments };
}

export async function listEnrollmentsForLead(organizationId: string, contactRoleId: string): Promise<EnrollmentRow[]> {
  const db = getDb();
  if (!db) return [];
  return enrollmentsWhere(db, organizationId, sql`e.contact_role_id = ${contactRoleId}`);
}

/** Open leads of the org that can be enrolled into `sequenceId` (not already active in it). */
export async function listEnrollableLeads(
  organizationId: string,
  sequenceId: string,
): Promise<Array<{ roleId: string; name: string; status: string; projectName: string | null; optedOut: boolean; startedAt: string }>> {
  const db = getDb();
  if (!db) return [];
  return rowsOf<Record<string, unknown>>(
    await db.execute(sql`
      SELECT r.id AS role_id, c.full_name, r.status, p.name AS project_name,
             (c.marketing_opt_out_at IS NOT NULL) AS opted_out, r.started_at
        FROM contact_roles r
        JOIN contacts c ON c.id = r.contact_id
        LEFT JOIN projects p ON p.id = r.scope_project_id
       WHERE r.organization_id = ${organizationId} AND r.role = 'lead' AND r.ended_at IS NULL
         AND r.status NOT IN ('reservation', 'contract_pending', 'contract_signed', 'lost')
         AND NOT EXISTS (SELECT 1 FROM nurture_enrollments e
                          WHERE e.contact_role_id = r.id AND e.sequence_id = ${sequenceId} AND e.status = 'active')
       ORDER BY r.started_at DESC
       LIMIT 300`),
  ).map((r) => ({
    roleId: String(r.role_id),
    name: String(r.full_name),
    status: String(r.status),
    projectName: (r.project_name as string | null) ?? null,
    optedOut: Boolean(r.opted_out),
    startedAt: iso(r.started_at)!,
  }));
}

export async function getContactOptOut(
  organizationId: string,
  contactRoleId: string,
): Promise<{ contactId: string; optedOutAt: string | null; source: string | null } | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{ id: string; at: unknown; source: string | null }>(
    await db.execute(sql`
      SELECT c.id, c.marketing_opt_out_at AS at, c.marketing_opt_out_source AS source
        FROM contact_roles r JOIN contacts c ON c.id = r.contact_id
       WHERE r.id = ${contactRoleId} AND r.organization_id = ${organizationId}`),
  );
  return r ? { contactId: r.id, optedOutAt: iso(r.at), source: r.source } : null;
}

// ---------------------------------------------------------------------------
// Speed to lead
// ---------------------------------------------------------------------------
export interface WaitingLead {
  roleId: string;
  name: string;
  projectName: string | null;
  startedAt: string;
  waitedMinutes: number;
  breached: boolean;
}

export interface SpeedToLead {
  settings: SlaSettings;
  windowDays: number;
  leads: number;
  responded: number;
  withinTarget: number;
  medianMinutes: number | null;
  waiting: WaitingLead[];
}

export async function getSpeedToLead(organizationId: string, now: Date = new Date()): Promise<SpeedToLead> {
  const settings = await getSlaSettings(organizationId);
  const windowDays = 30;
  const empty: SpeedToLead = { settings, windowDays, leads: 0, responded: 0, withinTarget: 0, medianMinutes: null, waiting: [] };
  const db = getDb();
  if (!db) return empty;
  const closed = new Set((await listClosedDays(organizationId)).map((d) => d.date));
  const rows = rowsOf<{ id: string; full_name: string; project_name: string | null; started_at: unknown; first_response: unknown; open: boolean }>(
    await db.execute(sql`
      SELECT r.id, c.full_name, p.name AS project_name, r.started_at,
             ${firstResponseSql(organizationId)} AS first_response,
             (r.ended_at IS NULL AND r.status NOT IN ('lost', 'contract_signed')) AS open
        FROM contact_roles r
        JOIN contacts c ON c.id = r.contact_id
        LEFT JOIN projects p ON p.id = r.scope_project_id
       WHERE r.organization_id = ${organizationId} AND r.role = 'lead'
         AND r.started_at > ${new Date(now.getTime() - windowDays * 86_400_000).toISOString()}::timestamptz
       ORDER BY r.started_at DESC`),
  );
  const times: number[] = [];
  const waiting: WaitingLead[] = [];
  for (const r of rows) {
    const started = new Date(iso(r.started_at)!);
    if (r.first_response) {
      times.push(slaMinutesBetween(started, new Date(iso(r.first_response)!), settings, closed));
    } else if (r.open) {
      const waited = slaMinutesBetween(started, now, settings, closed);
      waiting.push({
        roleId: r.id, name: r.full_name, projectName: r.project_name, startedAt: started.toISOString(),
        waitedMinutes: waited, breached: waited >= settings.targetMinutes,
      });
    }
  }
  waiting.sort((a, b) => b.waitedMinutes - a.waitedMinutes);
  return {
    settings,
    windowDays,
    leads: rows.length,
    responded: times.length,
    withinTarget: times.filter((t) => t <= settings.targetMinutes).length,
    medianMinutes: median(times),
    waiting,
  };
}
