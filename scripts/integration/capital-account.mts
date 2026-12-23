// Phase 4 #4 — capital-account recompute, against a THROWAWAY local Postgres
// (refuses any other URL). Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/capital-account.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const rc = await import("../../src/lib/development/server/capital-account/capital-account-recompute");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };
const tag = Math.random().toString(36).slice(2, 8);

await sql`set session_replication_role = replica`;
const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${"C" + tag}, 'Dev', 'developer_client') returning id`;
const [org2] = await sql`insert into organizations (organization_code, name, organization_type) values (${"D" + tag}, 'Other', 'developer_client') returning id`;
const [inv] = await sql`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org.id}, ${"I" + tag}, 'lp_private', 'LP One') returning id`;
const mkCommit = async (code: string) => (await sql`insert into capital_commitments (organization_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent)
  values (${org.id}, ${inv.id}, ${code + tag}, 50000000, 'USD', 50000000, 1, 10) returning id`)[0].id as string;
const c1 = await mkCommit("CM1-"), c2 = await mkCommit("CM2-");
// Stored columns deliberately drifted: w1 claims 999 available; w2 claims residual it doesn't own.
const [w1] = await sql`insert into investor_wallets (organization_id, commitment_id, available_balance_usd_minor, total_drawn_usd_minor, created_at) values (${org.id}, ${c1}, 999, 0, '2026-01-01') returning id`;
const [w2] = await sql`insert into investor_wallets (organization_id, commitment_id, cash_balance_minor, pending_distribution_minor, residual_inventory_value_minor, created_at) values (${org.id}, ${c2}, 50000000, -2500000, 15600000, '2026-02-01') returning id`;
// Legacy ledger on w1: drawdown 300,000 + capital return 20,000 + hold 5,000
for (const [type, amt] of [["drawdown_received", 30000000], ["capital_return", 2000000], ["wallet_hold_set", 500000]] as const) {
  await sql`insert into wallet_transactions (organization_id, wallet_id, commitment_id, transaction_type, amount_usd_minor, balance_available_after_usd_minor, balance_hold_after_usd_minor) values (${org.id}, ${w1.id}, ${c1}, ${type}, ${amt}, 0, 0)`;
}
// Movements on w2: contribution 500,000 recorded; withdrawal request 25,000 PENDING (moved no money).
await sql`insert into wallet_movements (organization_id, wallet_id, investor_id, movement_type, amount_minor, affects_balance, status) values
  (${org.id}, ${w2.id}, ${inv.id}, 'capital_contribution', 50000000, 'cash', 'recorded'),
  (${org.id}, ${w2.id}, ${inv.id}, 'withdrawal_request', -2500000, 'pending_distribution', 'pending')`;
// Residual claim 156,000 for the investor.
await sql`insert into residual_unit_ownership_shares (organization_id, residual_unit_id, investor_id, ownership_percentage, economic_claim_minor, settlement_method, effective_date)
  values (${org.id}, gen_random_uuid(), ${inv.id}, 50, 15600000, 'by_unrecovered_capital', '2026-06-01')`;
await sql`set session_replication_role = origin`;
const wal = async (id: string) => (await sql`select * from investor_wallets where id=${id}`)[0];

// A — live unified account (no writes): both ledgers + residual once.
const live = await rc.computeInvestorCapitalAccount(db, org.id, inv.id);
check("A contributed = 300k drawdown + 500k contribution", live.total.contributed === BigInt(80000000), String(live.total.contributed));
check("A cash = legacy available 315k + bucket 500k", live.total.cash === BigInt(31500000 + 50000000), String(live.total.cash));
check("A residual counted once (156k)", live.total.residualInventory === BigInt(15600000));
check("A pending request ignored", live.total.pendingDistribution === BigInt(0));
check("A economic = cash + hold + residual", live.total.economic === BigInt(81500000 + 500000 + 15600000), String(live.total.economic));

// B — recompute heals drift on both wallets, residual on the oldest wallet only.
const r1 = await rc.recomputeWallets(db, { organizationId: org.id });
const a = await wal(w1.id), b = await wal(w2.id);
check("B recomputed 2, healed 2", r1.recomputed === 2 && r1.healed === 2, JSON.stringify(r1));
check("B w1 legacy columns from ledger", a.available_balance_usd_minor === "31500000" && a.hold_balance_usd_minor === "500000" && a.total_drawn_usd_minor === "30000000" && a.total_returned_capital_usd_minor === "2000000");
check("B residual on oldest wallet only", a.residual_inventory_value_minor === "15600000" && b.residual_inventory_value_minor === "0");
check("B w2 pending healed to 0, cash kept", b.pending_distribution_minor === "0" && b.cash_balance_minor === "50000000");
check("B economic stored = unified", BigInt(a.economic_balance_minor) + BigInt(b.economic_balance_minor) === live.total.economic);

// C — idempotent: second run heals nothing.
const r2 = await rc.recomputeWallets(db, { organizationId: org.id });
check("C re-run heals nothing", r2.recomputed === 2 && r2.healed === 0, JSON.stringify(r2));

// D — concurrent drawdown (ledger row + column bump in one tx) vs recompute: nothing lost.
await Promise.all([
  sql.begin(async (s) => {
    await s`select id from investor_wallets where id=${w1.id} for update`;
    await s`insert into wallet_transactions (organization_id, wallet_id, commitment_id, transaction_type, amount_usd_minor, balance_available_after_usd_minor, balance_hold_after_usd_minor) values (${org.id}, ${w1.id}, ${c1}, 'drawdown_received', 1000000, 0, 0)`;
    await s`update investor_wallets set available_balance_usd_minor = available_balance_usd_minor + 1000000, total_drawn_usd_minor = total_drawn_usd_minor + 1000000 where id=${w1.id}`;
  }),
  rc.recomputeWallets(db, { organizationId: org.id }),
]);
const r3 = await rc.recomputeWallets(db, { organizationId: org.id });
const a2 = await wal(w1.id);
check("D concurrent drawdown kept, no drift after", a2.available_balance_usd_minor === "32500000" && r3.healed === 0, `${a2.available_balance_usd_minor} healed=${r3.healed}`);

// E — another org can't recompute (or read) this investor.
const r4 = await rc.recomputeWallets(db, { organizationId: org2.id, investorId: inv.id });
const foreign = await rc.computeInvestorCapitalAccount(db, org2.id, inv.id);
check("E foreign org touches no wallets", r4.recomputed === 0 && foreign.wallets.length === 0);

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
