import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  daysBetween,
  buildTalkingPoints,
  normalizeLang,
  type BriefInputs,
  type Period,
  type UpdateFacts,
  type UpdateLang,
  type UpdateStatus,
  type UpdateText,
} from "@/lib/development/investor-updates/update-pure";

/**
 * Investor-update reads. Server-only (NOT "use server") — every read filters by
 * organization. Portal readers additionally scope by the investor id and only
 * ever return the frozen `sent_snapshot`.
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}
const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

export async function ownProjectName(orgId: string, projectId: string): Promise<string | null> {
  const [r] = rowsOf<{ name: string }>(await db().execute(sql`SELECT name FROM projects WHERE id = ${projectId} AND organization_id = ${orgId}`));
  return r?.name ?? null;
}

// ---------------------------------------------------------------------------
// Facts — only real rows of this org + project
// ---------------------------------------------------------------------------
export async function collectFacts(orgId: string, projectId: string, period: Period, now: Date = new Date()): Promise<UpdateFacts | null> {
  const d = db();
  const [proj] = rowsOf<{ name: string; status: string; target_handover_date: string | null }>(
    await d.execute(sql`SELECT name, status, target_handover_date::text FROM projects WHERE id = ${projectId} AND organization_id = ${orgId}`),
  );
  if (!proj) return null;
  const { start, end } = period;
  const endTs = sql`(${end}::date + 1)`; // exclusive upper bound

  const ms = rowsOf<{ name: string; status: string; target_date: string; actual_date: string | null }>(
    await d.execute(sql`
      SELECT name, status, target_date::text, actual_date::text
        FROM milestones WHERE project_id = ${projectId} AND organization_id = ${orgId}
       ORDER BY target_date`),
  );
  const isDone = (m: { status: string }) => m.status === "done";
  const completedInPeriod = ms.filter((m) => isDone(m) && (m.actual_date ?? m.target_date) >= start && (m.actual_date ?? m.target_date) <= end);
  const overdueList = ms.filter((m) => !isDone(m) && m.target_date <= end);
  const upcoming = ms.filter((m) => !isDone(m) && m.target_date > end).slice(0, 5);

  const [bud] = rowsOf<{ b: string }>(
    await d.execute(sql`
      SELECT coalesce(sum(budgeted_amount_usd_minor),0)::text b FROM dev_budget_lines
       WHERE project_id = ${projectId} AND organization_id = ${orgId} AND superseded_at IS NULL`),
  );
  const [spend] = rowsOf<{ to_date: string; in_period: string }>(
    await d.execute(sql`
      SELECT coalesce(sum(amount_usd_minor) FILTER (WHERE transaction_date <= ${end}::date),0)::text to_date,
             coalesce(sum(amount_usd_minor) FILTER (WHERE transaction_date BETWEEN ${start}::date AND ${end}::date),0)::text in_period
        FROM dev_transactions
       WHERE project_id = ${projectId} AND organization_id = ${orgId} AND direction = 'outflow'`),
  );

  const [units] = rowsOf<{ c: number }>(await d.execute(sql`SELECT count(*)::int c FROM villas v JOIN projects p ON p.id = v.project_id WHERE v.project_id = ${projectId} AND p.organization_id = ${orgId}`));
  const [sg] = rowsOf<{ in_n: number; in_v: string; tot_n: number; tot_v: string }>(
    await d.execute(sql`
      SELECT count(*) FILTER (WHERE first_signed_at >= ${start}::date AND first_signed_at < ${endTs})::int in_n,
             coalesce(sum(total_contract_value_usd_minor) FILTER (WHERE first_signed_at >= ${start}::date AND first_signed_at < ${endTs}),0)::text in_v,
             count(*) FILTER (WHERE first_signed_at < ${endTs})::int tot_n,
             coalesce(sum(total_contract_value_usd_minor) FILTER (WHERE first_signed_at < ${endTs}),0)::text tot_v
        FROM contract_groups
       WHERE project_id = ${projectId} AND organization_id = ${orgId}
         AND first_signed_at IS NOT NULL AND status <> 'cancelled'`),
  );
  const [rec] = rowsOf<{ r: string }>(
    await d.execute(sql`
      SELECT coalesce(sum(cm.paid_amount_usd_minor),0)::text r
        FROM contract_milestones cm JOIN contract_groups cg ON cg.id = cm.contract_group_id
       WHERE cg.project_id = ${projectId} AND cg.organization_id = ${orgId} AND cm.organization_id = ${orgId}
         AND cm.paid_at >= ${start}::date AND cm.paid_at < ${endTs}`),
  );
  const [resv] = rowsOf<{ c: number }>(
    await d.execute(sql`
      SELECT count(*)::int c FROM reservations r JOIN projects p ON p.id = r.project_id
       WHERE r.project_id = ${projectId} AND p.organization_id = ${orgId} AND r.status IN ('pending_payment','active')`),
  );

  const [cap] = rowsOf<{ committed: string }>(
    await d.execute(sql`
      SELECT coalesce(sum(committed_amount_usd_minor),0)::text committed FROM capital_commitments
       WHERE project_id = ${projectId} AND organization_id = ${orgId} AND status <> 'cancelled'`),
  );
  const [dd] = rowsOf<{ rp: string; rt: string; oc: number; om: string }>(
    await d.execute(sql`
      SELECT coalesce(sum(dr.amount_usd_minor) FILTER (WHERE dr.status = 'received' AND dr.received_at >= ${start}::date AND dr.received_at < ${endTs}),0)::text rp,
             coalesce(sum(dr.amount_usd_minor) FILTER (WHERE dr.status = 'received' AND dr.received_at < ${endTs}),0)::text rt,
             count(*) FILTER (WHERE dr.status IN ('requested','overdue'))::int oc,
             coalesce(sum(dr.amount_usd_minor) FILTER (WHERE dr.status IN ('requested','overdue')),0)::text om
        FROM capital_drawdowns dr JOIN capital_commitments cc ON cc.id = dr.commitment_id
       WHERE cc.project_id = ${projectId} AND cc.organization_id = ${orgId}`),
  );
  const [dist] = rowsOf<{ in_n: number; in_v: string; tot_v: string }>(
    await d.execute(sql`
      SELECT count(*) FILTER (WHERE declared_at >= ${start}::date AND declared_at < ${endTs})::int in_n,
             coalesce(sum(total_amount_usd_minor) FILTER (WHERE declared_at >= ${start}::date AND declared_at < ${endTs}),0)::text in_v,
             coalesce(sum(total_amount_usd_minor) FILTER (WHERE declared_at < ${endTs}),0)::text tot_v
        FROM distributions
       WHERE project_id = ${projectId} AND organization_id = ${orgId} AND status IN ('declared','executing','completed')`),
  );

  const risks = rowsOf<{ title: string; risk_score: number; mitigation_status: string | null }>(
    await d.execute(sql`
      SELECT title, risk_score, mitigation_status FROM project_risks
       WHERE project_id = ${projectId} AND organization_id = ${orgId} AND closed_at IS NULL
       ORDER BY risk_score DESC NULLS LAST, created_at DESC`),
  );
  const decisions = rowsOf<{ title: string; decision_date: string }>(
    await d.execute(sql`
      SELECT title, decision_date::text FROM project_decisions
       WHERE project_id = ${projectId} AND organization_id = ${orgId}
         AND decision_date BETWEEN ${start}::date AND ${end}::date
       ORDER BY decision_date DESC LIMIT 3`),
  );

  return {
    v: 1,
    projectName: proj.name,
    projectStatus: proj.status,
    handoverTarget: proj.target_handover_date,
    period,
    generatedAt: now.toISOString(),
    milestones: {
      total: ms.length,
      done: ms.filter(isDone).length,
      inProgress: ms.filter((m) => m.status === "in_progress").length,
      atRisk: ms.filter((m) => m.status === "at_risk" || m.status === "slipped").length,
      overdue: overdueList.length,
      completedInPeriod: completedInPeriod.map((m) => ({ name: m.name, date: m.actual_date ?? m.target_date })),
      upcoming: upcoming.map((m) => ({ name: m.name, date: m.target_date, status: m.status })),
      overdueList: overdueList.slice(0, 5).map((m) => ({ name: m.name, date: m.target_date })),
    },
    budget: { budgetedMinor: n(bud?.b), spentToDateMinor: n(spend?.to_date), spentInPeriodMinor: n(spend?.in_period) },
    sales: {
      totalUnits: n(units?.c),
      signedInPeriod: n(sg?.in_n),
      signedValueInPeriodMinor: n(sg?.in_v),
      signedTotal: n(sg?.tot_n),
      signedValueTotalMinor: n(sg?.tot_v),
      receiptsInPeriodMinor: n(rec?.r),
      activeReservations: n(resv?.c),
    },
    capital: {
      committedMinor: n(cap?.committed),
      receivedInPeriodMinor: n(dd?.rp),
      receivedToDateMinor: n(dd?.rt),
      outstandingCount: n(dd?.oc),
      outstandingMinor: n(dd?.om),
      distributionsInPeriodCount: n(dist?.in_n),
      distributionsInPeriodMinor: n(dist?.in_v),
      distributionsToDateMinor: n(dist?.tot_v),
    },
    risks: {
      openCount: risks.length,
      top: risks.slice(0, 3).map((r) => ({ title: r.title, score: n(r.risk_score), mitigation: r.mitigation_status })),
    },
    decisions: decisions.map((x) => ({ title: x.title, date: x.decision_date })),
  };
}

// ---------------------------------------------------------------------------
// Dev OS reads
// ---------------------------------------------------------------------------
export interface UpdateRow {
  id: string;
  projectId: string;
  projectName: string;
  year: number;
  quarter: number;
  status: UpdateStatus;
  draftMode: "template" | "ai_polish";
  aiNote: string | null;
  updatedAt: string;
  approvedAt: string | null;
  approvedByName: string | null;
  sentAt: string | null;
  sentByName: string | null;
  recipients: number;
  opened: number;
}

interface RawUpdate {
  id: string;
  project_id: string;
  project_name: string;
  period_year: number;
  period_quarter: number;
  status: UpdateStatus;
  draft_mode: "template" | "ai_polish";
  ai_note: string | null;
  updated_at: string;
  approved_at: string | null;
  approved_by_name: string | null;
  sent_at: string | null;
  sent_by_name: string | null;
  recipients: number;
  opened: number;
}

const mapRow = (r: RawUpdate): UpdateRow => ({
  id: r.id,
  projectId: r.project_id,
  projectName: r.project_name,
  year: r.period_year,
  quarter: r.period_quarter,
  status: r.status,
  draftMode: r.draft_mode,
  aiNote: r.ai_note,
  updatedAt: r.updated_at,
  approvedAt: r.approved_at,
  approvedByName: r.approved_by_name,
  sentAt: r.sent_at,
  sentByName: r.sent_by_name,
  recipients: n(r.recipients),
  opened: n(r.opened),
});

const SELECT_UPDATE = sql`
  SELECT u.id, u.project_id, p.name AS project_name, u.period_year, u.period_quarter, u.status, u.draft_mode, u.ai_note,
         u.updated_at::text, u.approved_at::text, ab.full_name AS approved_by_name,
         u.sent_at::text, sb.full_name AS sent_by_name,
         (SELECT count(*)::int FROM investor_update_deliveries x WHERE x.update_id = u.id) AS recipients,
         (SELECT count(*)::int FROM investor_update_deliveries x WHERE x.update_id = u.id AND x.read_at IS NOT NULL) AS opened
    FROM investor_updates u
    JOIN projects p ON p.id = u.project_id AND p.organization_id = u.organization_id
    LEFT JOIN app_users ab ON ab.id = u.approved_by
    LEFT JOIN app_users sb ON sb.id = u.sent_by`;

export async function listUpdates(orgId: string): Promise<UpdateRow[]> {
  return rowsOf<RawUpdate>(
    await db().execute(sql`${SELECT_UPDATE} WHERE u.organization_id = ${orgId} ORDER BY u.period_year DESC, u.period_quarter DESC, p.name`),
  ).map(mapRow);
}

export interface UpdateDetail extends UpdateRow {
  period: Period;
  facts: UpdateFacts;
  bodies: Record<UpdateLang, UpdateText>;
  factsGeneratedAt: string;
  sentSnapshot: { bodies: Record<UpdateLang, UpdateText>; facts: UpdateFacts } | null;
  deliveries: { investorCode: string; investorName: string; language: string; emailTo: string | null; emailStatus: string; emailDetail: string | null; readAt: string | null }[];
}

export async function getUpdate(orgId: string, id: string): Promise<UpdateDetail | null> {
  const [r] = rowsOf<RawUpdate & { facts: UpdateFacts; bodies: Record<UpdateLang, UpdateText>; facts_generated_at: string; sent_snapshot: UpdateDetail["sentSnapshot"]; period_start: string; period_end: string }>(
    await db().execute(sql`
      SELECT s.*, u2.facts, u2.bodies, u2.facts_generated_at::text, u2.sent_snapshot, u2.period_start::text, u2.period_end::text
        FROM (${SELECT_UPDATE} WHERE u.id = ${id} AND u.organization_id = ${orgId}) s
        JOIN investor_updates u2 ON u2.id = s.id`),
  );
  if (!r) return null;
  const deliveries = rowsOf<{ investor_code: string; legal_name: string; language: string; email_to: string | null; email_status: string; email_detail: string | null; read_at: string | null }>(
    await db().execute(sql`
      SELECT i.investor_code, i.legal_name, x.language, x.email_to, x.email_status, x.email_detail, x.read_at::text
        FROM investor_update_deliveries x JOIN investors i ON i.id = x.investor_id AND i.organization_id = x.organization_id
       WHERE x.update_id = ${id} AND x.organization_id = ${orgId} ORDER BY i.legal_name`),
  );
  return {
    ...mapRow(r),
    period: { ...r.facts.period, start: r.period_start, end: r.period_end },
    facts: r.facts,
    bodies: r.bodies,
    factsGeneratedAt: r.facts_generated_at,
    sentSnapshot: r.sent_snapshot,
    deliveries: deliveries.map((x) => ({ investorCode: x.investor_code, investorName: x.legal_name, language: x.language, emailTo: x.email_to, emailStatus: x.email_status, emailDetail: x.email_detail, readAt: x.read_at })),
  };
}

export async function listProjectsForUpdates(orgId: string): Promise<{ id: string; name: string }[]> {
  return rowsOf<{ id: string; name: string }>(await db().execute(sql`SELECT id, name FROM projects WHERE organization_id = ${orgId} ORDER BY name`));
}

/** Investors (same org) with a non-cancelled commitment in the project. */
export async function listRecipients(orgId: string, projectId: string) {
  return rowsOf<{ id: string; investor_code: string; legal_name: string; contact_email: string | null; reporting_language: string }>(
    await db().execute(sql`
      SELECT DISTINCT i.id, i.investor_code, i.legal_name, i.contact_email, i.reporting_language
        FROM capital_commitments cc JOIN investors i ON i.id = cc.investor_id
       WHERE cc.project_id = ${projectId} AND cc.organization_id = ${orgId} AND i.organization_id = ${orgId}
         AND cc.status <> 'cancelled' AND i.status <> 'exited'`),
  ).map((r) => ({ id: r.id, code: r.investor_code, name: r.legal_name, email: r.contact_email, lang: normalizeLang(r.reporting_language) }));
}

// ---------------------------------------------------------------------------
// Investor-portal reads (sent snapshot only, scoped to the investor)
// ---------------------------------------------------------------------------
export interface PortalUpdateItem {
  id: string;
  projectName: string;
  periodLabel: string;
  title: string;
  sentAt: string;
  read: boolean;
}

export async function listSentUpdatesForInvestor(investorId: string, lang: UpdateLang): Promise<PortalUpdateItem[]> {
  const rows = rowsOf<{ id: string; project_name: string; period_year: number; period_quarter: number; sent_at: string; read_at: string | null; sent_snapshot: { bodies: Record<UpdateLang, UpdateText> } }>(
    await db().execute(sql`
      SELECT u.id, p.name AS project_name, u.period_year, u.period_quarter, u.sent_at::text, x.read_at::text, u.sent_snapshot
        FROM investor_update_deliveries x
        JOIN investor_updates u ON u.id = x.update_id AND u.organization_id = x.organization_id
        JOIN investors i ON i.id = x.investor_id AND i.organization_id = u.organization_id
        JOIN projects p ON p.id = u.project_id AND p.organization_id = u.organization_id
       WHERE x.investor_id = ${investorId} AND u.status = 'sent'
       ORDER BY u.sent_at DESC`),
  );
  return rows.map((r) => ({
    id: r.id,
    projectName: r.project_name,
    periodLabel: `Q${r.period_quarter} ${r.period_year}`,
    title: (r.sent_snapshot.bodies[lang] ?? r.sent_snapshot.bodies.en).title,
    sentAt: r.sent_at,
    read: !!r.read_at,
  }));
}

export async function countUnreadUpdatesForInvestor(investorId: string): Promise<number> {
  const [r] = rowsOf<{ c: number }>(
    await db().execute(sql`
      SELECT count(*)::int c FROM investor_update_deliveries x JOIN investor_updates u ON u.id = x.update_id
       WHERE x.investor_id = ${investorId} AND u.status = 'sent' AND x.read_at IS NULL`),
  );
  return n(r?.c);
}

export async function getSentUpdateForInvestor(investorId: string, updateId: string, lang: UpdateLang) {
  const [r] = rowsOf<{ id: string; project_name: string; period_year: number; period_quarter: number; sent_at: string; sent_snapshot: { bodies: Record<UpdateLang, UpdateText>; facts: UpdateFacts } }>(
    await db().execute(sql`
      SELECT u.id, p.name AS project_name, u.period_year, u.period_quarter, u.sent_at::text, u.sent_snapshot
        FROM investor_update_deliveries x
        JOIN investor_updates u ON u.id = x.update_id AND u.organization_id = x.organization_id
        JOIN projects p ON p.id = u.project_id AND p.organization_id = u.organization_id
       WHERE x.investor_id = ${investorId} AND x.update_id = ${updateId} AND u.status = 'sent'`),
  );
  if (!r) return null;
  const text = r.sent_snapshot.bodies[lang] ?? r.sent_snapshot.bodies.en;
  return { id: r.id, projectName: r.project_name, periodLabel: `Q${r.period_quarter} ${r.period_year}`, sentAt: r.sent_at, title: text.title, body: text.body, facts: r.sent_snapshot.facts };
}

export async function markUpdateRead(investorId: string, updateId: string): Promise<void> {
  await db().execute(sql`UPDATE investor_update_deliveries SET read_at = now() WHERE investor_id = ${investorId} AND update_id = ${updateId} AND read_at IS NULL`);
}

// ---------------------------------------------------------------------------
// Pre-call brief (real data only)
// ---------------------------------------------------------------------------
export interface InvestorBrief {
  investor: { id: string; name: string; code: string; language: string; kycStatus: string; email: string | null };
  commitments: { code: string; projectName: string | null; committedMinor: number; calledMinor: number; outstandingMinor: number; status: string }[];
  totals: { committedMinor: number; calledMinor: number; distributedMinor: number };
  outstandingCalls: { commitmentCode: string; projectName: string | null; drawdownNumber: number; amountMinor: number; dueDate: string; status: string; daysOverdue: number }[];
  recentDistributions: { projectName: string | null; amountMinor: number; date: string }[];
  openRequests: { code: string; type: string; status: string; submittedAt: string; amountMinor: number | null }[];
  lastComms: { type: string; direction: string | null; at: string; subject: string | null }[];
  commsNote: string | null;
  upcoming: { date: string; label: string }[];
  talkingPoints: string[];
}

export async function getInvestorBrief(orgId: string, investorId: string, now: Date = new Date()): Promise<InvestorBrief | null> {
  const d = db();
  const today = now.toISOString().slice(0, 10);
  const [inv] = rowsOf<{ id: string; legal_name: string; investor_code: string; reporting_language: string; kyc_status: string; contact_email: string | null; contact_id: string | null }>(
    await d.execute(sql`SELECT id, legal_name, investor_code, reporting_language, kyc_status, contact_email, contact_id FROM investors WHERE id = ${investorId} AND organization_id = ${orgId}`),
  );
  if (!inv) return null;

  const commitments = rowsOf<{ id: string; code: string; project_id: string | null; project_name: string | null; committed: string; called: string; outstanding: string; status: string }>(
    await d.execute(sql`
      SELECT cc.id, cc.commitment_code AS code, cc.project_id, p.name AS project_name, cc.committed_amount_usd_minor::text committed, cc.status,
             coalesce((SELECT sum(amount_usd_minor) FROM capital_drawdowns dr WHERE dr.commitment_id = cc.id AND dr.status = 'received'),0)::text called,
             coalesce((SELECT sum(amount_usd_minor) FROM capital_drawdowns dr WHERE dr.commitment_id = cc.id AND dr.status IN ('requested','overdue')),0)::text outstanding
        FROM capital_commitments cc LEFT JOIN projects p ON p.id = cc.project_id AND p.organization_id = cc.organization_id
       WHERE cc.investor_id = ${investorId} AND cc.organization_id = ${orgId} AND cc.status <> 'cancelled'
       ORDER BY cc.created_at`),
  );

  const calls = rowsOf<{ code: string; project_name: string | null; drawdown_number: number; amount: string; due_date: string; status: string }>(
    await d.execute(sql`
      SELECT cc.commitment_code AS code, p.name AS project_name, dr.drawdown_number, dr.amount_usd_minor::text amount, dr.due_date::text, dr.status
        FROM capital_drawdowns dr JOIN capital_commitments cc ON cc.id = dr.commitment_id
        LEFT JOIN projects p ON p.id = cc.project_id AND p.organization_id = cc.organization_id
       WHERE cc.investor_id = ${investorId} AND cc.organization_id = ${orgId} AND dr.status IN ('requested','overdue')
       ORDER BY dr.due_date`),
  );
  const outstandingCalls = calls.map((c) => ({
    commitmentCode: c.code, projectName: c.project_name, drawdownNumber: c.drawdown_number, amountMinor: n(c.amount), dueDate: c.due_date, status: c.status,
    daysOverdue: Math.max(0, daysBetween(c.due_date, today)),
  }));

  const dists = rowsOf<{ project_name: string | null; amount: string; at: string }>(
    await d.execute(sql`
      SELECT p.name AS project_name, da.total_amount_usd_minor::text amount, coalesce(da.executed_at, d.completed_at, d.declared_at)::date::text AS at
        FROM distribution_allocations da
        JOIN capital_commitments cc ON cc.id = da.commitment_id
        JOIN distributions d ON d.id = da.distribution_id
        LEFT JOIN projects p ON p.id = d.project_id AND p.organization_id = d.organization_id
       WHERE cc.investor_id = ${investorId} AND cc.organization_id = ${orgId} AND d.organization_id = ${orgId}
         AND da.status = 'executed'
       ORDER BY coalesce(da.executed_at, d.completed_at, d.declared_at) DESC`),
  );

  const reqs = rowsOf<{ request_code: string; request_type: string; status: string; submitted_at: string; amount: string | null }>(
    await d.execute(sql`
      SELECT request_code, request_type, status, submitted_at::text, requested_amount_minor::text amount
        FROM investor_portal_requests
       WHERE investor_id = ${investorId} AND organization_id = ${orgId} AND status IN ('submitted','under_review')
       ORDER BY submitted_at`),
  );

  let lastComms: InvestorBrief["lastComms"] = [];
  let commsNote: string | null = null;
  if (inv.contact_id) {
    lastComms = rowsOf<{ interaction_type: string; direction: string | null; occurred_at: string; subject: string | null }>(
      await d.execute(sql`
        SELECT interaction_type, direction, occurred_at::text, subject FROM contact_interactions
         WHERE contact_id = ${inv.contact_id} AND organization_id = ${orgId}
         ORDER BY occurred_at DESC LIMIT 5`),
    ).map((x) => ({ type: x.interaction_type, direction: x.direction, at: x.occurred_at, subject: x.subject }));
    if (lastComms.length === 0) commsNote = "No logged communications for this investor's contact.";
  } else commsNote = "This investor is not linked to a contact, so no communications are shown.";

  const projectIds = [...new Set(commitments.map((c) => c.project_id).filter((x): x is string => !!x))];
  const upcoming: InvestorBrief["upcoming"] = outstandingCalls.filter((c) => c.daysOverdue === 0).map((c) => ({ date: c.dueDate, label: `Capital call #${c.drawdownNumber} due — ${c.projectName ?? c.commitmentCode}` }));
  if (projectIds.length) {
    const horizon = new Date(now.getTime() + 60 * 86_400_000).toISOString().slice(0, 10);
    const ms = rowsOf<{ name: string; target_date: string; project_name: string }>(
      await d.execute(sql`
        SELECT m.name, m.target_date::text, p.name AS project_name FROM milestones m JOIN projects p ON p.id = m.project_id
         WHERE m.organization_id = ${orgId} AND p.organization_id = ${orgId} AND m.project_id IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)})
           AND m.status <> 'done' AND m.target_date BETWEEN ${today}::date AND ${horizon}::date ORDER BY m.target_date LIMIT 5`),
    );
    for (const m of ms) upcoming.push({ date: m.target_date, label: `Milestone — ${m.name} (${m.project_name})` });
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  const unread = rowsOf<{ title: string; sent_at: string; bodies: Record<UpdateLang, UpdateText> }>(
    await d.execute(sql`
      SELECT u.sent_at::date::text AS sent_at, u.sent_snapshot->'bodies' AS bodies, '' AS title
        FROM investor_update_deliveries x JOIN investor_updates u ON u.id = x.update_id
       WHERE x.investor_id = ${investorId} AND x.organization_id = ${orgId} AND u.status = 'sent' AND x.read_at IS NULL
       ORDER BY u.sent_at DESC`),
  );

  const lastDist = dists[0];
  const inputs: BriefInputs = {
    overdueCalls: outstandingCalls.filter((c) => c.daysOverdue > 0).map((c) => ({ projectName: c.projectName ?? c.commitmentCode, drawdownNumber: c.drawdownNumber, amountMinor: c.amountMinor, daysOverdue: c.daysOverdue })),
    dueSoonCalls: outstandingCalls
      .map((c) => ({ projectName: c.projectName ?? c.commitmentCode, drawdownNumber: c.drawdownNumber, amountMinor: c.amountMinor, dueDate: c.dueDate, daysUntil: -daysBetween(c.dueDate, today) }))
      .filter((c) => c.daysUntil >= 0 && c.daysUntil <= 14),
    lastDistribution: lastDist ? { projectName: lastDist.project_name, amountMinor: n(lastDist.amount), date: lastDist.at, daysAgo: daysBetween(lastDist.at, today) } : null,
    openRequests: reqs.map((r) => ({ code: r.request_code, type: r.request_type.replace(/_/g, " "), submittedAt: r.submitted_at, daysOpen: Math.max(0, daysBetween(r.submitted_at, today)) })),
    kycStatus: inv.kyc_status,
    unreadUpdates: unread.map((u) => ({ title: (u.bodies?.en ?? { title: "Quarterly update" }).title, sentAt: u.sent_at })),
  };

  return {
    investor: { id: inv.id, name: inv.legal_name, code: inv.investor_code, language: inv.reporting_language, kycStatus: inv.kyc_status, email: inv.contact_email },
    commitments: commitments.map((c) => ({ code: c.code, projectName: c.project_name, committedMinor: n(c.committed), calledMinor: n(c.called), outstandingMinor: n(c.outstanding), status: c.status })),
    totals: {
      committedMinor: commitments.reduce((s, c) => s + n(c.committed), 0),
      calledMinor: commitments.reduce((s, c) => s + n(c.called), 0),
      distributedMinor: dists.reduce((s, x) => s + n(x.amount), 0),
    },
    outstandingCalls,
    recentDistributions: dists.slice(0, 3).map((x) => ({ projectName: x.project_name, amountMinor: n(x.amount), date: x.at })),
    openRequests: reqs.map((r) => ({ code: r.request_code, type: r.request_type.replace(/_/g, " "), status: r.status, submittedAt: r.submitted_at, amountMinor: r.amount ? n(r.amount) : null })),
    lastComms,
    commsNote,
    upcoming: upcoming.slice(0, 6),
    talkingPoints: buildTalkingPoints(inputs),
  };
}
