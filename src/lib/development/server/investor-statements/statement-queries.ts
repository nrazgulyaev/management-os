import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import {
  buildInvestorStatement,
  distributionBreakdown,
  legacyEntry,
  movementEntry,
  summarizeWithholding,
  type InvestorStatement,
  type StatementEntry,
  type WalletMeta,
  type WithholdingRow,
  type WithholdingSummary,
} from "./statement-pure";

/**
 * Investor capital-account statement readers (wave 9).
 *
 * Every reader takes an EXPLICIT (organizationId, investorId) pair and
 * verifies the investor row belongs to that org before touching a ledger,
 * so the same code serves both the investor portal (investor from the
 * portal session) and Dev OS (org from requireOrgId). Callers must never
 * pass a client-supplied org.
 */

export interface StatementInvestor {
  id: string;
  code: string;
  legalName: string;
  contactId: string | null;
  taxResidency: string | null;
  organizationName: string;
}

export async function loadStatementInvestor(
  organizationId: string,
  investorId: string,
): Promise<StatementInvestor | null> {
  const db = requireDb();
  const r = rowsOf<{
    id: string; investor_code: string; legal_name: string; contact_id: string | null;
    tax_residency: string | null; org_name: string;
  }>(
    await db.execute(sql`
      SELECT i.id, i.investor_code, i.legal_name, i.contact_id, i.tax_residency, o.name AS org_name
      FROM investors i
      JOIN organizations o ON o.id = i.organization_id
      WHERE i.id = ${investorId} AND i.organization_id = ${organizationId}
      LIMIT 1
    `),
  )[0];
  if (!r) return null;
  return {
    id: r.id,
    code: r.investor_code,
    legalName: r.legal_name,
    contactId: r.contact_id,
    taxResidency: r.tax_residency,
    organizationName: r.org_name,
  };
}

/** Capital-account statement for [from, to]; null when the investor is not in this org. */
export async function loadInvestorStatement(
  organizationId: string,
  investorId: string,
  from: string,
  to: string,
): Promise<InvestorStatement | null> {
  const db = requireDb();
  const inv = await loadStatementInvestor(organizationId, investorId);
  if (!inv) return null;

  const wallets = rowsOf<{
    wallet_id: string; commitment_id: string; commitment_code: string;
    project_id: string | null; project_name: string | null;
  }>(
    await db.execute(sql`
      SELECT w.id AS wallet_id, cc.id AS commitment_id, cc.commitment_code,
             cc.project_id, p.name AS project_name
      FROM investor_wallets w
      JOIN capital_commitments cc ON cc.id = w.commitment_id
      LEFT JOIN projects p ON p.id = cc.project_id AND p.organization_id = ${organizationId}
      WHERE cc.investor_id = ${investorId}
        AND cc.organization_id = ${organizationId}
        AND w.organization_id = ${organizationId}
    `),
  );
  const metas: WalletMeta[] = wallets.map((w) => ({
    walletId: w.wallet_id,
    commitmentId: w.commitment_id,
    commitmentCode: w.commitment_code,
    projectId: w.project_id,
    projectName: w.project_name,
  }));
  if (metas.length === 0) return buildInvestorStatement([], [], from, to);

  const ids = sql.join(metas.map((m) => sql`${m.walletId}`), sql`, `);
  const [tx, mv] = await Promise.all([
    db.execute(sql`
      SELECT id, wallet_id, transaction_type, amount_usd_minor, description, occurred_at, distribution_id
      FROM wallet_transactions
      WHERE organization_id = ${organizationId} AND wallet_id IN (${ids})
    `),
    db.execute(sql`
      SELECT id, wallet_id, movement_type, affects_balance, amount_minor, status, reason, effected_at,
             related_distribution_id
      FROM wallet_movements
      WHERE organization_id = ${organizationId} AND investor_id = ${investorId} AND wallet_id IN (${ids})
    `),
  ]);

  const entries: StatementEntry[] = [];
  for (const r of rowsOf<{
    id: string; wallet_id: string; transaction_type: string; amount_usd_minor: string | bigint;
    description: string | null; occurred_at: string | Date; distribution_id: string | null;
  }>(tx)) {
    entries.push(legacyEntry({
      id: r.id, walletId: r.wallet_id, transactionType: r.transaction_type,
      amountUsdMinor: BigInt(r.amount_usd_minor), description: r.description,
      occurredAt: new Date(r.occurred_at), distributionId: r.distribution_id,
    }));
  }
  for (const r of rowsOf<{
    id: string; wallet_id: string; movement_type: string; affects_balance: string;
    amount_minor: string | bigint; status: string; reason: string | null;
    effected_at: string | Date; related_distribution_id: string | null;
  }>(mv)) {
    const e = movementEntry({
      id: r.id, walletId: r.wallet_id, movementType: r.movement_type, affectsBalance: r.affects_balance,
      amountMinor: BigInt(r.amount_minor), status: r.status, reason: r.reason,
      effectedAt: new Date(r.effected_at), relatedDistributionId: r.related_distribution_id,
    });
    if (e) entries.push(e);
  }
  return buildInvestorStatement(entries, metas, from, to);
}

/**
 * Withholding recorded in the tax register against this investor.
 *
 * Source: dev_transactions classified with a withholding-class (PPh) tax
 * type (same matcher as the bukti potong register: type_key/display_name
 * contains "pph"/"withhold"). A row is attributed to the investor only when
 * its counterparty is the investor: counterparty_contact_id = investor's
 * contact, OR counterparty_name equals the investor's legal name
 * (case/whitespace-insensitive). Nothing is inferred or computed: gross =
 * recorded amount, withheld = recorded tax_amount_minor, rate = the rate on
 * the tax type.
 */
export async function loadInvestorWithholding(
  organizationId: string,
  investorId: string,
  from: string,
  to: string,
): Promise<WithholdingSummary | null> {
  const db = requireDb();
  const inv = await loadStatementInvestor(organizationId, investorId);
  if (!inv) return null;

  const rows = rowsOf<{
    id: string; transaction_date: string; transaction_code: string; description: string;
    tax_type_id: string; display_name: string; rate_percentage: string;
    amount_usd_minor: string | bigint; tax_amount_minor: string | bigint | null;
    related_distribution_id: string | null;
  }>(
    await db.execute(sql`
      SELECT t.id, t.transaction_date::text AS transaction_date, t.transaction_code, t.description,
             tt.id AS tax_type_id, tt.display_name, tt.rate_percentage::text AS rate_percentage,
             t.amount_usd_minor, t.tax_amount_minor, t.related_distribution_id
      FROM dev_transactions t
      JOIN tax_types tt ON tt.id = t.tax_type_id
      WHERE t.organization_id = ${organizationId}
        AND t.transaction_date >= ${from}::date AND t.transaction_date <= ${to}::date
        AND (lower(tt.type_key || ' ' || tt.display_name) LIKE '%pph%'
             OR lower(tt.type_key || ' ' || tt.display_name) LIKE '%withhold%')
        AND lower(tt.type_key || ' ' || tt.display_name) NOT LIKE '%ppn%'
        AND lower(tt.type_key || ' ' || tt.display_name) NOT LIKE '%vat%'
        AND (
          (${inv.contactId}::uuid IS NOT NULL AND t.counterparty_contact_id = ${inv.contactId}::uuid)
          OR lower(btrim(t.counterparty_name)) = lower(btrim(${inv.legalName}))
        )
    `),
  );
  const mapped: WithholdingRow[] = rows.map((r) => ({
    id: r.id,
    date: r.transaction_date,
    code: r.transaction_code,
    description: r.description,
    taxTypeId: r.tax_type_id,
    taxTypeName: r.display_name,
    ratePercent: r.rate_percentage,
    grossUsdMinor: BigInt(r.amount_usd_minor),
    withheldUsdMinor: BigInt(r.tax_amount_minor ?? 0),
    relatedDistributionId: r.related_distribution_id,
  }));
  return summarizeWithholding(mapped, from, to);
}

/** Aggregate pool + my stored allocation → read-only breakdown of how it was computed. */
export async function loadDistributionBreakdown(
  organizationId: string,
  investorId: string,
  distributionId: string,
) {
  const db = requireDb();
  const mine = rowsOf<{
    distribution_type: string; total_amount_usd_minor: string | bigint;
    commitment_code: string; capital_return: string | bigint; profit: string | bigint; total: string | bigint;
    outstanding: string | bigint; share_pct: string; status: string;
  }>(
    await db.execute(sql`
      SELECT d.distribution_type, d.total_amount_usd_minor, cc.commitment_code,
             a.capital_return_amount_usd_minor AS capital_return, a.profit_amount_usd_minor AS profit,
             a.total_amount_usd_minor AS total,
             a.outstanding_capital_at_declare_usd_minor AS outstanding,
             a.profit_share_percent_used::text AS share_pct, a.status
      FROM distribution_allocations a
      JOIN distributions d ON d.id = a.distribution_id
      JOIN capital_commitments cc ON cc.id = a.commitment_id
      WHERE a.distribution_id = ${distributionId}
        AND d.organization_id = ${organizationId}
        AND a.organization_id = ${organizationId}
        AND cc.organization_id = ${organizationId}
        AND cc.investor_id = ${investorId}
      ORDER BY cc.commitment_code
    `),
  );
  if (mine.length === 0) return null;
  const pool = rowsOf<{ cr: string | bigint; pr: string | bigint; n: number }>(
    await db.execute(sql`
      SELECT coalesce(sum(a.capital_return_amount_usd_minor), 0) AS cr,
             coalesce(sum(a.profit_amount_usd_minor), 0) AS pr, count(*)::int AS n
      FROM distribution_allocations a
      WHERE a.distribution_id = ${distributionId} AND a.organization_id = ${organizationId}
    `),
  )[0];
  return mine.map((m) =>
    distributionBreakdown({
      distributionType: m.distribution_type,
      totalAmountUsdMinor: BigInt(m.total_amount_usd_minor),
      poolCapitalReturnUsdMinor: BigInt(pool?.cr ?? 0),
      poolProfitUsdMinor: BigInt(pool?.pr ?? 0),
      poolAllocationCount: Number(pool?.n ?? 0),
      mine: {
        commitmentCode: m.commitment_code,
        capitalReturnUsdMinor: BigInt(m.capital_return),
        profitUsdMinor: BigInt(m.profit),
        totalUsdMinor: BigInt(m.total),
        outstandingCapitalAtDeclareUsdMinor: BigInt(m.outstanding),
        profitSharePercentUsed: m.share_pct,
        status: m.status,
      },
    }),
  ).map((b, i) => ({ commitmentCode: mine[i].commitment_code, ...b }));
}

/** Org of an investor id that came from a TRUSTED session (portal), never from a client. */
export async function orgIdOfSessionInvestor(investorId: string): Promise<string | null> {
  const db = requireDb();
  const r = rowsOf<{ organization_id: string }>(
    await db.execute(sql`SELECT organization_id FROM investors WHERE id = ${investorId} LIMIT 1`),
  )[0];
  return r?.organization_id ?? null;
}

/** Investor id for a code/id inside the caller's org (Dev OS). */
export async function resolveInvestorId(organizationId: string, codeOrId: string): Promise<string | null> {
  const db = requireDb();
  const r = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT id FROM investors
      WHERE organization_id = ${organizationId}
        AND (investor_code = ${codeOrId} OR id::text = ${codeOrId})
      LIMIT 1
    `),
  )[0];
  return r?.id ?? null;
}
