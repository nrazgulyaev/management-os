import "server-only";

import { unstable_cache } from "next/cache";
import { sql } from "drizzle-orm";
import { bookingGrossUsdSql } from "@/lib/money/booking-gross-usd";
import { getDb, rowsOf } from "@/lib/db/client";
// SHAPE-FIX-1 / DAILY-DIGEST P0 — rowsOf handles postgres-js Array shape.
// TODO(DB-SHAPE-CODEMOD-1): adjacent files in this module still pending full sweep.
import { requireOrgId } from "@/features/auth/require-org";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Sprint TASK-6-DATA-PART-2 — Mgmt OS Finance cabinet read aggregates.
 *
 * Statement generation is the full STATEMENT-1 sprint (PDF, auto-send,
 * approval workflow, owner-portal delivery). For this cabinet we
 * compose a DECORATIVE "computed statement preview" from real seeded
 * data so the operator sees what a generated statement *would* look
 * like, without inventing fake numbers.
 *
 * The `owner_statements` / `statement_lines` / `payout_lines` tables
 * exist but are empty in DEMO-2 — they get populated by
 * `runStatementGenerator()` which is out of scope for this sprint.
 * Once STATEMENT-1 ships, this module will swap to reading those
 * tables and the preview-mode logic below becomes dead code.
 *
 * Finance tables have no `organization_id` (they sit above the
 * multi-tenancy line, same as bookings) — reads are tenant-wide.
 *
 * FX + commission constants kept consistent with
 * `dashboard-cabinet-queries.ts` (PART-1).
 */

const FX_USD_TO_IDR = 15_800;
const OPERATOR_COMMISSION = 0.2;
const CHANNEL_FEE_PCT = 0.15;
const TAX_PCT = 0.11;
const EXPENSE_PCT = 0.08;

function usdToIdrMinor(usd: number): bigint {
  return BigInt(Math.round(usd * FX_USD_TO_IDR * 100));
}

/**
 * Null-safe "Month YYYY" label from a YYYY-MM-DD period_month. The column is
 * nullable (the mgmt-side generator in statement-generator.ts persists periodId
 * but never period_month), so callers that read raw owner_statements rows must
 * not assume a value — an unguarded `.split("-")` here crashed the whole
 * Finance cabinet list/detail for any tenant that issued a statement via the
 * mgmt "Issue statement" form. Falls back to an em-dash, mirroring
 * dashboard-cabinet-queries.ts.
 */
function periodMonthLabel(periodMonth: string | null | undefined): string {
  if (!periodMonth) return "—";
  const [y, m] = periodMonth.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return "—";
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { timeZone: APP_TIME_ZONE,
    month: "long",
    year: "numeric",
  });
}

export interface FinanceKpis {
  statementsPendingCount: number;
  payoutsAwaitingCount: number;
  totalNetMtdIdrMinor: bigint;
  avgStatementCycleDays: number | null;
}

export async function getFinanceKpis(): Promise<FinanceKpis> {
  const db = getDb();
  if (!db) {
    return {
      statementsPendingCount: 0,
      payoutsAwaitingCount: 0,
      totalNetMtdIdrMinor: 0n,
      avgStatementCycleDays: null,
    };
  }
  // TENANCY-FINANCE — scope every leg to the caller's org. bookings and
  // ownership_shares both carry organization_id; without these predicates
  // this aggregate scans (and leaks counts for) every tenant.
  const orgId = await requireOrgId().catch(() => null);
  if (!orgId) {
    return {
      statementsPendingCount: 0,
      payoutsAwaitingCount: 0,
      totalNetMtdIdrMinor: 0n,
      avgStatementCycleDays: null,
    };
  }
  // Statement tables are empty in DEMO-2. Approximate "pending statements"
  // by counting distinct owner × villa × month combinations that had
  // bookings in the current month — that's what *would* generate.
  // PERF (Phase 4): cache only the raw text row per-org for 120s; org resolved
  // OUTSIDE the cache, passed as a key-part. netMtdUsd arithmetic +
  // usdToIdrMinor() (→bigint) run live below — the cached row has zero bigint.
  const r = await unstable_cache(
    async () => {
      const cdb = getDb();
      if (!cdb) return null;
      const rows = await cdb.execute<{
        pending_statements: string;
        revenue_mtd: string;
      }>(sql`
    SELECT
      (SELECT COUNT(DISTINCT (os.owner_id, b.villa_id))::text
         FROM bookings b
         JOIN ownership_shares os ON os.villa_id = b.villa_id
        WHERE b.status IN ('confirmed','checked_in','checked_out')
          AND b.check_in >= date_trunc('month', CURRENT_DATE)::date
          AND os.status = 'active'
          AND b.organization_id = ${orgId}::uuid
          AND os.organization_id = ${orgId}::uuid) AS pending_statements,
      COALESCE((SELECT SUM(${bookingGrossUsdSql("b")})::text
         FROM bookings b
        WHERE b.status IN ('confirmed','checked_in','checked_out')
          AND b.check_in >= date_trunc('month', CURRENT_DATE)::date
          AND b.organization_id = ${orgId}::uuid), '0') AS revenue_mtd
  `);
      return (
        rowsOf<{
          pending_statements: string;
          revenue_mtd: string;
        }>(rows)[0] ?? null
      );
    },
    ["finance", "kpis", orgId],
    { revalidate: 120 },
  )();
  const grossMtdUsd = Number(r?.revenue_mtd ?? "0");
  const netMtdUsd = grossMtdUsd * (1 - OPERATOR_COMMISSION - CHANNEL_FEE_PCT - TAX_PCT - EXPENSE_PCT);
  return {
    statementsPendingCount: Number(r?.pending_statements ?? "0"),
    payoutsAwaitingCount: 0,
    totalNetMtdIdrMinor: usdToIdrMinor(Math.max(netMtdUsd, 0)),
    avgStatementCycleDays: null,
  };
}

export interface PayoutQueueRow {
  id: string;
  ownerName: string;
  amountIdrMinor: bigint;
  method: string;
  scheduledFor: string;
  status: "queued" | "scheduled" | "settled";
}

/** `payout_lines` empty — payouts get generated when statements approve. */
export async function getPayoutsQueue(): Promise<PayoutQueueRow[]> {
  return [];
}

export interface MaterialBridgeNudge {
  consumedBookingsCount: number;
  pendingValueIdrMinor: bigint;
}

/** No `inventory_consumption_events` rows seeded — empty state. */
export async function getMaterialUsageBridgeNudge(): Promise<MaterialBridgeNudge | null> {
  return null;
}

// =============================================================================
// STATEMENT-1 — Live readers backed by the real owner_statements engine.
// =============================================================================

export interface RealStatementRow {
  id: string;
  statementCode: string;
  ownerId: string;
  ownerName: string;
  villaId: string;
  villaCode: string | null;
  periodMonth: string;
  monthLabel: string;
  grossIdrMinor: bigint;
  netToOwnerIdrMinor: bigint;
  netToOwnerUsdMinor: bigint;
  status: string;
  contentHash: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  sentToEmail: string | null;
}

export async function listOwnerStatementsLive(opts?: {
  limit?: number;
}): Promise<RealStatementRow[]> {
  const db = getDb();
  if (!db) return [];
  const orgId = await requireOrgId();
  const rows = await db.execute<{
    id: string;
    statement_code: string;
    owner_id: string;
    owner_name: string;
    villa_id: string;
    villa_code: string | null;
    period_month: string;
    gross_minor: string;
    net_minor: string;
    net_usd_minor: string | null;
    status: string;
    content_hash: string | null;
    approved_at: string | null;
    sent_at: string | null;
    sent_to_email: string | null;
  }>(sql`
    SELECT s.id::text                AS id,
           s.statement_code           AS statement_code,
           s.owner_id::text           AS owner_id,
           o.display_name             AS owner_name,
           s.villa_id::text           AS villa_id,
           v.unit_code                AS villa_code,
           s.period_month::text       AS period_month,
           s.gross_revenue_minor::text AS gross_minor,
           s.net_payout_minor::text   AS net_minor,
           s.net_to_owner_usd_minor::text AS net_usd_minor,
           s.status                   AS status,
           s.content_hash             AS content_hash,
           s.approved_at::text        AS approved_at,
           s.sent_at::text            AS sent_at,
           s.sent_to_email            AS sent_to_email
      FROM owner_statements s
      LEFT JOIN owners o ON o.id = s.owner_id
      LEFT JOIN villas v ON v.id = s.villa_id
     WHERE s.organization_id = ${orgId}::uuid
     ORDER BY s.period_month DESC NULLS LAST, s.created_at DESC
     LIMIT ${opts?.limit ?? 25}
  `);
  return rowsOf<{
    id: string;
    statement_code: string;
    owner_id: string;
    owner_name: string;
    villa_id: string;
    villa_code: string | null;
    period_month: string;
    gross_minor: string;
    net_minor: string;
    net_usd_minor: string | null;
    status: string;
    content_hash: string | null;
    approved_at: string | null;
    sent_at: string | null;
    sent_to_email: string | null;
  }>(rows).map((r) => {
    // period_month is nullable (the mgmt-side generator persists periodId but
    // NOT period_month). A NULL would crash `.split("-")` and take down the
    // whole Finance cabinet list — guard via the null-safe label helper.
    const monthLabel = periodMonthLabel(r.period_month);
    return {
      id: r.id,
      statementCode: r.statement_code,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      villaId: r.villa_id,
      villaCode: r.villa_code,
      periodMonth: r.period_month,
      monthLabel,
      grossIdrMinor: BigInt(r.gross_minor ?? "0"),
      netToOwnerIdrMinor: BigInt(r.net_minor ?? "0"),
      netToOwnerUsdMinor: BigInt(r.net_usd_minor ?? "0"),
      status: r.status,
      contentHash: r.content_hash,
      approvedAt: r.approved_at,
      sentAt: r.sent_at,
      sentToEmail: r.sent_to_email,
    };
  });
}

export interface RealStatementDetailLine {
  id: string;
  lineType: string;
  category: string;
  description: string;
  amountIdrMinor: bigint;
}

export interface RealStatementDetail extends RealStatementRow {
  lines: RealStatementDetailLine[];
  commissionPct: number;
}

export async function getOwnerStatementDetail(
  statementId: string,
): Promise<RealStatementDetail | null> {
  const db = getDb();
  if (!db) return null;
  const orgId = await requireOrgId();
  const sRows = await db.execute<{
    id: string;
    statement_code: string;
    owner_id: string;
    owner_name: string;
    villa_id: string;
    villa_code: string | null;
    period_month: string;
    gross_minor: string;
    net_minor: string;
    net_usd_minor: string | null;
    status: string;
    content_hash: string | null;
    approved_at: string | null;
    sent_at: string | null;
    sent_to_email: string | null;
    commission_pct: string | null;
  }>(sql`
    SELECT s.id::text                AS id,
           s.statement_code           AS statement_code,
           s.owner_id::text           AS owner_id,
           o.display_name             AS owner_name,
           s.villa_id::text           AS villa_id,
           v.unit_code                AS villa_code,
           s.period_month::text       AS period_month,
           s.gross_revenue_minor::text AS gross_minor,
           s.net_payout_minor::text   AS net_minor,
           s.net_to_owner_usd_minor::text AS net_usd_minor,
           s.status                   AS status,
           s.content_hash             AS content_hash,
           s.approved_at::text        AS approved_at,
           s.sent_at::text            AS sent_at,
           s.sent_to_email            AS sent_to_email,
           s.operator_commission_pct::text AS commission_pct
      FROM owner_statements s
      LEFT JOIN owners o ON o.id = s.owner_id
      LEFT JOIN villas v ON v.id = s.villa_id
     WHERE s.id = ${statementId}::uuid
       AND s.organization_id = ${orgId}::uuid
     LIMIT 1
  `);
  const sr = rowsOf<{
    id: string;
    statement_code: string;
    owner_id: string;
    owner_name: string;
    villa_id: string;
    villa_code: string | null;
    period_month: string;
    gross_minor: string;
    net_minor: string;
    net_usd_minor: string | null;
    status: string;
    content_hash: string | null;
    approved_at: string | null;
    sent_at: string | null;
    sent_to_email: string | null;
    commission_pct: string | null;
  }>(sRows)[0];
  if (!sr) return null;

  const lRows = await db.execute<{
    id: string;
    line_type: string;
    category: string;
    description: string;
    amount_minor: string;
  }>(sql`
    SELECT sl.id::text          AS id,
           sl.line_type          AS line_type,
           sl.category           AS category,
           sl.description        AS description,
           sl.amount_minor::text AS amount_minor
      FROM statement_lines sl
      JOIN owner_statements s ON s.id = sl.statement_id
     WHERE sl.statement_id = ${statementId}::uuid
       AND s.organization_id = ${orgId}::uuid
     ORDER BY sl.sort_order ASC
  `);
  const lines = rowsOf<{
    id: string;
    line_type: string;
    category: string;
    description: string;
    amount_minor: string;
  }>(lRows).map((l) => ({
    id: l.id,
    lineType: l.line_type,
    category: l.category,
    description: l.description,
    amountIdrMinor: BigInt(l.amount_minor ?? "0"),
  }));

  // period_month is nullable (mgmt-side generator persists periodId only).
  // Guard the formatter so a NULL value can't crash the Finance detail card.
  const monthLabel = periodMonthLabel(sr.period_month);

  return {
    id: sr.id,
    statementCode: sr.statement_code,
    ownerId: sr.owner_id,
    ownerName: sr.owner_name,
    villaId: sr.villa_id,
    villaCode: sr.villa_code,
    periodMonth: sr.period_month,
    monthLabel,
    grossIdrMinor: BigInt(sr.gross_minor ?? "0"),
    netToOwnerIdrMinor: BigInt(sr.net_minor ?? "0"),
    netToOwnerUsdMinor: BigInt(sr.net_usd_minor ?? "0"),
    status: sr.status,
    contentHash: sr.content_hash,
    approvedAt: sr.approved_at,
    sentAt: sr.sent_at,
    sentToEmail: sr.sent_to_email,
    commissionPct: Number(sr.commission_pct ?? "0.2") * 100,
    lines,
  };
}


// =============================================================================
// DAILY-DIGEST-SPRINT-1 P2 — date-scoped financial activity for the Daily
// Digest agent.
// =============================================================================

export interface DigestFinancialActivityForDate {
  date: string;
  bookingRevenueUsd: number;     // gross_amount summed over bookings created on date
  statementsApprovedCount: number;
  statementsSentCount: number;
  payoutsQueuedCount: number;    // approximate — count of approved-but-not-sent
}

/**
 * Day's financial pulse — booking-side revenue created on the date,
 * statement approval / sending activity, payout queue depth.
 *
 * Aggregated in a single round-trip so the agent gets one tool call's
 * worth of context. Org-scoped: the bookings revenue subquery and all
 * three owner_statements subqueries AND `organization_id = input.orgId`
 * so the Daily Digest never reports another tenant's revenue / statement /
 * payout counts.
 */
export async function getFinancialActivityForDate(input: {
  orgId: string;
  date: string;
}): Promise<DigestFinancialActivityForDate> {
  const db = getDb();
  if (!db) {
    return {
      date: input.date,
      bookingRevenueUsd: 0,
      statementsApprovedCount: 0,
      statementsSentCount: 0,
      payoutsQueuedCount: 0,
    };
  }

  const rows = await db.execute<{
    booking_revenue: string;
    stmts_approved: string;
    stmts_sent: string;
    payouts_queued: string;
  }>(sql`
    SELECT
      (SELECT COALESCE(SUM(${bookingGrossUsdSql(null)}), 0)::text FROM bookings
        WHERE created_at::date = ${input.date}::date
          AND status IN ('confirmed','checked_in','checked_out')
          AND organization_id = ${input.orgId}::uuid) AS booking_revenue,
      (SELECT COUNT(*)::text FROM owner_statements
        WHERE approved_at::date = ${input.date}::date
          AND organization_id = ${input.orgId}::uuid) AS stmts_approved,
      (SELECT COUNT(*)::text FROM owner_statements
        WHERE sent_at::date = ${input.date}::date
          AND organization_id = ${input.orgId}::uuid) AS stmts_sent,
      (SELECT COUNT(*)::text FROM owner_statements
        WHERE status = 'approved' AND sent_at IS NULL
          AND organization_id = ${input.orgId}::uuid) AS payouts_queued
  `);
  const r = rowsOf<{
    booking_revenue: string;
    stmts_approved: string;
    stmts_sent: string;
    payouts_queued: string;
  }>(rows)[0];

  return {
    date: input.date,
    bookingRevenueUsd: Number(r?.booking_revenue ?? "0"),
    statementsApprovedCount: Number(r?.stmts_approved ?? "0"),
    statementsSentCount: Number(r?.stmts_sent ?? "0"),
    payoutsQueuedCount: Number(r?.payouts_queued ?? "0"),
  };
}
