import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { CLOSING_LEAD_STATUSES, slaMinutesBetween, describeMinutes } from "@/lib/development/sales/nurture-pure";
import { baliToday } from "@/lib/development/sales/deal-room-pure";
import {
  ageLabel, countByKind, dealDeadlineUrgency, holdUrgency, leadWaitingUrgency, leftLabel,
  offerViewedUrgency, rankItems, repliedUrgency, taskUrgency,
  type MyDayItem, type MyDayKind,
} from "@/lib/development/sales/my-day-pure";
import { firstResponseSql, getSlaSettings } from "./nurture";
import { listClosedDays, listDeals } from "./deal-room";

/**
 * "My day" reads for Dev OS sales. Every query is filtered by the caller's
 * org (from requireOrgId()). `userId` = the logged-in user for "mine";
 * null = the whole team.
 *
 * "Mine": leads / roles where contact_roles.assigned_to = me (unassigned
 * leads are included in "mine" too, so nothing falls between people), tasks
 * where assignee_user_id = me, offers I created, holds I placed, deals whose
 * buyer has a role assigned to me.
 */

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const DEV = "/development-os";
const DEAL_DAYS_AHEAD = 5; // business days
const CLOSING = sql.join(CLOSING_LEAD_STATUSES.map((s) => sql`${s}`), sql`, `);

export interface MyDay {
  scope: "mine" | "team";
  generatedAt: string;
  slaTargetMinutes: number;
  items: MyDayItem[];
  counts: Record<MyDayKind, number>;
  /** Kinds whose read failed, so the page can say so instead of showing a false zero. */
  failed: MyDayKind[];
}

export async function getMyDay(organizationId: string, userId: string | null, now: Date = new Date()): Promise<MyDay> {
  const db = getDb();
  const empty: MyDay = {
    scope: userId ? "mine" : "team", generatedAt: now.toISOString(), slaTargetMinutes: 30,
    items: [], counts: countByKind([]), failed: [],
  };
  if (!db) return empty;
  const mineLead = userId ? sql`AND (r.assigned_to = ${userId} OR r.assigned_to IS NULL)` : sql``;
  const today = baliToday(now);
  const failed: MyDayKind[] = [];
  const guard = async (kind: MyDayKind, fn: () => Promise<MyDayItem[]>): Promise<MyDayItem[]> => {
    try { return await fn(); } catch (e) {
      console.error(`[my-day] ${kind} failed`, e);
      failed.push(kind);
      return [];
    }
  };
  const settings = await getSlaSettings(organizationId);

  const [waiting, replied, tasks, offers, deals, holds] = await Promise.all([
    // 1. New leads waiting for a first reply (same logic as speed-to-lead).
    guard("lead_waiting", async () => {
      const closed = new Set((await listClosedDays(organizationId)).map((d) => d.date));
      const rows = rowsOf<{ id: string; full_name: string; project_name: string | null; started_at: unknown; assigned_to: string | null; status: string }>(
        await db.execute(sql`
          SELECT r.id, c.full_name, p.name AS project_name, r.started_at, r.assigned_to, r.status
            FROM contact_roles r
            JOIN contacts c ON c.id = r.contact_id
            LEFT JOIN projects p ON p.id = r.scope_project_id
           WHERE r.organization_id = ${organizationId} AND r.role = 'lead' AND r.ended_at IS NULL
             AND r.status NOT IN (${CLOSING}, 'cold')
             AND r.started_at > ${new Date(now.getTime() - 30 * 86_400_000).toISOString()}::timestamptz
             AND ${firstResponseSql(organizationId)} IS NULL
             ${mineLead}
           ORDER BY r.started_at ASC
           LIMIT 200`),
      );
      return rows.map((r) => {
        const waited = slaMinutesBetween(new Date(iso(r.started_at)), now, settings, closed);
        const late = waited >= settings.targetMinutes;
        return {
          key: `lead:${r.id}`, kind: "lead_waiting" as const,
          title: r.full_name,
          detail: `${r.project_name ?? "No project"} · waiting ${describeMinutes(waited)} (target ${describeMinutes(settings.targetMinutes)})`,
          href: `${DEV}/sales/${r.id}`, urgency: leadWaitingUrgency(waited, settings.targetMinutes), late,
          leadRoleId: r.id, leadStatus: r.status, leadName: r.full_name, taskId: null, unassigned: r.assigned_to === null,
        };
      });
    }),

    // 6. Follow-up stopped because the buyer replied and nobody has answered since.
    guard("replied", async () => {
      const rows = rowsOf<{ role_id: string; full_name: string; stopped_at: unknown; sequence_name: string; assigned_to: string | null; status: string }>(
        await db.execute(sql`
          SELECT DISTINCT ON (r.id) r.id AS role_id, c.full_name, e.stopped_at, s.name AS sequence_name, r.assigned_to, r.status
            FROM nurture_enrollments e
            JOIN contact_roles r ON r.id = e.contact_role_id AND r.organization_id = ${organizationId}
            JOIN contacts c ON c.id = r.contact_id
            JOIN nurture_sequences s ON s.id = e.sequence_id
           WHERE e.organization_id = ${organizationId} AND e.stop_reason = 'replied'
             AND e.stopped_at > ${new Date(now.getTime() - 7 * 86_400_000).toISOString()}::timestamptz
             AND r.ended_at IS NULL AND r.status NOT IN (${CLOSING})
             AND NOT EXISTS (
               SELECT 1 FROM crm_activities a
                WHERE a.organization_id = ${organizationId}
                  AND ((a.subject_type = 'lead' AND a.subject_id = r.id) OR (a.subject_type = 'contact' AND a.subject_id = r.contact_id))
                  AND a.kind IN ('call', 'email', 'message', 'status_change')
                  AND COALESCE(a.metadata->>'automated', 'false') <> 'true'
                  AND a.occurred_at > e.stopped_at)
             AND NOT EXISTS (
               SELECT 1 FROM contact_interactions i
                WHERE i.contact_id = r.contact_id AND i.direction = 'outbound'
                  AND i.interaction_type <> 'ai_draft' AND i.occurred_at > e.stopped_at)
             ${mineLead}
           ORDER BY r.id, e.stopped_at DESC
           LIMIT 100`),
      );
      return rows.map((r) => {
        const hours = (now.getTime() - new Date(iso(r.stopped_at)).getTime()) / 3_600_000;
        return {
          key: `replied:${r.role_id}`, kind: "replied" as const,
          title: r.full_name,
          detail: `Replied to "${r.sequence_name}" ${ageLabel(hours)} — call them`,
          href: `${DEV}/sales/${r.role_id}`, urgency: repliedUrgency(hours), late: false,
          leadRoleId: r.role_id, leadStatus: r.status, leadName: r.full_name, taskId: null, unassigned: r.assigned_to === null,
        };
      });
    }),

    // 2. Tasks due today / overdue (Bali day).
    guard("task", async () => {
      const nextDay = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const rows = rowsOf<{
        id: string; title: string; due_at: unknown; priority: string; subject_type: string; subject_id: string;
        lead_role_id: string | null; lead_status: string | null; person: string | null; assignee_user_id: string | null;
      }>(
        await db.execute(sql`
          SELECT t.id, t.title, t.due_at, t.priority, t.subject_type, t.subject_id, t.assignee_user_id,
                 COALESCE(lr.id, cr.id) AS lead_role_id, COALESCE(lr.status, cr.status) AS lead_status, COALESCE(c1.full_name, c2.full_name) AS person
            FROM crm_tasks t
            LEFT JOIN contact_roles lr ON t.subject_type = 'lead' AND lr.id = t.subject_id AND lr.organization_id = ${organizationId}
            LEFT JOIN contacts c1 ON c1.id = lr.contact_id
            LEFT JOIN LATERAL (
              SELECT r2.id, r2.contact_id, r2.status FROM contact_roles r2
               WHERE t.subject_type = 'contact' AND r2.contact_id = t.subject_id AND r2.organization_id = ${organizationId}
                 AND r2.role = 'lead' AND r2.ended_at IS NULL
               ORDER BY r2.started_at DESC LIMIT 1) cr ON true
            LEFT JOIN contacts c2 ON c2.id = cr.contact_id
           WHERE t.organization_id = ${organizationId} AND t.status = 'open' AND t.due_at IS NOT NULL
             AND t.due_at < ${`${nextDay}T00:00:00+08:00`}::timestamptz
             ${userId ? sql`AND t.assignee_user_id = ${userId}` : sql``}
           ORDER BY t.due_at ASC
           LIMIT 200`),
      );
      return rows.map((r) => {
        const dueDay = new Date(new Date(iso(r.due_at)).getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
        const late = dueDay < today;
        return {
          key: `task:${r.id}`, kind: "task" as const,
          title: r.title,
          detail: `${r.person ? `${r.person} · ` : ""}${late ? `overdue since ${dueDay}` : "due today"}${r.priority === "high" ? " · high priority" : ""}`,
          href: r.lead_role_id ? `${DEV}/sales/${r.lead_role_id}` : r.subject_type === "deal" ? `${DEV}/sales/deals` : null,
          urgency: taskUrgency(dueDay, today, r.priority), late,
          leadRoleId: r.lead_role_id, leadStatus: r.lead_status, leadName: r.person, taskId: r.id, unassigned: r.assignee_user_id === null,
        };
      });
    }),

    // 3. Offers the buyer opened recently (hot signal).
    guard("offer_viewed", async () => {
      const rows = rowsOf<{ id: string; buyer_name: string | null; unit_label: string; view_count: number; last_viewed_at: unknown }>(
        await db.execute(sql`
          SELECT o.id, o.buyer_name, COALESCE(v.name, v.unit_code) || ' · ' || v.unit_code AS unit_label, o.view_count, o.last_viewed_at
            FROM sales_offers o
            JOIN villas v ON v.id = o.villa_id
            JOIN projects p ON p.id = v.project_id
           WHERE o.organization_id = ${organizationId} AND p.organization_id = ${organizationId}
             AND o.revoked_at IS NULL AND o.valid_until > now()
             AND o.last_viewed_at > ${new Date(now.getTime() - 72 * 3_600_000).toISOString()}::timestamptz
             ${userId ? sql`AND o.created_by = ${userId}` : sql``}
           ORDER BY o.last_viewed_at DESC
           LIMIT 100`),
      );
      return rows.map((r) => {
        const hours = (now.getTime() - new Date(iso(r.last_viewed_at)).getTime()) / 3_600_000;
        return {
          key: `offer:${r.id}`, kind: "offer_viewed" as const,
          title: `${r.buyer_name ?? "A buyer"} opened the offer for ${r.unit_label}`,
          detail: `Last opened ${ageLabel(hours)} · ${r.view_count} view${r.view_count === 1 ? "" : "s"}`,
          href: `${DEV}/sales/units`, urgency: offerViewedUrgency(hours), late: false,
          leadRoleId: null, leadStatus: null, leadName: null, taskId: null, unassigned: false,
        };
      });
    }),

    // 4. Deal Room deadlines: overdue or within N business days.
    guard("deal_deadline", async () => {
      const { deals } = await listDeals(organizationId);
      let mine: Set<string> | null = null;
      if (userId) {
        mine = new Set(
          rowsOf<{ id: string }>(
            await db.execute(sql`
              SELECT cg.id FROM contract_groups cg
               WHERE cg.organization_id = ${organizationId}
                 AND EXISTS (SELECT 1 FROM contact_roles cr
                              WHERE cr.contact_id = cg.contact_id AND cr.organization_id = ${organizationId}
                                AND cr.assigned_to = ${userId})`),
          ).map((r) => r.id),
        );
      }
      const out: MyDayItem[] = [];
      for (const d of deals) {
        if (mine && !mine.has(d.id)) continue;
        const k = d.room.keyDates.find((x) => x.overdue || x.bizDaysLeft <= DEAL_DAYS_AHEAD);
        if (!k) continue;
        out.push({
          key: `deal:${d.id}`, kind: "deal_deadline",
          title: `${d.buyer} · ${d.unit}`,
          detail: `${k.label} — ${k.overdue ? `overdue (${k.date})` : `${k.date}, ${k.bizDaysLeft} business day${k.bizDaysLeft === 1 ? "" : "s"} left`}`,
          href: `${DEV}/contracts/${d.id}#deal-room`, urgency: dealDeadlineUrgency(k.bizDaysLeft, k.overdue), late: k.overdue,
          leadRoleId: null, leadStatus: null, leadName: null, taskId: null, unassigned: false,
        });
      }
      return out;
    }),

    // 5. Unit holds expiring in 48 h (or expired within the last 7 days).
    guard("hold_expiring", async () => {
      const rows = rowsOf<{ villa_id: string; unit_label: string; project_name: string; hold_until: unknown; hold_note: string | null }>(
        await db.execute(sql`
          SELECT u.villa_id, COALESCE(v.name, v.unit_code) || ' · ' || v.unit_code AS unit_label,
                 p.name AS project_name, u.hold_until, u.hold_note
            FROM unit_sales_controls u
            JOIN villas v ON v.id = u.villa_id
            JOIN projects p ON p.id = v.project_id
           WHERE u.organization_id = ${organizationId} AND p.organization_id = ${organizationId}
             AND u.hold_until IS NOT NULL
             AND u.hold_until < ${new Date(now.getTime() + 48 * 3_600_000).toISOString()}::timestamptz
             AND u.hold_until > ${new Date(now.getTime() - 7 * 86_400_000).toISOString()}::timestamptz
             ${userId ? sql`AND u.held_by = ${userId}` : sql``}
           ORDER BY u.hold_until ASC
           LIMIT 100`),
      );
      return rows.map((r) => {
        const hoursLeft = (new Date(iso(r.hold_until)).getTime() - now.getTime()) / 3_600_000;
        return {
          key: `hold:${r.villa_id}`, kind: "hold_expiring" as const,
          title: `${r.unit_label} (${r.project_name})`,
          detail: `Hold ${leftLabel(hoursLeft)}${r.hold_note ? ` · ${r.hold_note}` : ""} — extend or release`,
          href: `${DEV}/sales/units`, urgency: holdUrgency(hoursLeft), late: hoursLeft <= 0,
          leadRoleId: null, leadStatus: null, leadName: null, taskId: null, unassigned: false,
        };
      });
    }),
  ]);

  const items = rankItems([...waiting, ...replied, ...tasks, ...offers, ...deals, ...holds]);
  return {
    scope: userId ? "mine" : "team", generatedAt: now.toISOString(), slaTargetMinutes: settings.targetMinutes,
    items, counts: countByKind(items), failed,
  };
}

/** Lead facts the debrief form needs (org-checked). */
export async function getDebriefLead(
  organizationId: string,
  roleId: string,
): Promise<{ roleId: string; contactId: string; name: string; status: string } | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = rowsOf<{ id: string; contact_id: string; full_name: string; status: string }>(
    await db.execute(sql`
      SELECT r.id, r.contact_id, c.full_name, r.status
        FROM contact_roles r JOIN contacts c ON c.id = r.contact_id
       WHERE r.id = ${roleId} AND r.role = 'lead' AND r.organization_id = ${organizationId}`),
  );
  return r ? { roleId: r.id, contactId: r.contact_id, name: r.full_name, status: r.status } : null;
}
