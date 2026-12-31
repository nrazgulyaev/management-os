import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { baliDate } from "@/features/availability/villa-availability";
import {
  itemKey,
  type AttentionItem,
  type AttentionKind,
  type Severity,
} from "./attention-pure";
import { ATTENTION_HELP, type AttentionReason } from "@/features/direct-booking/stay-money-pure";
import { collectTurnoverSlaFlags } from "@/features/operations/turnover-sla-queries";

/**
 * Needs-attention signal sources. Each function is ONE read scoped to the
 * given organization (direct organization_id, or via villa/project -> project
 * organization_id where the table has no org column). Org comes from the
 * caller's session (requireOrgId) — never from client input.
 */

type Db = NonNullable<ReturnType<typeof getDb>>;

interface Row {
  id: string;
  title: string;
  detail: string | null;
  age_days: number | string | null;
  money_minor: string | number | null;
  currency: string | null;
  fingerprint: string | null;
  sev?: string | null;
  villa?: string | null;
  guest?: string | null;
}

function toItems(
  rows: Row[],
  kind: AttentionKind,
  href: (id: string) => string,
  severity: (r: Row, ageDays: number) => Severity,
): AttentionItem[] {
  return rows.map((r) => {
    const ageDays = Math.max(0, Number(r.age_days ?? 0) || 0);
    const money = r.money_minor === null || r.money_minor === undefined ? null : Number(r.money_minor);
    return {
      key: itemKey(kind, r.id),
      kind,
      entityId: r.id,
      title: r.title,
      detail: r.detail ?? "",
      href: href(r.id),
      severity: severity(r, ageDays),
      ageDays,
      moneyMinor: money !== null && Number.isFinite(money) && money > 0 ? money : null,
      currency: r.currency,
      fingerprint: r.fingerprint ?? "",
      villa: r.villa ?? null,
      guest: r.guest ?? null,
    };
  });
}

/** Owner formally disputed a statement -> payout paused. */
async function disputedStatements(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT s.id::text AS id,
             s.statement_code || ' · ' || o.display_name AS title,
             'Owner dispute open — payout is paused' AS detail,
             floor(extract(epoch FROM (now() - coalesce(s.owner_disputed_at, s.updated_at))) / 86400)::int AS age_days,
             s.net_payout_minor::text AS money_minor,
             s.currency,
             s.status || '|' || s.owner_state AS fingerprint
        FROM owner_statements s
        JOIN owners o ON o.id = s.owner_id AND o.organization_id = ${org}
       WHERE s.organization_id = ${org}
         AND s.owner_state = 'disputed'
         AND s.status <> 'voided'
       LIMIT 100`),
  );
  return toItems(rows, "statement_disputed", (id) => `/dashboard/finance/statements/${id}`, (_r, a) =>
    a >= 7 ? "critical" : "high",
  );
}

/** Draft/issued/approved statements that have sat for a week or more. */
async function stuckStatements(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT s.id::text AS id,
             s.statement_code || ' · ' || o.display_name AS title,
             CASE s.status
               WHEN 'draft' THEN 'Still a draft'
               WHEN 'issued' THEN 'Issued, waiting for approval'
               ELSE 'Approved, no payout line yet' END AS detail,
             floor(extract(epoch FROM (now() - coalesce(
               CASE s.status WHEN 'approved' THEN s.approved_at WHEN 'issued' THEN s.issued_at END,
               s.created_at))) / 86400)::int AS age_days,
             CASE WHEN s.net_payout_minor > 0 THEN s.net_payout_minor::text END AS money_minor,
             s.currency,
             s.status AS fingerprint
        FROM owner_statements s
        JOIN owners o ON o.id = s.owner_id AND o.organization_id = ${org}
       WHERE s.organization_id = ${org}
         AND s.status IN ('draft', 'issued', 'approved')
         AND s.owner_state <> 'disputed'
         AND coalesce(CASE s.status WHEN 'approved' THEN s.approved_at WHEN 'issued' THEN s.issued_at END, s.created_at)
               < now() - interval '7 days'
         AND (s.status <> 'approved' OR NOT EXISTS (
               SELECT 1 FROM payout_lines pl
                WHERE pl.statement_id = s.id AND pl.organization_id = ${org}
                  AND pl.status <> 'cancelled'))
       LIMIT 100`),
  );
  return toItems(rows, "statement_stuck", (id) => `/dashboard/finance/statements/${id}`, (_r, a) =>
    a >= 21 ? "high" : "medium",
  );
}

/** Payout lines failed, asked for by the owner, or pending/approved and past their date / a week old. */
async function stuckPayouts(db: Db, org: string, now: Date) {
  const today = baliDate(now);
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT pl.id::text AS id,
             o.display_name || ' · payout ' || pl.status AS title,
             CASE
               WHEN pl.status = 'failed' THEN 'Payout failed'
               WHEN pl.status = 'pending' AND pl.requested_at IS NOT NULL THEN 'The owner asks to withdraw this money'
               WHEN pl.scheduled_for IS NOT NULL AND pl.scheduled_for < ${today}::date THEN 'Past its scheduled date'
               ELSE 'Not paid after a week' END AS detail,
             floor(extract(epoch FROM (now() - coalesce(pl.scheduled_for::timestamptz, pl.updated_at))) / 86400)::int AS age_days,
             pl.amount_minor::text AS money_minor,
             pl.currency,
             pl.status AS fingerprint,
             pl.statement_id::text AS sev
        FROM payout_lines pl
        JOIN owners o ON o.id = pl.owner_id AND o.organization_id = ${org}
       WHERE pl.organization_id = ${org}
         AND (pl.status = 'failed'
              OR (pl.status = 'pending' AND pl.requested_at IS NOT NULL)
              OR (pl.status IN ('pending', 'approved')
                  AND ((pl.scheduled_for IS NOT NULL AND pl.scheduled_for < ${today}::date)
                       OR pl.created_at < now() - interval '7 days')))
       LIMIT 100`),
  );
  // Link to the statement explainer when the line has one, else the payouts list.
  const stmtByLine = new Map(rows.map((r) => [r.id, r.sev ?? null]));
  const items = toItems(rows, "payout_stuck", () => "/dashboard/finance/payouts", (r) =>
    r.fingerprint === "failed" ? "high" : "medium",
  );
  return items.map((i) => {
    const stmt = stmtByLine.get(i.entityId);
    return stmt ? { ...i, href: `/dashboard/finance/statements/${stmt}` } : i;
  });
}

/** Confirmed non-OTA bookings checking in within a week (or already in) with money still owed. */
async function unpaidBookings(db: Db, org: string, now: Date) {
  const today = baliDate(now);
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT b.id::text AS id,
             b.booking_code || ' · check-in ' || to_char(b.check_in, 'DD Mon') AS title,
             'Confirmed, balance not received' AS detail,
             greatest(0, (${today}::date - (b.created_at AT TIME ZONE 'Asia/Makassar')::date))::int AS age_days,
             round((b.gross_amount - coalesce(paid.total, 0)) * 100)::text AS money_minor,
             b.currency,
             b.status || '|' || to_char(b.check_in, 'YYYY-MM-DD') AS fingerprint,
             (b.check_in - ${today}::date)::text AS sev,
             v.unit_code AS villa,
             g.full_name AS guest
        FROM bookings b
        LEFT JOIN villas v ON v.id = b.villa_id
        LEFT JOIN guests g ON g.id = b.guest_id
        LEFT JOIN booking_channels c ON c.id = b.channel_id
        LEFT JOIN LATERAL (
          SELECT sum(bp.amount) AS total FROM booking_payments bp
           WHERE bp.booking_id = b.id AND bp.organization_id = ${org} AND bp.status = 'captured'
        ) paid ON true
       WHERE b.organization_id = ${org}
         AND b.status = 'confirmed'
         AND coalesce(c.type, 'direct') <> 'ota'
         AND b.check_in <= ${today}::date + 7
         AND b.check_out >= ${today}::date
         AND b.gross_amount > 0
         AND b.gross_amount - coalesce(paid.total, 0) > 0.5
       ORDER BY b.check_in
       LIMIT 100`),
  );
  const untilCheckIn = new Map(rows.map((r) => [r.id, Number(r.sev)]));
  return toItems(rows, "booking_unpaid", (id) => `/dashboard/bookings/${id}`, (r) => {
    const d = untilCheckIn.get(r.id) ?? 7;
    return d <= 1 ? "critical" : d <= 3 ? "high" : "medium";
  });
}

/** Open maintenance tickets (org via villa/project). */
async function maintenance(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT t.id::text AS id,
             t.ticket_code || ' · ' || t.title AS title,
             upper(t.severity) || ' · ' || t.status AS detail,
             floor(extract(epoch FROM (now() - t.reported_at)) / 86400)::int AS age_days,
             coalesce(t.estimated_cost_minor, 0)::text AS money_minor,
             t.currency,
             t.severity || '|' || t.status AS fingerprint,
             t.severity AS sev
        FROM maintenance_tickets t
        LEFT JOIN villas v ON v.id = t.villa_id
        JOIN projects p ON p.id = coalesce(v.project_id, t.project_id) AND p.organization_id = ${org}
       WHERE t.status IN ('open', 'triaged', 'scheduled', 'in_progress', 'waiting_parts')
         AND (t.severity IN ('p0', 'p1') OR t.reported_at < now() - interval '3 days')
       LIMIT 100`),
  );
  return toItems(rows, "maintenance_open", (id) => `/dashboard/operations/maintenance/${id}`, (r) =>
    r.sev === "p0" ? "critical" : r.sev === "p1" ? "high" : "medium",
  );
}

/** Damage reports not yet decided. */
async function damage(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT d.id::text AS id,
             d.title AS title,
             upper(d.severity) || ' · ' || d.status AS detail,
             floor(extract(epoch FROM (now() - d.created_at)) / 86400)::int AS age_days,
             coalesce(d.estimated_cost_minor, 0)::text AS money_minor,
             d.currency,
             d.severity || '|' || d.status AS fingerprint,
             d.severity AS sev
        FROM damage_reports d
        LEFT JOIN villas v ON v.id = d.villa_id
        JOIN projects p ON p.id = v.project_id AND p.organization_id = ${org}
       WHERE d.status IN ('open', 'under_review')
         AND d.created_at < now() - interval '2 days'
       LIMIT 100`),
  );
  return toItems(rows, "damage_open", () => "/dashboard/operations/damage-reports", (r) =>
    r.sev === "p0" || r.sev === "p1" ? "high" : "medium",
  );
}

/** Overdue operation tasks + overdue CRM follow-ups. */
async function overdueTasks(db: Db, org: string) {
  const ops = rowsOf<Row>(
    await db.execute(sql`
      SELECT t.id::text AS id,
             t.task_code || ' · ' || t.title AS title,
             'Due ' || to_char(t.due_at, 'DD Mon') || ' · ' || t.status AS detail,
             floor(extract(epoch FROM (now() - t.due_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             t.status || '|' || t.priority AS fingerprint,
             t.priority AS sev
        FROM operation_tasks t
       WHERE t.organization_id = ${org}
         AND t.due_at < now()
         AND t.status IN ('open', 'scheduled', 'in_progress', 'blocked', 'needs_review')
       LIMIT 100`),
  );
  const crm = rowsOf<Row>(
    await db.execute(sql`
      SELECT t.id::text AS id,
             t.title AS title,
             'Follow-up due ' || to_char(t.due_at, 'DD Mon') AS detail,
             floor(extract(epoch FROM (now() - t.due_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             t.status || '|' || t.priority AS fingerprint,
             t.priority AS sev
        FROM crm_tasks t
       WHERE t.organization_id = ${org}
         AND t.status = 'open'
         AND t.due_at < now()
       LIMIT 100`),
  );
  const sev = (r: Row): Severity => (r.sev === "urgent" ? "high" : r.sev === "high" ? "medium" : "low");
  return [
    ...toItems(ops, "task_overdue", (id) => `/dashboard/operations/tasks/${id}`, sev),
    ...toItems(crm, "task_overdue", () => `/dashboard/tasks`, sev),
  ];
}

/** Owner threads where the owner wrote last and nobody has replied for a day. */
async function ownerMessages(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT th.id::text AS id,
             o.display_name || ' · ' || th.subject AS title,
             CASE th.kind WHEN 'dispute' THEN 'Dispute thread — owner is waiting' ELSE 'Owner is waiting for a reply' END AS detail,
             floor(extract(epoch FROM (now() - last.sent_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             th.status || '|' || last.sent_at::text AS fingerprint,
             th.kind AS sev
        FROM owner_threads th
        JOIN owners o ON o.id = th.owner_id AND o.organization_id = ${org}
        JOIN LATERAL (
          SELECT m.actor_kind, m.sent_at FROM owner_messages m
           WHERE m.thread_id = th.id ORDER BY m.sent_at DESC LIMIT 1
        ) last ON true
       WHERE th.organization_id = ${org}
         AND th.status IN ('open', 'escalated')
         AND last.actor_kind = 'owner'
         AND last.sent_at < now() - interval '1 day'
       LIMIT 100`),
  );
  return toItems(rows, "owner_message", () => `/dashboard/owners/threads`, (r, a) =>
    r.sev === "dispute" || a >= 3 ? "high" : "medium",
  );
}

/** Guest conversations where the guest wrote last and nobody replied for 4h. */
async function guestMessages(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT th.id::text AS id,
             coalesce(th.subject, 'Conversation') || ' · ' || coalesce(th.primary_channel, 'chat') AS title,
             'Inbound message without a reply' AS detail,
             floor(extract(epoch FROM (now() - th.last_inbound_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             th.last_inbound_at::text AS fingerprint
        FROM conversation_threads th
       WHERE th.organization_id = ${org}
         AND th.status = 'active'
         AND th.last_inbound_at IS NOT NULL
         AND (th.last_outbound_at IS NULL OR th.last_outbound_at < th.last_inbound_at)
         AND th.last_inbound_at < now() - interval '4 hours'
       LIMIT 100`),
  );
  return toItems(rows, "guest_message", () => "/dashboard/concierge", (_r, a) => (a >= 2 ? "high" : "medium"));
}

/** Published low-rated reviews with no reply. */
async function reviews(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT r.id::text AS id,
             coalesce(r.reviewer_display_name, 'Guest') || ' · ' || r.rating::text || ' stars' AS title,
             'Low review with no response' AS detail,
             greatest(0, (current_date - coalesce(r.review_date, r.created_at::date)))::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             r.status AS fingerprint
        FROM guest_reviews r
       WHERE r.organization_id = ${org}
         AND r.status = 'published'
         AND r.rating IS NOT NULL AND r.rating <= 3.5
         AND (r.response_text IS NULL OR btrim(r.response_text) = '')
       LIMIT 100`),
  );
  return toItems(rows, "review_unanswered", () => "/dashboard/owner-intelligence/reviews", () => "medium");
}

/** Background jobs that failed in the last 24h (latest failure per job key). */
async function failedJobs(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT DISTINCT ON (jr.job_key) jr.id::text AS id,
             jr.job_key AS title,
             coalesce(left(jr.error_message, 140), 'Job run failed') AS detail,
             floor(extract(epoch FROM (now() - jr.started_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             jr.id::text AS fingerprint
        FROM job_runs jr
       WHERE jr.organization_id = ${org}
         AND jr.status = 'failed'
         AND jr.started_at > now() - interval '24 hours'
       ORDER BY jr.job_key, jr.started_at DESC
       LIMIT 50`),
  );
  return toItems(rows, "job_failed", (id) => `/dashboard/jobs/runs/${id}`, () => "medium");
}

/** Open guest commitments (staff promises) that are overdue or due within 2 hours. */
async function commitmentsDue(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT c.id::text AS id,
             left(c.text, 120) AS title,
             CASE WHEN c.due_at < now() THEN 'Promised to the guest — overdue since ' ELSE 'Promised to the guest — due ' END
               || to_char(c.due_at AT TIME ZONE 'Asia/Makassar', 'DD Mon HH24:MI')
               || coalesce(' · ' || b.booking_code, '') AS detail,
             floor(extract(epoch FROM (now() - c.due_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             c.status || '|' || c.due_at::text AS fingerprint,
             CASE WHEN c.due_at < now() THEN 'overdue' ELSE 'soon' END AS sev,
             c.booking_id::text AS booking_id
        FROM concierge_commitments c
        LEFT JOIN bookings b ON b.id = c.booking_id AND b.organization_id = ${org}
       WHERE c.organization_id = ${org}
         AND c.status = 'open'
         AND c.due_at IS NOT NULL
         AND c.due_at < now() + interval '2 hours'
       LIMIT 100`),
  );
  const bookingOf = new Map(rows.map((r) => [r.id, (r as Row & { booking_id?: string | null }).booking_id ?? null]));
  return toItems(
    rows,
    "commitment_due",
    (id) => {
      const bk = bookingOf.get(id);
      return bk ? `/dashboard/bookings/${bk}` : "/dashboard/concierge";
    },
    (r, a) => (r.sev === "overdue" ? (a >= 1 ? "high" : "medium") : "low"),
  );
}

/** Same-day turnovers not started / not inspected / not ready by the org turnover policy. */
async function turnoversAtRisk(_db: Db, org: string, now: Date): Promise<AttentionItem[]> {
  const flags = await collectTurnoverSlaFlags(org, now);
  // Snooze/dismiss actions require a uuid entity id; a villa-day has none when the
  // board row was never created, so derive a stable uuid from (villa, date).
  const uuidOf = (villaId: string, date: string) => {
    const h = createHash("md5").update(`turnover_at_risk:${villaId}:${date}`).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
  };
  return flags.map((f) => ({
    key: itemKey("turnover_at_risk", uuidOf(f.villaId, f.turnoverDate)),
    kind: "turnover_at_risk" as const,
    entityId: uuidOf(f.villaId, f.turnoverDate),
    title: f.title,
    detail: f.detail,
    href: "/dashboard/operations/turnovers",
    severity: f.severity,
    ageDays: 0,
    moneyMinor: null,
    currency: null,
    fingerprint: f.fingerprint,
  }));
}

/** Open alerts of the channel watcher. */
async function channelProblems(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT a.id::text AS id,
             a.title || coalesce(' · ' || coalesce(v.name, v.unit_code), '') AS title,
             coalesce(left(a.detail, 200), '') AS detail,
             floor(extract(epoch FROM (now() - a.opened_at)) / 86400)::int AS age_days,
             NULL::text AS money_minor,
             NULL::text AS currency,
             a.kind || '|' || a.opened_at::text AS fingerprint,
             a.kind AS sev
        FROM channel_alerts a
        LEFT JOIN villas v ON v.id = a.villa_id
       WHERE a.organization_id = ${org}
         AND a.resolved_at IS NULL
       LIMIT 100`),
  );
  return toItems(rows, "channel_alert", () => "/dashboard/channels/status", (r) =>
    r.sev === "double_booking" || r.sev === "disconnected" ? "critical" : r.sev === "drift" ? "medium" : "high",
  );
}

export interface SignalResult {
  items: AttentionItem[];
  /** Sources whose query failed — surfaced honestly in the UI. */
  failedSources: string[];
}

/** Money came in online and no booking could be made of it, or it came twice. */
async function paymentsForPerson(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT d.id::text AS id,
             d.deposit_code || coalesce(' · ' || h.check_in::text, '') AS title,
             d.attention AS detail,
             floor(extract(epoch FROM (now() - d.updated_at)) / 86400)::int AS age_days,
             d.amount_minor::text AS money_minor,
             d.currency,
             d.attention AS fingerprint,
             v.unit_code AS villa
        FROM direct_booking_deposits d
        LEFT JOIN direct_booking_holds h ON h.id = d.hold_id
        LEFT JOIN villas v ON v.id = h.villa_id
       WHERE d.organization_id = ${org} AND d.attention IS NOT NULL
       LIMIT 100`),
  );
  const items = toItems(rows, "payment_needs_person", (id) => `/dashboard/direct-bookings/deposits/${id}`, () => "critical");
  return items.map((i) => ({ ...i, detail: ATTENTION_HELP[i.detail as AttentionReason]?.title ?? "Payment needs a person" }));
}

/** Requests of the booking site that wait for an answer while their nights are held. */
async function bookingRequests(db: Db, org: string) {
  const rows = rowsOf<Row>(
    await db.execute(sql`
      SELECT r.id::text AS id,
             concat_ws(' ', r.guest_first_name, r.guest_last_name) || ' · ' || coalesce(h.quote_snapshot_json->'salesType'->>'name', v.name, v.unit_code)
               || ' · ' || to_char(h.check_in, 'DD Mon') || ' to ' || to_char(h.check_out, 'DD Mon') AS title,
             'The dates are held until ' || to_char(h.expires_at AT TIME ZONE 'Asia/Makassar', 'DD Mon HH24:MI') || ', then the request is lost' AS detail,
             floor(extract(epoch FROM (now() - r.created_at)) / 86400)::int AS age_days,
             h.total_minor::text AS money_minor,
             h.currency,
             r.status || '|' || h.expires_at::text AS fingerprint,
             CASE WHEN h.expires_at < now() + interval '6 hours' THEN 'soon' END AS sev
        FROM direct_booking_requests r
        JOIN direct_booking_holds h ON h.id = r.hold_id
        LEFT JOIN villas v ON v.id = h.villa_id
       WHERE r.organization_id = ${org}
         AND r.status IN ('submitted', 'under_review', 'approved')
         AND h.status = 'active' AND h.expires_at > now()
       ORDER BY h.expires_at
       LIMIT 100`),
  );
  return toItems(rows, "booking_request", (id) => `/dashboard/direct-bookings/requests/${id}`, (r) => (r.sev === "soon" ? "critical" : "high"));
}

export async function collectAttentionItems(
  organizationId: string,
  opts: { only?: AttentionKind[]; now?: Date } = {},
): Promise<SignalResult> {
  const db = getDb();
  if (!db) return { items: [], failedSources: ["database"] };
  const now = opts.now ?? new Date();
  const all: [AttentionKind, (db: Db, org: string, now: Date) => Promise<AttentionItem[]>][] = [
    ["statement_disputed", disputedStatements],
    ["statement_stuck", stuckStatements],
    ["payout_stuck", stuckPayouts],
    ["booking_unpaid", unpaidBookings],
    ["maintenance_open", maintenance],
    ["damage_open", damage],
    ["task_overdue", overdueTasks],
    ["owner_message", ownerMessages],
    ["guest_message", guestMessages],
    ["review_unanswered", reviews],
    ["job_failed", failedJobs],
    ["commitment_due", commitmentsDue],
    ["turnover_at_risk", turnoversAtRisk],
    ["channel_alert", channelProblems],
    ["payment_needs_person", paymentsForPerson],
    ["booking_request", bookingRequests],
  ];
  const sources = all.filter(([kind]) => !opts.only || opts.only.includes(kind));
  const settled = await Promise.allSettled(sources.map(([, fn]) => fn(db, organizationId, now)));
  const items: AttentionItem[] = [];
  const failedSources: string[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") items.push(...r.value);
    else {
      failedSources.push(sources[i][0]);
      console.error(`[attention] source ${sources[i][0]} failed:`, r.reason);
    }
  });
  return { items, failedSources };
}
