// Wave 9 — investor capital-account statement + withholding summary +
// distribution breakdown, against a THROWAWAY local Postgres.
// Reconciles to the live capital-account ledger (computeInvestorCapitalAccount),
// proves cross-investor + cross-org isolation, empty year, PDF render.
// Run:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w9b \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/investor-statements.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const q = await import("../../src/lib/development/server/investor-statements/statement-queries");
const render = await import("../../src/lib/development/server/investor-statements/render-statement-pdf");
const rc = await import("../../src/lib/development/server/capital-account/capital-account-recompute");
const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

const A = await makeOrg("StmtA", "developer");
const B = await makeOrg("StmtB", "developer");

const ids = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const proj = async (org: string, name: string) =>
    (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"st" + name.slice(0, 3).toLowerCase() + tag + Math.floor(Math.random() * 1e6)}, ${name}, 'Bali') returning id`)[0].id as string;
  const pA = await proj(A.orgId, "Alpha");
  const pB = await proj(B.orgId, "Beta");
  const inv = async (org: string, code: string, name: string) =>
    (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org}, ${code + tag}, 'lp_private', ${name}) returning id`)[0].id as string;
  const i1 = await inv(A.orgId, "I1-", "Jane Doe");
  const i2 = await inv(A.orgId, "I2-", "Other Investor");
  const iB = await inv(B.orgId, "IB-", "Jane Doe"); // same legal name, other org
  const commit = async (org: string, investor: string, project: string | null, code: string) =>
    (await tx`insert into capital_commitments (organization_id, investor_id, project_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent)
      values (${org}, ${investor}, ${project}, ${code + tag}, 100000000, 'USD', 100000000, 1, 20) returning id`)[0].id as string;
  const c1 = await commit(A.orgId, i1, pA, "S1-");
  const c1b = await commit(A.orgId, i1, null, "S1B-");
  const c2 = await commit(A.orgId, i2, pA, "S2-");
  const cB = await commit(B.orgId, iB, pB, "SB-");
  const wallet = async (org: string, c: string) =>
    (await tx`insert into investor_wallets (organization_id, commitment_id) values (${org}, ${c}) returning id`)[0].id as string;
  const w1 = await wallet(A.orgId, c1), w1b = await wallet(A.orgId, c1b), w2 = await wallet(A.orgId, c2), wB = await wallet(B.orgId, cB);
  const ltx = async (org: string, w: string, c: string, type: string, amt: number, at: string, dist: string | null = null) =>
    tx`insert into wallet_transactions (organization_id, wallet_id, commitment_id, transaction_type, amount_usd_minor, balance_available_after_usd_minor, balance_hold_after_usd_minor, occurred_at, distribution_id)
       values (${org}, ${w}, ${c}, ${type}, ${amt}, 0, 0, ${at}, ${dist})`;
  const [d1] = await tx`insert into distributions (organization_id, project_id, distribution_number, distribution_type, total_amount_usd_minor, trigger_reason, effective_date, status)
    values (${A.orgId}, ${pA}, 1, 'mixed', 1000000, 'manual', '2026-03-01', 'completed') returning id`;
  await ltx(A.orgId, w1, c1, "drawdown_received", 30_000_000, "2025-11-10T04:00:00Z");
  await ltx(A.orgId, w1, c1, "drawdown_received", 10_000_000, "2026-02-10T04:00:00Z");
  await ltx(A.orgId, w1, c1, "capital_return", 200_000, "2026-03-01T04:00:00Z", d1.id);
  await ltx(A.orgId, w1, c1, "profit_distribution", 300_000, "2026-03-01T04:00:00Z", d1.id);
  await ltx(A.orgId, w1, c1, "wallet_hold_set", 50_000, "2026-04-01T04:00:00Z");
  await ltx(A.orgId, w1, c1, "wallet_withdrawal", -100_000, "2026-05-01T04:00:00Z");
  await tx`insert into wallet_movements (organization_id, wallet_id, investor_id, movement_type, amount_minor, affects_balance, status, effected_at) values
    (${A.orgId}, ${w1b}, ${i1}, 'capital_contribution', 5_000_000, 'cash', 'recorded', '2026-06-01T04:00:00Z'),
    (${A.orgId}, ${w1b}, ${i1}, 'profit_distribution', 40_000, 'cash', 'recorded', '2026-07-01T04:00:00Z'),
    (${A.orgId}, ${w1b}, ${i1}, 'withdrawal_request', -9_999, 'pending_distribution', 'pending', '2026-07-02T04:00:00Z'),
    (${A.orgId}, ${w1b}, ${i1}, 'capital_contribution', 70_000, 'committed', 'recorded', '2026-08-01T04:00:00Z')`;
  await ltx(A.orgId, w2, c2, "drawdown_received", 99_999_999, "2026-01-05T04:00:00Z");
  await ltx(B.orgId, wB, cB, "drawdown_received", 88_888_888, "2026-01-05T04:00:00Z");
  // Allocations of distribution d1: i1 (mine) + i2.
  await tx`insert into distribution_allocations (organization_id, distribution_id, commitment_id, capital_return_amount_usd_minor, profit_amount_usd_minor, total_amount_usd_minor, outstanding_capital_at_declare_usd_minor, profit_share_percent_used, status) values
    (${A.orgId}, ${d1.id}, ${c1}, 200000, 300000, 500000, 40000000, 20, 'executed'),
    (${A.orgId}, ${d1.id}, ${c2}, 200000, 300000, 500000, 99999999, 20, 'executed')`;
  // Withholding register: PPh type, counterparty = Jane Doe in org A (and a same-name row in org B, and another investor's row).
  const [tt] = await tx`insert into tax_types (type_key, display_name, rate_percentage, payable_by) values (${"pph_" + tag}, 'PPh 23 withholding', 2, 'investor') returning id`;
  const [ttv] = await tx`insert into tax_types (type_key, display_name, rate_percentage, payable_by) values (${"ppn_" + tag}, 'PPN', 11, 'company') returning id`;
  const bankA = randomUUID(); // FKs are off in this seed tx
  const bankB = randomUUID();
  const dtx = async (org: string, bank: string, code: string, date: string, gross: number, tax: number, cp: string, type: string, dist: string | null = null) =>
    tx`insert into dev_transactions (organization_id, transaction_code, bank_account_id, direction, amount_minor, currency, amount_usd_minor, fx_rate_at_transaction, transaction_date, description, counterparty_name, tax_type_id, tax_amount_minor, related_distribution_id)
       values (${org}, ${code + tag}, ${bank}, 'outflow', ${gross}, 'USD', ${gross}, 1, ${date}, 'Distribution payout', ${cp}, ${type}, ${tax}, ${dist})`;
  await dtx(A.orgId, bankA, "W1-", "2026-03-02", 500_000, 10_000, "  jane doe ", tt.id, d1.id);
  await dtx(A.orgId, bankA, "W2-", "2026-09-02", 100_000, 2_000, "Jane Doe", tt.id);
  await dtx(A.orgId, bankA, "W3-", "2025-09-02", 100_000, 2_000, "Jane Doe", tt.id); // other year
  await dtx(A.orgId, bankA, "W4-", "2026-03-02", 700_000, 14_000, "Other Investor", tt.id); // other investor
  await dtx(A.orgId, bankA, "W5-", "2026-03-03", 50_000, 5_500, "Jane Doe", ttv.id); // VAT, not withholding
  await dtx(B.orgId, bankB, "WB-", "2026-03-02", 900_000, 18_000, "Jane Doe", tt.id); // org B, same name
  return { pA, i1, i2, iB, c1, d1: d1.id };
});

const FROM = "2026-01-01", TO = "2026-12-31";

// 1 — reconciliation: statement vs the live capital account ledger.
const st = (await q.loadInvestorStatement(A.orgId, ids.i1, FROM, TO))!;
const live = await rc.computeInvestorCapitalAccount(db, A.orgId, ids.i1);
const everything = (await q.loadInvestorStatement(A.orgId, ids.i1, "2000-01-01", "2999-12-31"))!;
check("1a sections: Alpha + company-level", st.sections.length === 2, st.sections.map((s) => s.title).join("|"));
check("1b closing (open-ended) = capital account cash + hold", everything.total.closingBalance === live.total.cash + live.total.hold, `${everything.total.closingBalance} vs ${live.total.cash + live.total.hold}`);
check("1c cumulative contributed/returned/profit/withdrawn = ledger", everything.total.cumulativeAtClose.contributed === live.total.contributed && everything.total.cumulativeAtClose.returned === live.total.returnedCapital && everything.total.cumulativeAtClose.profit === live.total.profitDistributed && everything.total.cumulativeAtClose.withdrawn === live.total.withdrawn,
  JSON.stringify({ c: String(everything.total.cumulativeAtClose.contributed), l: String(live.total.contributed) }));
check("1d sum of lines = movement; closing = opening + movement", st.total.closingBalance === st.total.openingBalance + st.sections.reduce((s, x) => s + x.lines.reduce((a, l) => a + l.cashEffect, 0n), 0n));
const alpha = st.sections.find((s) => s.title === "Alpha")!;
check("1e Alpha opening carries 2025 drawdown (300k)", alpha.openingBalance === 30_000_000n, String(alpha.openingBalance));
check("1f Alpha closing = 300k+100k+2k+3k-1k = 404k", alpha.closingBalance === 30_000_000n + 10_000_000n + 200_000n + 300_000n - 100_000n, String(alpha.closingBalance));
check("1g distributions split by type", alpha.totals.some((t) => t.category === "return_of_capital" && t.amount === 200_000n) && alpha.totals.some((t) => t.category === "profit_distribution" && t.amount === 300_000n));
check("1h pending movement excluded, non-cash movement is zero-effect line", !everything.sections.flatMap((s) => s.lines).some((l) => l.key.includes("pending")) && everything.sections.flatMap((s) => s.lines).filter((l) => l.cashEffect === 0n && l.category === "contribution").length === 1);
// stored columns after recompute also agree
await rc.recomputeWallets(db, { organizationId: A.orgId, investorId: ids.i1 });
const stored = (await sql`select coalesce(sum(available_balance_usd_minor + hold_balance_usd_minor + cash_balance_minor),0)::text as s from investor_wallets w join capital_commitments c on c.id = w.commitment_id where c.investor_id = ${ids.i1}`)[0].s;
check("1i statement closing = stored wallet columns after recompute", String(everything.total.closingBalance) === stored, `${everything.total.closingBalance} vs ${stored}`);

// 2 — isolation.
const other = (await q.loadInvestorStatement(A.orgId, ids.i2, FROM, TO))!;
check("2a other investor sees only own ledger (99,999,999)", other.total.closingBalance === 99_999_999n && other.sections.length === 1);
check("2b org B cannot read org A investor", (await q.loadInvestorStatement(B.orgId, ids.i1, FROM, TO)) === null && (await q.loadInvestorWithholding(B.orgId, ids.i1, FROM, TO)) === null);
check("2c org A cannot read org B investor", (await q.loadInvestorStatement(A.orgId, ids.iB, FROM, TO)) === null);
check("2d resolveInvestorId org-scoped", (await q.resolveInvestorId(B.orgId, "I1-" + tag)) === null && (await q.resolveInvestorId(A.orgId, "I1-" + tag)) === ids.i1);
check("2e orgIdOfSessionInvestor", (await q.orgIdOfSessionInvestor(ids.i1)) === A.orgId);
const bOwn = (await q.loadInvestorStatement(B.orgId, ids.iB, FROM, TO))!;
check("2f org B own statement unaffected", bOwn.total.closingBalance === 88_888_888n);

// 3 — empty year.
const empty = (await q.loadInvestorStatement(A.orgId, ids.i1, "2030-01-01", "2030-12-31"))!;
const emptyW = (await q.loadInvestorWithholding(A.orgId, ids.i1, "2030-01-01", "2030-12-31"))!;
check("3a empty year: no lines, opening = closing", empty.sections.every((s) => s.lines.length === 0) && empty.total.openingBalance === empty.total.closingBalance && empty.total.movement === 0n);
check("3b empty year withholding: none", emptyW.groups.length === 0 && emptyW.withheldUsdMinor === 0n);

// 4 — withholding from recorded data only.
const wh = (await q.loadInvestorWithholding(A.orgId, ids.i1, FROM, TO))!;
check("4a only PPh rows of this investor in the year (2 rows)", wh.rows.length === 2, String(wh.rows.length));
check("4b gross 6,000.00 / withheld 120.00 / net", wh.grossUsdMinor === 600_000n && wh.withheldUsdMinor === 12_000n && wh.netUsdMinor === 588_000n, `${wh.grossUsdMinor}/${wh.withheldUsdMinor}`);
check("4c rate as recorded on tax type, VAT excluded, org-B row excluded", wh.groups.length === 1 && Number(wh.groups[0].ratePercent) === 2 && wh.rows.every((r) => r.id));
const whOther = (await q.loadInvestorWithholding(A.orgId, ids.i2, FROM, TO))!;
check("4d other investor gets only own row", whOther.withheldUsdMinor === 14_000n);
const whB = (await q.loadInvestorWithholding(B.orgId, ids.iB, FROM, TO))!;
check("4e org B same-name investor gets only org B row", whB.withheldUsdMinor === 18_000n && whB.rows.length === 1);

// 5 — distribution breakdown (stored allocation, pool aggregate only).
const bd = (await q.loadDistributionBreakdown(A.orgId, ids.i1, ids.d1))!;
check("5a breakdown for my commitment, 50% of pool", bd.length === 1 && bd[0].shareOfTotalBp === 5000 && bd[0].poolTotalUsdMinor === 1_000_000n && bd[0].sumsMatchTotal);
check("5b step shares from stored values", bd[0].steps[0].mineUsdMinor === 200_000n && bd[0].steps[1].mineUsdMinor === 300_000n && bd[0].steps[1].shareBp === 5000);
check("5c other investor / other org get nothing for my distribution", (await q.loadDistributionBreakdown(A.orgId, ids.iB, ids.d1)) === null && (await q.loadDistributionBreakdown(B.orgId, ids.iB, ids.d1)) === null && (await q.loadDistributionBreakdown(B.orgId, ids.i1, ids.d1)) === null);

// 6 — foreign org yields no PDF payload. (The PDF template itself is rendered in
// scripts/integration/investor-statements-pdf.mts: @react-pdf's reconciler cannot
// load under the react-server export condition this harness needs for server-only.)
const { loadStatementInvestor } = q;
check("6a statement investor lookup is org-scoped", (await loadStatementInvestor(B.orgId, ids.i1)) === null && (await loadStatementInvestor(A.orgId, ids.i1)) !== null);

await done();
