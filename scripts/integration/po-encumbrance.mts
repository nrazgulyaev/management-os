// Phase 4 #4 — PO encumbrance + budget-vs-actual, run against a THROWAWAY
// local Postgres (refuses any other URL). Setup: see xendit-webhook.mts.
// Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/po-encumbrance.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const { runWithOrgContext } = await import("../../src/features/auth/org-context");
const enc = await import("../../src/lib/development/server/procurement/po-encumbrance");
const { poMoneyFromQuotation, awardImpact } = await import("../../src/lib/development/server/procurement/po-money-pure");
const { recordTransaction } = await import("../../src/lib/development/server/transaction-actions");
const { getBudgetVsActual } = await import("../../src/lib/development/server/budget");
const { makeOrg, loginAs } = await import("./_harness/world.mts");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };
const tag = Math.random().toString(36).slice(2, 8);

await sql`set session_replication_role = replica`;
// recordTransaction() is an auth-gated server action: act as a real org admin.
const W = await makeOrg("E", "developer");
loginAs(W);
const org = { id: W.orgId };
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org.id}, ${"p" + tag}, 'P', 'Bali') returning id`;
const [cat] = await sql`insert into dev_cost_categories (organization_id, category_code, display_name, category_type) values (${org.id}, ${"MAT-" + tag}, 'Materials', 'capex') returning id`;
// Budget: USD 1,000.00
await sql`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${org.id}, ${proj.id}, ${cat.id}, 100000, '2026-01-01')`;
// FX: 16,000 IDR per USD
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org.id}, '2026-12-01', 16000) on conflict do nothing`;
const [bank] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency) values (${org.id}, ${"B" + tag}, 'Ops', 'bank', 'IDR') returning id`;
await sql`set session_replication_role = origin`;

// A — FX: IDR 8,800,000.00 quote (880000000 minor) for 14 units → USD 550.00,
// unit = total/qty (the old code stored IDR as USD with fx 1 and unit = total).
const fx = await enc.resolveOrderFx("IDR", "2026-12-08");
const m = poMoneyFromQuotation({ totalMinor: BigInt(880000000), currency: "IDR", quantity: "14", fx });
check("A IDR→USD at snapshot", fx === 16000 && m.totalUsdMinor === BigInt(55000), `usd=${m.totalUsdMinor} fx=${m.fx}`);
check("A unit price = total / qty", m.unitPriceOriginalMinor === BigInt(62857143) && m.unitPriceUsdMinor === BigInt(3929));
let noFx = "";
try { await enc.resolveOrderFx("EUR", "2026-12-08"); } catch (e) { noFx = (e as Error).message; }
check("A missing FX refuses instead of guessing 1.0", /No EUR→USD rate/.test(noFx));

// B — encumbrance: award commits USD 550 → available 1000 → 450.
const before = (await enc.getCategoryBudgetPositions(db, org.id, proj.id, [cat.id])).get(cat.id)!;
const impact = awardImpact(before, m.totalUsdMinor);
check("B preview: 1000 free → 450 after award", impact.availableBefore === BigInt(100000) && impact.availableAfter === BigInt(45000) && !impact.overBudget);
const commitId = await db.transaction((tx) => enc.encumberPurchaseOrder(tx, {
  organizationId: org.id, projectId: proj.id, categoryId: cat.id, poCode: "PO-T-" + tag,
  currency: "IDR", totalOriginalMinor: m.totalOriginalMinor, totalUsdMinor: m.totalUsdMinor, fx: m.fx,
  orderDate: "2026-12-08", expectedDate: null, description: "test", actorUserId: null,
}));
const afterCommit = (await enc.getCategoryBudgetPositions(db, org.id, proj.id, [cat.id])).get(cat.id)!;
check("B commitment reserves the budget", afterCommit.committedRemainingUsdMinor === BigInt(55000));

// C — partial payment of USD 200 against the PO commitment: actual 200,
// committed remaining 350 (not 550 — the old report double-counted).
await runWithOrgContext(org.id, () => recordTransaction({
  bankAccountId: bank.id, direction: "outflow", projectId: proj.id, categoryId: cat.id,
  relatedCommitmentId: commitId, amountMinor: BigInt(320000000), currency: "IDR",
  fxRateAtTransaction: "16000", transactionDate: "2026-12-08", description: "PO part pay",
}));
const bva = await runWithOrgContext(org.id, () => getBudgetVsActual(proj.id));
const row = bva.find((r) => r.categoryId === cat.id)!;
check("C budget report: actual 200, committed 350, available 450", row.actualUsdMinor === "20000" && row.committedUsdMinor === "35000" && row.availableUsdMinor === "45000", JSON.stringify({ a: row.actualUsdMinor, c: row.committedUsdMinor, av: row.availableUsdMinor }));
const [cl] = await sql`select status from dev_commitments_ledger where id=${commitId}`;
check("C commitment → partially_paid", cl.status === "partially_paid");

// D — a second award of USD 600 would overrun: preview flags it.
const pos = (await enc.getCategoryBudgetPositions(db, org.id, proj.id, [cat.id])).get(cat.id)!;
const over = awardImpact(pos, BigInt(60000));
check("D over-budget award flagged", over.overBudget && over.availableAfter === BigInt(-15000));

// E — cancel releases only an unpaid reservation.
const commit2 = await db.transaction((tx) => enc.encumberPurchaseOrder(tx, {
  organizationId: org.id, projectId: proj.id, categoryId: cat.id, poCode: "PO-T2-" + tag,
  currency: "USD", totalOriginalMinor: BigInt(10000), totalUsdMinor: BigInt(10000), fx: "1.00000000",
  orderDate: "2026-12-08", expectedDate: null, description: "t2", actorUserId: null,
}));
await enc.releasePoCommitment(db, org.id, commit2);
await enc.releasePoCommitment(db, org.id, commitId);
const st = await sql`select id, status from dev_commitments_ledger where id in (${commit2}, ${commitId})`;
const s2 = st.find((r) => r.id === commit2)!.status, s1 = st.find((r) => r.id === commitId)!.status;
check("E cancel releases unpaid reservation, keeps partially-paid", s2 === "cancelled" && s1 === "partially_paid", `${s2}/${s1}`);

// F — another org cannot see / release this org's commitment.
const [org2] = await sql`insert into organizations (organization_code, name, organization_type) values (${"F" + tag}, 'Other', 'developer_client') returning id`;
const foreign = await enc.getCategoryBudgetPositions(db, org2.id, proj.id, [cat.id]);
check("F foreign org sees zero position", foreign.get(cat.id)!.committedRemainingUsdMinor === BigInt(0) && foreign.get(cat.id)!.budgetedUsdMinor === BigInt(0));

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
