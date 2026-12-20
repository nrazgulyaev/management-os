import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { env, isResendConfigured } from "@/lib/env";
import { sendDevOsEmail } from "@/lib/development/server/email";
import { loadOrgWhatsAppCredentials, getWhatsAppProviderForOrg } from "@/lib/whatsapp/org-credentials";
import { queueNotification } from "@/features/notifications/services";
import {
  CLOSING_LEAD_STATUSES,
  firstNameOf,
  insideWhatsAppWindow,
  isStopMessage,
  nextSendWindow,
  phoneDigits,
  renderTemplate,
  scheduleStep,
  slaMinutesBetween,
} from "@/lib/development/sales/nurture-pure";
import { firstResponseSql, getSlaSettings } from "./nurture";
import { listClosedDays } from "./deal-room";

/**
 * Lead nurture engine — runs per org from the `dev_os_lead_nurture` job
 * (every 10 min) and never needs a session. Order per run:
 *   1. WhatsApp STOP keywords → contact opt-out.
 *   2. Stop active enrollments: opted out / lead closed / lead replied.
 *   3. Send due steps (09:00–19:00 Bali only), at most MAX_SENDS per org.
 *   4. Speed-to-lead alerts for new leads past the SLA with no human touch.
 * Every send is claimed with a unique (enrollment, step) row first, so a
 * retried or overlapping run can't send the same step twice.
 */

type Db = NonNullable<ReturnType<typeof getDb>>;
const MAX_SENDS = 50;
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);
const digitsSql = (col: ReturnType<typeof sql>) => sql`regexp_replace(COALESCE(${col}, ''), '\\D', '', 'g')`;

export interface NurtureRunMetrics {
  optOuts: number;
  stopped: number;
  sent: number;
  dryRun: number;
  skipped: number;
  failed: number;
  deferred: number;
  completed: number;
  slaAlerts: number;
}

export function unsubscribeUrl(token: string): string {
  const base = (env.server.APP_BASE_URL ?? "https://development.arconique.com").replace(/\/+$/, "");
  return `${base}/unsubscribe/${token}`;
}

// 1 --------------------------------------------------------------------------
async function applyStopKeywords(db: Db, orgId: string): Promise<number> {
  const inbound = rowsOf<{ from_phone: string | null; body: string | null; occurred_at: unknown }>(
    await db.execute(sql`
      SELECT from_phone, body, occurred_at FROM whatsapp_messages
       WHERE organization_id = ${orgId} AND direction = 'inbound'
         AND occurred_at > now() - interval '2 days'`),
  );
  let n = 0;
  for (const m of inbound) {
    if (!isStopMessage(m.body)) continue;
    const d = phoneDigits(m.from_phone);
    if (!d) continue;
    const at = iso(m.occurred_at)!;
    const updated = rowsOf<{ id: string }>(
      await db.execute(sql`
        UPDATE contacts SET marketing_opt_out_at = ${at}::timestamptz, marketing_opt_out_source = 'whatsapp_stop', updated_at = now()
         WHERE organization_id = ${orgId}
           AND marketing_opt_out_at IS NULL
           AND COALESCE(marketing_opt_in_at, '-infinity'::timestamptz) < ${at}::timestamptz
           AND (${digitsSql(sql`whatsapp_phone`)} = ${d} OR ${digitsSql(sql`whatsapp`)} = ${d} OR ${digitsSql(sql`phone`)} = ${d})
        RETURNING id`),
    );
    n += updated.length;
  }
  return n;
}

// 2 --------------------------------------------------------------------------
async function stopFinishedEnrollments(db: Db, orgId: string): Promise<number> {
  const closing = sql.join(CLOSING_LEAD_STATUSES.map((s) => sql`${s}`), sql`, `);
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`
      WITH cand AS (
        SELECT e.id,
          CASE
            WHEN c.marketing_opt_out_at IS NOT NULL THEN 'opted_out'
            WHEN r.ended_at IS NOT NULL OR r.status IN (${closing}) THEN 'lead_closed'
            WHEN EXISTS (
              SELECT 1 FROM whatsapp_messages w
               WHERE w.organization_id = ${orgId} AND w.direction = 'inbound' AND w.occurred_at > e.enrolled_at
                 AND ${digitsSql(sql`w.from_phone`)} <> ''
                 AND ${digitsSql(sql`w.from_phone`)} IN (${digitsSql(sql`c.whatsapp_phone`)}, ${digitsSql(sql`c.whatsapp`)}, ${digitsSql(sql`c.phone`)})
            ) OR EXISTS (
              SELECT 1 FROM contact_interactions i
               WHERE i.contact_id = e.contact_id AND i.direction = 'inbound' AND i.occurred_at > e.enrolled_at
            ) THEN 'replied'
            WHEN s.archived_at IS NOT NULL THEN 'manual'
          END AS reason
          FROM nurture_enrollments e
          JOIN contacts c ON c.id = e.contact_id
          JOIN contact_roles r ON r.id = e.contact_role_id
          JOIN nurture_sequences s ON s.id = e.sequence_id
         WHERE e.organization_id = ${orgId} AND e.status = 'active'
      )
      UPDATE nurture_enrollments e
         SET status = 'stopped', stop_reason = cand.reason, stopped_at = now(), next_run_at = NULL
        FROM cand
       WHERE e.id = cand.id AND cand.reason IS NOT NULL
      RETURNING e.id`),
  );
  return rows.length;
}

// 3 --------------------------------------------------------------------------
interface DueRow {
  id: string;
  contact_id: string;
  contact_role_id: string;
  next_step_order: number;
  unsubscribe_token: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  whatsapp_phone: string | null;
  project_name: string | null;
  company: string;
  step_id: string | null;
  channel: string | null;
  subject: string | null;
  body: string | null;
  whatsapp_content_sid: string | null;
}

type Delivery = { status: "sent" | "dry_run" | "skipped" | "failed"; reason: string | null; recipient: string | null; externalId?: string | null };

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function deliverWhatsApp(db: Db, orgId: string, row: DueRow, text: string, now: Date): Promise<Delivery> {
  const d = phoneDigits(row.whatsapp_phone) ?? phoneDigits(row.whatsapp) ?? phoneDigits(row.phone);
  if (!d) return { status: "skipped", reason: "no_whatsapp_number", recipient: null };
  const to = `+${d}`;
  const provider = await getWhatsAppProviderForOrg(orgId);
  if (provider.name === "dry_run") return { status: "dry_run", reason: "dry_run", recipient: to };
  const creds = await loadOrgWhatsAppCredentials(orgId);
  if (!creds) return { status: "skipped", reason: "whatsapp_not_connected", recipient: to };

  const [last] = rowsOf<{ at: unknown }>(
    await db.execute(sql`
      SELECT max(occurred_at) AS at FROM whatsapp_messages
       WHERE organization_id = ${orgId} AND direction = 'inbound' AND ${digitsSql(sql`from_phone`)} = ${d}`),
  );
  const lastInbound = last?.at ? new Date(iso(last.at)!) : null;
  try {
    let res;
    if (insideWhatsAppWindow(lastInbound, now)) {
      res = await provider.sendMessage({ fromPhone: creds.fromNumber, toPhone: to, body: text });
    } else if (row.whatsapp_content_sid) {
      res = await provider.sendTemplateMessage({
        fromPhone: creds.fromNumber,
        toPhone: to,
        templateKey: row.whatsapp_content_sid,
        variables: { "1": firstNameOf(row.full_name), "2": row.project_name ?? row.company },
        language: "en",
      });
    } else {
      return { status: "skipped", reason: "needs_template", recipient: to };
    }
    if (res.status === "failed") return { status: "failed", reason: res.errorReason ?? "provider_failed", recipient: to };
    return { status: "sent", reason: null, recipient: to, externalId: res.externalMessageSid };
  } catch (err) {
    return { status: "failed", reason: err instanceof Error ? err.message.slice(0, 300) : "provider_error", recipient: to };
  }
}

async function deliverEmail(orgId: string, row: DueRow, subject: string, text: string, enrollmentId: string): Promise<Delivery> {
  const to = row.email?.trim();
  if (!to) return { status: "skipped", reason: "no_email", recipient: null };
  const unsub = unsubscribeUrl(row.unsubscribe_token);
  const bodyText = `${text}\n\n—\nDon't want these emails? Unsubscribe: ${unsub}`;
  const bodyHtml =
    `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a">` +
    escapeHtml(text).replace(/\n/g, "<br>") +
    `<p style="margin-top:28px;font-size:12px;color:#777">Don't want these emails? <a href="${escapeHtml(unsub)}" style="color:#777">Unsubscribe</a>.</p></div>`;
  const res = await sendDevOsEmail({
    to,
    toName: row.full_name,
    subject,
    bodyText,
    bodyHtml,
    fromName: row.company,
    headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    metadata: {
      triggerEntityType: "nurture_enrollment",
      triggerEntityId: enrollmentId,
      templateName: "lead_nurture",
      recipientContactId: row.contact_id,
      organizationId: orgId,
    },
  });
  if (res.status === "sent") return { status: "sent", reason: null, recipient: to, externalId: res.externalMessageId ?? null };
  if (res.status === "dry_run")
    return { status: "dry_run", reason: isResendConfigured() ? "dry_run" : "resend_not_configured", recipient: to };
  return { status: "failed", reason: res.errorReason, recipient: to };
}

async function sendDueSteps(db: Db, orgId: string, now: Date, m: NurtureRunMetrics): Promise<void> {
  const due = rowsOf<DueRow>(
    await db.execute(sql`
      SELECT e.id, e.contact_id, e.contact_role_id, e.next_step_order, e.unsubscribe_token,
             c.full_name, c.email, c.phone, c.whatsapp, c.whatsapp_phone,
             p.name AS project_name, COALESCE(o.display_name, o.name) AS company,
             st.id AS step_id, st.channel, st.subject, st.body, st.whatsapp_content_sid
        FROM nurture_enrollments e
        JOIN nurture_sequences s ON s.id = e.sequence_id AND s.is_active AND s.archived_at IS NULL
        JOIN contacts c ON c.id = e.contact_id
        JOIN contact_roles r ON r.id = e.contact_role_id
        LEFT JOIN projects p ON p.id = r.scope_project_id
        JOIN organizations o ON o.id = e.organization_id
        LEFT JOIN nurture_steps st ON st.sequence_id = e.sequence_id AND st.step_order = e.next_step_order
       WHERE e.organization_id = ${orgId} AND e.status = 'active'
         AND e.next_run_at IS NOT NULL AND e.next_run_at <= ${now.toISOString()}::timestamptz
       ORDER BY e.next_run_at
       LIMIT ${MAX_SENDS}`),
  );

  for (const row of due) {
    // No step at this position → the sequence is finished for this lead.
    if (!row.step_id || !row.channel || !row.body) {
      await db.execute(sql`
        UPDATE nurture_enrollments SET status = 'completed', completed_at = now(), next_run_at = NULL
         WHERE id = ${row.id} AND status = 'active'`);
      m.completed++;
      continue;
    }
    const windowAt = nextSendWindow(now);
    if (windowAt.getTime() > now.getTime()) {
      await db.execute(sql`UPDATE nurture_enrollments SET next_run_at = ${windowAt.toISOString()}::timestamptz WHERE id = ${row.id}`);
      m.deferred++;
      continue;
    }

    // Claim the step (idempotency): a second run finds the row and only advances.
    const claimed = rowsOf<{ id: string }>(
      await db.execute(sql`
        INSERT INTO nurture_sends (organization_id, enrollment_id, step_id, step_order, channel, status)
        VALUES (${orgId}, ${row.id}, ${row.step_id}, ${row.next_step_order}, ${row.channel}, 'sending')
        ON CONFLICT (enrollment_id, step_order) DO NOTHING
        RETURNING id`),
    );

    if (claimed[0]) {
      const values = { first_name: firstNameOf(row.full_name), full_name: row.full_name, project: row.project_name, company: row.company };
      const text = renderTemplate(row.body, values);
      const delivery =
        row.channel === "whatsapp"
          ? await deliverWhatsApp(db, orgId, row, text, now)
          : await deliverEmail(orgId, row, renderTemplate(row.subject || "A note from {{company}}", values), text, row.id);
      await db.execute(sql`
        UPDATE nurture_sends SET status = ${delivery.status}, reason = ${delivery.reason}, recipient = ${delivery.recipient},
               body = ${text}, external_id = ${delivery.externalId ?? null}
         WHERE id = ${claimed[0].id}`);
      if (delivery.status === "sent") {
        m.sent++;
        await db.execute(sql`
          INSERT INTO crm_activities (organization_id, subject_type, subject_id, kind, title, body, metadata, occurred_at)
          VALUES (${orgId}, 'lead', ${row.contact_role_id}, 'message',
                  ${`Follow-up step ${row.next_step_order} sent (${row.channel === "whatsapp" ? "WhatsApp" : "email"})`},
                  ${text}, ${JSON.stringify({ automated: true, enrollmentId: row.id })}::jsonb, now())`);
      } else if (delivery.status === "dry_run") m.dryRun++;
      else if (delivery.status === "skipped") m.skipped++;
      else m.failed++;
    }

    // Advance to the next step (or finish).
    const [next] = rowsOf<{ delay_hours: number }>(
      await db.execute(sql`
        SELECT st.delay_hours FROM nurture_steps st JOIN nurture_enrollments e ON e.sequence_id = st.sequence_id
         WHERE e.id = ${row.id} AND st.step_order = ${row.next_step_order + 1}`),
    );
    if (next) {
      const at = scheduleStep(now, Number(next.delay_hours));
      await db.execute(sql`
        UPDATE nurture_enrollments SET next_step_order = ${row.next_step_order + 1}, last_sent_at = now(),
               next_run_at = ${at.toISOString()}::timestamptz
         WHERE id = ${row.id} AND status = 'active'`);
    } else {
      await db.execute(sql`
        UPDATE nurture_enrollments SET next_step_order = ${row.next_step_order + 1}, last_sent_at = now(),
               status = 'completed', completed_at = now(), next_run_at = NULL
         WHERE id = ${row.id} AND status = 'active'`);
      m.completed++;
    }
  }
}

// 4 --------------------------------------------------------------------------
async function speedToLeadAlerts(db: Db, orgId: string, now: Date): Promise<number> {
  const settings = await getSlaSettings(orgId);
  if (!settings.alertsEnabled) return 0;
  const closed = new Set((await listClosedDays(orgId)).map((d) => d.date));
  const open = rowsOf<{ id: string; full_name: string; started_at: unknown; assigned_to: string | null; project_name: string | null }>(
    await db.execute(sql`
      SELECT r.id, c.full_name, r.started_at, r.assigned_to, p.name AS project_name
        FROM contact_roles r
        JOIN contacts c ON c.id = r.contact_id
        LEFT JOIN projects p ON p.id = r.scope_project_id
       WHERE r.organization_id = ${orgId} AND r.role = 'lead' AND r.ended_at IS NULL
         AND r.status NOT IN ('lost', 'contract_signed')
         -- Only fresh leads: never back-fill alerts for old backlog.
         AND r.started_at > now() - interval '3 days'
         AND NOT EXISTS (SELECT 1 FROM lead_sla_alerts a WHERE a.contact_role_id = r.id)
         AND ${firstResponseSql(orgId)} IS NULL`),
  );
  let n = 0;
  for (const r of open) {
    const waited = slaMinutesBetween(new Date(iso(r.started_at)!), now, settings, closed);
    if (waited < settings.targetMinutes) continue;
    const claimed = rowsOf<{ contact_role_id: string }>(
      await db.execute(sql`
        INSERT INTO lead_sla_alerts (contact_role_id, organization_id) VALUES (${r.id}, ${orgId})
        ON CONFLICT DO NOTHING RETURNING contact_role_id`),
    );
    if (!claimed[0]) continue;
    const title = `New lead waiting ${waited} min: ${r.full_name}`;
    const body = `${r.full_name}${r.project_name ? ` (${r.project_name})` : ""} has had no reply for ${waited} working minutes — over your ${settings.targetMinutes}-minute target.`;
    const common = {
      organizationId: orgId,
      channel: "in_app" as const,
      templateKey: "dev_lead_sla_breach",
      title,
      body,
      priority: "high" as const,
    };
    if (r.assigned_to) {
      await queueNotification({
        ...common, recipientType: "internal_user", recipientId: r.assigned_to,
        payload: { contactRoleId: r.id, href: `/development-os/sales/${r.id}` },
        dedupeKey: `lead-sla:${r.id}`,
      });
    } else {
      for (const role of ["sales_manager", "director"]) {
        await queueNotification({
          ...common, recipientType: "role",
          payload: { recipientRole: role, contactRoleId: r.id, href: `/development-os/sales/${r.id}` },
          dedupeKey: `lead-sla:${r.id}:${role}`,
        });
      }
    }
    n++;
  }
  return n;
}

export async function runLeadNurtureForOrg(orgId: string, now: Date = new Date()): Promise<NurtureRunMetrics> {
  const m: NurtureRunMetrics = { optOuts: 0, stopped: 0, sent: 0, dryRun: 0, skipped: 0, failed: 0, deferred: 0, completed: 0, slaAlerts: 0 };
  const db = getDb();
  if (!db) return m;
  m.optOuts = await applyStopKeywords(db, orgId);
  m.stopped = await stopFinishedEnrollments(db, orgId);
  await sendDueSteps(db, orgId, now, m);
  m.slaAlerts = await speedToLeadAlerts(db, orgId, now);
  return m;
}
