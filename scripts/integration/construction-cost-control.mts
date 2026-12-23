// Construction cost control on a THROWAWAY local Postgres (after
// drizzle/0219_construction_cost_control.sql is applied): subcontractor
// progress claims (cumulative cap, retention withheld, approval, payment via
// the existing invoice path), retention ledger + release, change orders ->
// revised budget / commitment (exactly once, reversible, all-or-nothing),
// project cost report + CSV, manual cost-to-complete override, and org B
// attacking org A on every action.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/<db> \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/construction-cost-control.mts
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CcA", "developer");
const B = await makeOrg("CcB", "developer");

await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${A.orgId}, '2099-01-01', 16000)
          on conflict (snapshot_date) do update set rate_idr = 16000`;

// Rates are looked up "on or before today": add a real past snapshot too.
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${A.orgId}, '2026-06-01', 16000)
          on conflict (snapshot_date) do update set rate_idr = 16000`;

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"cc" + tag}, 'Cost Villas', 'Uluwatu') returning id`;
  const [pB] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"ccb" + tag}, 'B Villas', 'Ubud') returning id`;
  const cat = async (org: string, code: string, name: string) =>
    (await tx`insert into dev_cost_categories (organization_id, category_code, category_type, display_name) values (${org}, ${code + tag}, 'capex', ${name}) returning id`)[0].id as string;
  const c1 = await cat(A.orgId, "A1", "Structure");
  const c2 = await cat(A.orgId, "A2", "Finishes");
  const cB = await cat(B.orgId, "B1", "B Structure");
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p.id}, ${c1}, 15000000, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p.id}, ${c2}, 5000000, '2026-01-01')`;
  const [vend] = await tx`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${A.orgId}, ${"V" + tag}, 'CV Kontraktor', 'general_contractor') returning id`;
  const [vendB] = await tx`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${B.orgId}, ${"VB" + tag}, 'B Vendor', 'general_contractor') returning id`;
  const [bank] = await tx`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${A.orgId}, ${"BK" + tag}, 'Ops USD', 'bank', 'USD', 1000000000, 1000000000) returning id`;
  // Commitment USD 100,000.00, default retention 10%.
  const [com] = await tx`insert into dev_commitments_ledger (organization_id, project_id, category_id, commitment_code, amount_usd_minor, amount_currency, amount_original_minor, fx_rate_at_commit, description, committed_date, status, retention_percent)
    values (${A.orgId}, ${p.id}, ${c1}, ${"CM-" + tag}, 10000000, 'USD', 10000000, 1, 'Structure subcontract', '2026-02-01', 'open', 10) returning id`;
  return { p: p.id as string, pB: pB.id as string, c1, c2, cB, vend: vend.id as string, vendB: vendB.id as string, bank: bank.id as string, com: com.id as string };
});

const claims = await import("../../src/lib/development/server/construction-money/claim-actions");
const coActions = await import("../../src/lib/development/server/change-orders/change-order-actions");
const coBudget = await import("../../src/lib/development/server/construction-money/change-order-budget-actions");
const reportActions = await import("../../src/lib/development/server/construction-money/cost-report-actions");
const report = await import("../../src/lib/development/server/construction-money/cost-report");
const views = await import("../../src/lib/development/server/construction-money/claims-queries");
const budgetActions = await import("../../src/lib/development/server/budget-actions");
const exportRoute = await import("../../src/app/(development-app)/development-os/finance/budget/[projectId]/cost-report/export/route");
const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

type R = { ok?: boolean; error?: string; claimId?: string; transactionCode?: string; [k: string]: unknown };
const res = (r: { result?: unknown; error?: string }) => (r.result as R | undefined) ?? { ok: false, error: r.error };
const okR = (r: { result?: unknown }) => (r.result as R | undefined)?.ok === true;
const errOf = (r: { result?: unknown; error?: string }) => (res(r).error ?? r.error ?? "") as string;
const one = async <T,>(q: Promise<T[]>) => (await q)[0];
const claimRow = async (id: string) => one(sql`select * from dev_subcontract_claims where id = ${id}`);
const invoiceOf = async (claimId: string) => one(sql`select i.* from dev_invoices i join dev_subcontract_claims c on c.invoice_id = i.id where c.id = ${claimId}`);

// ============ A: claims ============
loginAs(A);

// A1 - claim 1 by amount: 20,000.00, retention 10% = 2,000.00
const c1 = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "20,000.00", description: "Foundations", vendorId: seeded.vend }));
const c1Id = res(c1).claimId!;
const c1Row = await claimRow(c1Id);
check("A1 draft claim #1: gross 20,000, retention 2,000 (10% default), net 18,000", okR(c1) && c1Row.claim_amount_minor === "2000000" && c1Row.retention_minor === "200000" && c1Row.net_payable_minor === "1800000" && c1Row.status === "draft" && c1Row.claim_number === 1, JSON.stringify(c1Row));
check("A1 percent complete 20%", c1Row.percent_complete_bps === 2000);
check("A1 half-up retention: 0.05 USD at 10% -> 0.01 rounds half-up", await (async () => {
  // 0.05 * 10% = 0.005 -> 0.01 (half-up). Create + void a throwaway claim.
  const t = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "0.05" }));
  const row = await claimRow(res(t).claimId!);
  await act(() => claims.voidSubcontractClaim({ claimId: res(t).claimId! }));
  return row.retention_minor === "1";
})());

// A2 - lifecycle guards
check("A2 cannot approve a draft", !okR(await act(() => claims.approveSubcontractClaim({ claimId: c1Id }))));
check("A2 cannot pay a draft", !okR(await act(() => claims.paySubcontractClaim({ claimId: c1Id, bankAccountId: seeded.bank, paymentDate: "2026-12-10" }))));
check("A2 submit", okR(await act(() => claims.submitSubcontractClaim({ claimId: c1Id }))));
check("A2 cannot submit twice", !okR(await act(() => claims.submitSubcontractClaim({ claimId: c1Id }))));
const ap1 = await act(() => claims.approveSubcontractClaim({ claimId: c1Id }));
check("A2 approve", okR(ap1), errOf(ap1));
const inv1 = await invoiceOf(c1Id);
check("A2 approval created ONE payable invoice with total 20,000 and retention 2,000 held",
  inv1 && inv1.invoice_type === "payable" && inv1.total_minor === "2000000" && inv1.retention_minor === "200000" && inv1.retention_released_minor === "0" && inv1.status === "issued" && inv1.vendor_id === seeded.vend, JSON.stringify(inv1));
const [{ n: invCount }] = await sql`select count(*)::int n from dev_invoices where organization_id = ${A.orgId} and invoice_number = ${"CM-" + tag + "-C1"}`;
check("A2 invoice number unique per claim", invCount === 1);
const ap1b = await act(() => claims.approveSubcontractClaim({ claimId: c1Id }));
check("A2 approving again is refused (no second invoice)", !okR(ap1b));

// A3 - claim 2 by cumulative % complete: 50% of 100,000 = 50,000 -> this period 30,000
const c2 = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "percent_to_date", percentToDate: "50", retentionPercent: "10" }));
const c2Id = res(c2).claimId!;
const c2Row = await claimRow(c2Id);
check("A3 claim by % complete: 30,000 gross, 50% complete, retention 3,000", okR(c2) && c2Row.claim_amount_minor === "3000000" && c2Row.percent_complete_bps === 5000 && c2Row.retention_minor === "300000", JSON.stringify(c2Row));
await act(() => claims.submitSubcontractClaim({ claimId: c2Id }));
check("A3 approve claim #2", okR(await act(() => claims.approveSubcontractClaim({ claimId: c2Id }))));
check("A3 percent below what is already claimed refused", !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "percent_to_date", percentToDate: "40" }))));

// A4 - cumulative cap
const over = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "50,000.01" }));
check("A4 claim above the remaining commitment value is blocked with a clear error", !okR(over) && /change order/i.test(errOf(over)) && /0\.01/.test(errOf(over)), errOf(over));
const exact = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "50000.00" }));
check("A4 claim exactly up to the commitment value is allowed", okR(exact), errOf(exact));
const one2 = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "0.01" }));
check("A4 draft claims count toward the cap (1 cent more is refused)", !okR(one2));
check("A4 void frees the cap", okR(await act(() => claims.voidSubcontractClaim({ claimId: res(exact).claimId! }))));
check("A4 negative / over-precise amounts refused", !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "-5" }))) && !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "1.005" }))));
check("A4 retention above 50% refused", !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "10", retentionPercent: "60" }))));

// A5 - reject path frees the cap
const c3 = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "10000.00" }));
const c3Id = res(c3).claimId!;
await act(() => claims.submitSubcontractClaim({ claimId: c3Id }));
check("A5 reject needs a reason", !okR(await act(() => claims.rejectSubcontractClaim({ claimId: c3Id, reason: "x" }))));
check("A5 reject", okR(await act(() => claims.rejectSubcontractClaim({ claimId: c3Id, reason: "Quantities not verified" }))));
check("A5 rejected claim has no invoice", (await claimRow(c3Id)).invoice_id === null && (await claimRow(c3Id)).status === "rejected");

// A6 - payment through the EXISTING invoice path
const bank0 = BigInt((await one(sql`select current_balance_minor b from dev_bank_accounts where id = ${seeded.bank}`)).b);
const [{ n: txBefore }] = await sql`select count(*)::int n from dev_transactions where organization_id = ${A.orgId}`;
const payBad = await act(() => claims.paySubcontractClaim({ claimId: c1Id, bankAccountId: seeded.bank, paymentDate: "2026-12-10", amount: "18000.01" }));
check("A6 cannot pay into held retention (18,000.01 refused)", !okR(payBad) && /held as retention/i.test(errOf(payBad)), errOf(payBad));
const pay1 = await act(() => claims.paySubcontractClaim({ claimId: c1Id, bankAccountId: seeded.bank, paymentDate: "2026-12-10" }));
check("A6 pay claim #1 (default = net 18,000)", okR(pay1), errOf(pay1));
const bank1 = BigInt((await one(sql`select current_balance_minor b from dev_bank_accounts where id = ${seeded.bank}`)).b);
check("A6 bank balance moved by exactly 18,000.00", bank0 - bank1 === 1800000n, String(bank0 - bank1));
const txn = await one(sql`select * from dev_transactions where organization_id = ${A.orgId} and related_invoice_id = ${inv1.id}`);
check("A6 ONE dev_transactions row, linked to the invoice AND the commitment, booked to the commitment category",
  txn && txn.related_commitment_id === seeded.com && txn.category_id === seeded.c1 && txn.amount_usd_minor === "1800000" && txn.direction === "outflow" && txn.project_id === seeded.p, JSON.stringify(txn));
const [{ n: txAfter }] = await sql`select count(*)::int n from dev_transactions where organization_id = ${A.orgId}`;
check("A6 exactly one transaction created (no parallel payments table)", txAfter - txBefore === 1);
check("A6 nothing more payable (retention held)", !okR(await act(() => claims.paySubcontractClaim({ claimId: c1Id, bankAccountId: seeded.bank, paymentDate: "2026-12-10" }))));
const view1 = (await views.getCommitmentClaimsView(db, A.orgId, seeded.com))!;
const v1 = view1.claims.find((c) => c.id === c1Id)!;
check("A6 claim shows 'paid - retention held'", v1.displayStatus === "paid_retention_held" && v1.paidMinor === "1800000", JSON.stringify(v1));

// A7 - retention ledger + release (oldest first, partial then full)
check("A7 retention ledger: withheld 5,000 / released 0 / held 5,000", view1.totals.withheldMinor === "500000" && view1.totals.releasedMinor === "0" && view1.totals.retentionBalanceMinor === "500000", JSON.stringify(view1.totals));
check("A7 release needs a real reason", !okR(await act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, amount: "100", releaseType: "partial", note: "x" }))));
const relOver = await act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, amount: "5000.01", releaseType: "partial", note: "too much" }));
check("A7 cannot release more than held", !okR(relOver) && /Only 5000\.00 is held/.test(errOf(relOver)), errOf(relOver));
const rel1 = await act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, amount: "2500.00", releaseType: "practical_completion", note: "Practical completion certificate" }));
check("A7 partial release 2,500", okR(rel1) && res(rel1).releasedMinor === "250000" && res(rel1).stillHeldMinor === "250000", errOf(rel1));
const ia = await invoiceOf(c1Id);
const ib = await invoiceOf(c2Id);
check("A7 allocated oldest-first: claim #1 fully (2,000), claim #2 gets 500", ia.retention_released_minor === "200000" && ib.retention_released_minor === "50000", `${ia.retention_released_minor}/${ib.retention_released_minor}`);
const viewR = (await views.getCommitmentClaimsView(db, A.orgId, seeded.com))!;
check("A7 balance now: withheld 5,000 released 2,500 held 2,500; payable now = 2,000 + 27,500", viewR.totals.retentionBalanceMinor === "250000" && viewR.totals.releasedMinor === "250000" && viewR.totals.payableNowMinor === "2950000", JSON.stringify(viewR.totals));
const payRel = await act(() => claims.paySubcontractClaim({ claimId: c1Id, bankAccountId: seeded.bank, paymentDate: "2026-12-11" }));
check("A7 released retention is payable via the same path; claim #1 fully paid", okR(payRel) && (await invoiceOf(c1Id)).status === "paid" && (await invoiceOf(c1Id)).paid_minor === "2000000", errOf(payRel));
check("A7 release log written with allocations", (await one(sql`select count(*)::int n from dev_retention_releases where commitment_id = ${seeded.com}`)).n === 1);
const [r1, r2] = await Promise.all([
  act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, releaseType: "end_of_defects", note: "Defects period over (A)" })),
  act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, releaseType: "end_of_defects", note: "Defects period over (B)" })),
]);
check("A7 concurrent full releases: exactly one wins, never over-released", [r1, r2].filter(okR).length === 1);
const viewR2 = (await views.getCommitmentClaimsView(db, A.orgId, seeded.com))!;
check("A7 all retention released: held 0", viewR2.totals.retentionBalanceMinor === "0" && viewR2.totals.releasedMinor === "500000", JSON.stringify(viewR2.totals));
check("A7 a voided/rejected claim never contributes retention", viewR2.totals.withheldMinor === "500000");
check("A7 cannot void a claim that has payments", !okR(await act(() => claims.voidSubcontractClaim({ claimId: c1Id }))));
check("A7 void an approved unpaid claim is refused once retention is released", !okR(await act(() => claims.voidSubcontractClaim({ claimId: c2Id }))));
check("A7 default retention % saved + range-checked", okR(await act(() => claims.setCommitmentRetentionPercent({ commitmentId: seeded.com, percent: "7.5" }))) && !okR(await act(() => claims.setCommitmentRetentionPercent({ commitmentId: seeded.com, percent: "51" }))));
await act(() => claims.setCommitmentRetentionPercent({ commitmentId: seeded.com, percent: "10" }));

// ============ A: change orders ============
const mkCo = async (title: string, impact: bigint, currency: string) => {
  const r = await act(() => coActions.createChangeOrder({ title, projectId: seeded.p, initiatedByType: "arconique_internal", reason: "scope", scopeChangeDescription: "scope", costImpactMinor: impact, costImpactCurrency: currency }));
  return (r.result as { id: string; changeOrderCode: string }).id;
};
const budgetOf = async (cat: string) => one(sql`select coalesce(sum(budgeted_amount_usd_minor) filter (where source='original'),0)::text o, coalesce(sum(budgeted_amount_usd_minor) filter (where source='change_order'),0)::text c, count(*) filter (where source='change_order')::int n from dev_budget_lines where project_id = ${seeded.p} and category_id = ${cat} and superseded_at is null`);
const commitAmt = async () => one(sql`select amount_original_minor::text a, amount_usd_minor::text u, variations_original_minor::text v from dev_commitments_ledger where id = ${seeded.com}`);

const co1 = await mkCo("Extra retaining wall", 1200000n, "USD");
await act(() => coActions.transitionChangeOrder({ changeOrderId: co1, to: "under_review" }));
const b0 = await budgetOf(seeded.c1);
check("B1 pending CO changes nothing in the budget", b0.c === "0" && b0.n === 0);
const approve1 = await act(() => coActions.transitionChangeOrder({ changeOrderId: co1, to: "approved", budgetCategoryId: seeded.c1, commitmentId: seeded.com }));
check("B1 approve", !approve1.error, approve1.error);
const b1 = await budgetOf(seeded.c1);
check("B1 revised budget = original 150,000 + CO 12,000 (one adjustment line, original untouched)", b1.o === "15000000" && b1.c === "1200000" && b1.n === 1, JSON.stringify(b1));
const ca = await commitAmt();
check("B1 linked commitment value +12,000 (variations tracked)", ca.a === "11200000" && ca.u === "11200000" && ca.v === "1200000", JSON.stringify(ca));
const coRow = await one(sql`select budget_applied_at, budget_applied_usd_minor::text u, budget_category_id, linked_commitment_id from change_orders where id = ${co1}`);
check("B1 CO records where the cost landed", coRow.budget_applied_at && coRow.u === "1200000" && coRow.budget_category_id === seeded.c1 && coRow.linked_commitment_id === seeded.com);
const again = await act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: co1, categoryId: seeded.c1, commitmentId: seeded.com }));
const [rr1, rr2] = await Promise.all([
  act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: co1, categoryId: seeded.c1, commitmentId: seeded.com })),
  act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: co1, categoryId: seeded.c1 })),
]);
const b1b = await budgetOf(seeded.c1);
const ca2 = await commitAmt();
check("B2 applying again (also concurrently) is a no-op: exactly once", (again.result as R).status === "already_applied" && b1b.n === 1 && b1b.c === "1200000" && ca2.a === "11200000" && [rr1, rr2].every((r) => (r.result as R).status === "already_applied"), JSON.stringify({ b1b, ca2 }));
check("B2 a second approve transition is refused by the state machine", !!(await act(() => coActions.transitionChangeOrder({ changeOrderId: co1, to: "approved", budgetCategoryId: seeded.c1 }))).error);
check("B2 unique index: DB refuses a 2nd adjustment line for the CO", await (async () => {
  try { await sql`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from, source, change_order_id) values (${A.orgId}, ${seeded.p}, ${seeded.c1}, 1, '2026-12-01', 'change_order', ${co1})`; return false; } catch { return true; }
})());

// manual budget edit never supersedes the CO line; CO lines can't be edited by hand
const manual = await act(() => budgetActions.createBudgetLine({ projectId: seeded.p, categoryId: seeded.c1, budgetedAmountUsdMinor: "16000000", budgetedAtCurrency: "USD", effectiveFrom: "2026-12-01" }));
const b1c = await budgetOf(seeded.c1);
check("B3 re-baselining the original budget (160,000) keeps the CO line", !manual.error && b1c.o === "16000000" && b1c.c === "1200000" && b1c.n === 1, JSON.stringify({ b1c, e: manual.error }));
const coLine = await one(sql`select id from dev_budget_lines where change_order_id = ${co1}`);
check("B3 editing / deleting a CO-generated line by hand is refused", !!(await act(() => budgetActions.updateBudgetLine({ id: coLine.id, budgetedAmountUsdMinor: "1", effectiveFrom: "2026-12-01" }))).error && !!(await act(() => budgetActions.deleteBudgetLine(coLine.id))).error);
await act(() => budgetActions.createBudgetLine({ projectId: seeded.p, categoryId: seeded.c1, budgetedAmountUsdMinor: "15000000", budgetedAtCurrency: "USD", effectiveFrom: "2026-12-02" }));

// commitment raised -> claim cap raised
const capNow = await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "62000.00" }));
check("B4 claim cap now includes the approved variation (62,000 claimable)", okR(capNow), errOf(capNow));
check("B4 ... but not one cent more", !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "0.01" }))));

// all-or-nothing: a CO that would drop the commitment below claimed fails entirely
const coBig = await mkCo("Descope", -9000000n, "USD");
const failApprove = await act(() => coActions.transitionChangeOrder({ changeOrderId: coBig, to: "approved", budgetCategoryId: seeded.c1, commitmentId: seeded.com }));
const coBigRow = await one(sql`select status, budget_applied_at from change_orders where id = ${coBig}`);
check("B5 CO that would cut the commitment below what is claimed is refused AND stays un-approved (one transaction)", !!failApprove.error && /already claimed/i.test(failApprove.error) && coBigRow.status === "requested" && coBigRow.budget_applied_at === null, failApprove.error);
await act(() => claims.voidSubcontractClaim({ claimId: res(capNow).claimId! }));

// IDR CO converts at the FX snapshot (160,000,000 IDR / 16,000 = 10,000 USD), negative = saving
const coIdr = await mkCo("Spec downgrade", -16000000000n, "IDR");
const apIdr = await act(() => coActions.transitionChangeOrder({ changeOrderId: coIdr, to: "approved", budgetCategoryId: seeded.c2 }));
const b2 = await budgetOf(seeded.c2);
check("B6 IDR change order converted at 16,000 -> -10,000.00 USD (negative saving)", !apIdr.error && b2.c === "-1000000" && b2.o === "5000000", JSON.stringify({ b2, e: apIdr.error }));
const cancelIdr = await act(() => coActions.transitionChangeOrder({ changeOrderId: coIdr, to: "cancelled" }));
const b2b = await budgetOf(seeded.c2);
check("B6 cancelling an approved CO reverses its budget line", !cancelIdr.error && b2b.c === "0" && b2b.n === 0, JSON.stringify(b2b));
check("B6 reversed CO cannot be re-applied", !(((await act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: coIdr, categoryId: seeded.c2 }))).result as R).ok));

// approve without a category: nothing applied, shown as "not applied", can apply later
const coLater = await mkCo("Later allocation", 500000n, "USD");
const apLater = await act(() => coActions.transitionChangeOrder({ changeOrderId: coLater, to: "approved" }));
check("B7 approve without category -> not applied yet (budget unchanged)", !apLater.error && (await budgetOf(seeded.c2)).n === 0 && (await one(sql`select budget_applied_at from change_orders where id = ${coLater}`)).budget_applied_at === null);
const rep0 = (await report.getProjectCostReport(db, A.orgId, seeded.p))!;
check("B7 cost report warns about the approved-but-unapplied CO (5,000)", rep0.warnings.unappliedApprovedCos === 1 && rep0.warnings.unappliedApprovedUsdMinor === 500000n, JSON.stringify(rep0.warnings, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
check("B7 apply later requires a category", !((await act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: coLater, categoryId: "" as never }))).result as R | undefined)?.ok);
const applyLater = await act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: coLater, categoryId: seeded.c2 }));
check("B7 apply later works (+5,000 on Finishes)", (applyLater.result as R).ok === true && (await budgetOf(seeded.c2)).c === "500000");

// pending CO = exposure only
const coPending = await mkCo("Pending pool", 500000n, "USD");
await act(() => coActions.transitionChangeOrder({ changeOrderId: coPending, to: "under_review" }));

// ============ A: cost report ============
const rep = (await report.getProjectCostReport(db, A.orgId, seeded.p))!;
const row = (id: string) => rep.rows.find((r) => r.categoryId === id)!;
const s1 = row(seeded.c1);
check("C1 Structure: original 150,000 / approved COs 12,000 / revised 162,000", s1.originalBudgetUsd === 15000000n && s1.approvedCoUsd === 1200000n && s1.revisedBudgetUsd === 16200000n, JSON.stringify(s1, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
check("C1 committed 112,000 (100,000 + variation)", s1.committedUsd === 11200000n);
check("C1 invoiced 50,000 (claims 20,000 + 30,000)", s1.incurredUsd === 5000000n);
check("C1 paid 20,000 (18,000 + 2,000 released)", s1.paidUsd === 2000000n);
check("C1 retention held 0 (all released)", s1.retentionHeldUsd === 0n);
check("C1 cost to complete = max(162,000-112,000,0)=50,000 + unclaimed 62,000 = 112,000", s1.costToCompleteUsd === 11200000n, s1.costToCompleteUsd.toString());
check("C1 anticipated final cost 162,000, variance 0, no overrun", s1.anticipatedFinalCostUsd === 16200000n && s1.varianceUsd === 0n && !s1.isOverrun);
const s2 = row(seeded.c2);
check("C2 Finishes: original 50,000 + approved 5,000; pending CO exposure shown separately", s2.originalBudgetUsd === 5000000n && s2.approvedCoUsd === 500000n && s2.pendingCoExposureUsd === 0n);
check("C2 pending COs without a category are unallocated exposure: +5,000 pool and the -90,000 descope = -85,000", rep.unallocatedPendingCoUsd === -8500000n, rep.unallocatedPendingCoUsd.toString());
check("C3 totals add up", rep.totals.revisedBudgetUsd === 16200000n + 5500000n && rep.totals.paidUsd === 2000000n);

// retention held shows up before release: new claim on a fresh commitment
await sql`set session_replication_role = replica`;
const [com2] = await sql`insert into dev_commitments_ledger (organization_id, project_id, category_id, commitment_code, amount_usd_minor, amount_currency, amount_original_minor, fx_rate_at_commit, description, committed_date, status, retention_percent)
  values (${A.orgId}, ${seeded.p}, ${seeded.c2}, ${"CM2-" + tag}, 8000000, 'USD', 8000000, 1, 'Finishes subcontract', '2026-03-01', 'open', 5) returning id`;
await sql`set session_replication_role = origin`;
const k = await act(() => claims.createSubcontractClaim({ commitmentId: com2.id, mode: "amount", amount: "40000" }));
await act(() => claims.submitSubcontractClaim({ claimId: res(k).claimId! }));
await act(() => claims.approveSubcontractClaim({ claimId: res(k).claimId! }));
await act(() => claims.paySubcontractClaim({ claimId: res(k).claimId!, bankAccountId: seeded.bank, paymentDate: "2026-12-12" }));
const rep2 = (await report.getProjectCostReport(db, A.orgId, seeded.p))!;
const t2 = rep2.rows.find((r) => r.categoryId === seeded.c2)!;
check("C4 Finishes after a 40,000 claim with 5% retention: incurred 40,000, paid 38,000, retention held 2,000", t2.incurredUsd === 4000000n && t2.paidUsd === 3800000n && t2.retentionHeldUsd === 200000n, JSON.stringify(t2, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
check("C4 cost to complete = max(55,000-80,000,0) + unclaimed 40,000 = 40,000; AFC 80,000 > revised 55,000 -> overrun +25,000", t2.costToCompleteUsd === 4000000n && t2.anticipatedFinalCostUsd === 8000000n && t2.varianceUsd === 2500000n && t2.isOverrun, JSON.stringify(t2, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

// override
const ov = await act(() => reportActions.setCostToCompleteOverride({ projectId: seeded.p, categoryId: seeded.c1, amount: "200,000.00", note: "re-tender of roof", slug: "x" }));
const rep3 = (await report.getProjectCostReport(db, A.orgId, seeded.p))!;
const o1 = rep3.rows.find((r) => r.categoryId === seeded.c1)!;
check("C5 manual override replaces cost to complete: AFC = 50,000 + 200,000", (ov.result as R).ok === true && o1.isOverridden && o1.costToCompleteUsd === 20000000n && o1.anticipatedFinalCostUsd === 25000000n && o1.isOverrun && o1.autoCostToCompleteUsd === 11200000n);
check("C5 override needs a note", !((await act(() => reportActions.setCostToCompleteOverride({ projectId: seeded.p, categoryId: seeded.c1, amount: "5", note: "" }))).result as R).ok);
await act(() => reportActions.setCostToCompleteOverride({ projectId: seeded.p, categoryId: seeded.c1, amount: "" }));
check("C5 clearing restores the estimate", !(await report.getProjectCostReport(db, A.orgId, seeded.p))!.rows.find((r) => r.categoryId === seeded.c1)!.isOverridden);

// CSV
const csvRes = await exportRoute.GET(new Request("http://x"), { params: Promise.resolve({ projectId: seeded.p }) });
const csv = await csvRes.text();
check("C6 CSV export (200, attachment, header + category rows + total)", csvRes.status === 200 && /attachment/.test(csvRes.headers.get("content-disposition") ?? "") && csv.startsWith("Category code,Category,Original budget") && /162000\.00/.test(csv) && /TOTAL/.test(csv), csv.split("\r\n").slice(0, 3).join(" | "));

// ============ B attacks A ============
loginAs(B);
const snap = async () => JSON.stringify({
  claims: await sql`select id, status, invoice_id, claim_amount_minor::text from dev_subcontract_claims where organization_id = ${A.orgId} order by id`,
  inv: await sql`select id, paid_minor::text, retention_released_minor::text, status from dev_invoices where organization_id = ${A.orgId} order by id`,
  com: await sql`select id, amount_original_minor::text, retention_percent::text, status from dev_commitments_ledger where organization_id = ${A.orgId} order by id`,
  co: await sql`select id, status, budget_applied_at is not null a from change_orders where organization_id = ${A.orgId} order by id`,
  bl: await sql`select id, budgeted_amount_usd_minor::text, superseded_at is null act from dev_budget_lines where organization_id = ${A.orgId} order by id`,
  ov: await sql`select count(*)::int n from dev_cost_forecast_overrides where organization_id = ${A.orgId}`,
  tx: await sql`select count(*)::int n from dev_transactions where organization_id = ${A.orgId}`,
});
const before = await snap();
const bankB = (await sql`select id from dev_bank_accounts limit 0`);
void bankB;
const [bankOfB] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${B.orgId}, ${"BKB" + tag}, 'B Ops', 'bank', 'USD', 1000000000, 1000000000) returning id`;
const [extraClaim] = await sql`select id from dev_subcontract_claims where organization_id = ${A.orgId} and status = 'approved' limit 1`;
const [subClaim] = await sql`select id from dev_subcontract_claims where organization_id = ${A.orgId} and status = 'draft' limit 1`;
void subClaim;

check("X1 B cannot raise a claim on A's commitment", !okR(await act(() => claims.createSubcontractClaim({ commitmentId: seeded.com, mode: "amount", amount: "1" }))));
check("X2 B cannot submit / approve / reject / void A's claims", !okR(await act(() => claims.submitSubcontractClaim({ claimId: c2Id }))) && !okR(await act(() => claims.approveSubcontractClaim({ claimId: c2Id }))) && !okR(await act(() => claims.rejectSubcontractClaim({ claimId: c2Id, reason: "nope nope" }))) && !okR(await act(() => claims.voidSubcontractClaim({ claimId: c2Id }))));
check("X3 B cannot pay A's claim (not even from B's own bank account)", !okR(await act(() => claims.paySubcontractClaim({ claimId: extraClaim.id, bankAccountId: bankOfB.id, paymentDate: "2026-12-12", amount: "1" }))));
check("X4 B cannot release A's retention or change its default %", !okR(await act(() => claims.releaseCommitmentRetention({ commitmentId: seeded.com, releaseType: "other", note: "attack release" }))) && !okR(await act(() => claims.setCommitmentRetentionPercent({ commitmentId: seeded.com, percent: "0" }))));
check("X5 B cannot apply / transition A's change orders", !((await act(() => coBudget.applyChangeOrderToBudget({ changeOrderId: coPending, categoryId: seeded.cB }))).result as R | undefined)?.ok
  && !!(await act(() => coActions.transitionChangeOrder({ changeOrderId: coPending, to: "approved", budgetCategoryId: seeded.cB }))).error
  && !!(await act(() => coActions.transitionChangeOrder({ changeOrderId: coPending, to: "approved" }))).error);
check("X6 B cannot create a CO on A's project", !!(await act(() => coActions.createChangeOrder({ title: "x", projectId: seeded.p, initiatedByType: "arconique_internal", reason: "r", scopeChangeDescription: "s", costImpactMinor: 1n }))).error);
check("X7 B cannot set a forecast override on A's project (or with A's category)", !((await act(() => reportActions.setCostToCompleteOverride({ projectId: seeded.p, categoryId: seeded.c1, amount: "1", note: "attack" }))).result as R).ok && !((await act(() => reportActions.setCostToCompleteOverride({ projectId: seeded.pB, categoryId: seeded.c1, amount: "1", note: "attack" }))).result as R).ok);
check("X8 B cannot read A's cost report / claims view", (await report.getProjectCostReport(db, B.orgId, seeded.p)) === null && (await views.getCommitmentClaimsView(db, B.orgId, seeded.com)) === null);
const csvB = await exportRoute.GET(new Request("http://x"), { params: Promise.resolve({ projectId: seeded.p }) });
check("X9 B gets 404 on A's CSV export", csvB.status === 404);
// B's own legitimate flow still works (and is isolated)
await sql`set session_replication_role = replica`;
const [comB] = await sql`insert into dev_commitments_ledger (organization_id, project_id, category_id, commitment_code, amount_usd_minor, amount_currency, amount_original_minor, fx_rate_at_commit, description, committed_date, status)
  values (${B.orgId}, ${seeded.pB}, ${seeded.cB}, ${"CMB-" + tag}, 1000000, 'USD', 1000000, 1, 'B sub', '2026-03-01', 'open') returning id`;
await sql`set session_replication_role = origin`;
const bOwn = await act(() => claims.createSubcontractClaim({ commitmentId: comB.id, mode: "amount", amount: "100", vendorId: seeded.vend }));
check("X11 B cannot attach A's vendor to its own claim", !okR(bOwn));
const bOwn2 = await act(() => claims.createSubcontractClaim({ commitmentId: comB.id, mode: "amount", amount: "100", vendorId: seeded.vendB }));
check("X12 B's own claim works", okR(bOwn2), errOf(bOwn2));
const repB = (await report.getProjectCostReport(db, B.orgId, seeded.pB))!;
check("X13 B's cost report contains only B's data", repB.rows.every((r) => r.categoryId === seeded.cB || r.categoryId === "uncategorised") && repB.totals.committedUsd === 1000000n, JSON.stringify(repB.totals, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
const listB = await (await import("../../src/lib/development/server/change-orders/change-order-queries")).listChangeOrders({ projectId: seeded.p });
check("X14 B's CO list on A's project is empty (listChangeOrders now org-scoped)", listB.length === 0);
const after = await snap();
check("X15 after every attack, A's claims / invoices / commitments / COs / budget / overrides / transactions are byte-identical", before === after);

await done();
