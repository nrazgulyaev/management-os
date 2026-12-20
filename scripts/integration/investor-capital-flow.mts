// Investor money path on a THROWAWAY local Postgres through the REAL server
// actions: capital call (pro-rata) -> wire received -> drawdown confirm (wallet
// credit) -> distribution declare/execute -> capital-account balance, then a
// second org attacking the same ids.
// Run: see mgmt-write-flow.mts header (same env / flags).
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const A = await makeOrg("IA", "developer");
const B = await makeOrg("IB", "developer");
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"ip" + tag}, ${'Fund ' + tag}, 'Bali') returning id`;
const mkInv = async (code: string, name: string) => (await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, kyc_status) values (${A.orgId}, ${code + tag}, 'individual', ${name}, 'approved') returning id`)[0].id as string;
const inv1 = await mkInv("L1-", "LP One"), inv2 = await mkInv("L2-", "LP Two");
const mkCommit = async (inv: string, code: string, usdMinor: number) => (await sql`insert into capital_commitments (organization_id, project_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status)
  values (${A.orgId}, ${proj.id}, ${inv}, ${code + tag}, ${usdMinor}, 'USD', ${usdMinor}, 1, 10, 'active') returning id`)[0].id as string;
const c1 = await mkCommit(inv1, "CM1-", 60_000_000), c2 = await mkCommit(inv2, "CM2-", 40_000_000);
const w1 = (await sql`insert into investor_wallets (organization_id, commitment_id) values (${A.orgId}, ${c1}) returning id`)[0].id as string;
const w2 = (await sql`insert into investor_wallets (organization_id, commitment_id) values (${A.orgId}, ${c2}) returning id`)[0].id as string;

const cc = await import("../../src/lib/development/server/capital-call-actions");
const dd = await import("../../src/lib/development/server/drawdown-actions");
const dist = await import("../../src/lib/development/server/distribution-actions");
const rc = await import("../../src/lib/development/server/capital-account/capital-account-recompute");
const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

loginAs(A);
// ---- capital call ----
const rCall = await act(() => cc.issueCapitalCallAction({ projectId: proj.id, totalUsdMinor: "10000000", kind: "construction_milestone", purpose: "Slab pour", dueAt: "2027-01-15" }));
const call = rCall.result!;
check("I1 capital call issued, 2 allocations", !!call && call.allocationCount === 2, rCall.error ?? JSON.stringify(call));
const allocs = await sql`select a.id, a.investor_id, a.allocated_usd, c.status, c.total_usd, c.organization_id from capital_call_allocations a join capital_calls c on c.id=a.call_id where c.id=${call.id} order by a.allocated_usd desc`;
check("I1 pro-rata 60/40 of $100,000.00 -> 60,000.00 / 40,000.00, sums to total", allocs.length === 2 && Number(allocs[0].allocated_usd) === 60000 && Number(allocs[1].allocated_usd) === 40000 && allocs[0].organization_id === A.orgId, JSON.stringify(allocs.map((a) => a.allocated_usd)));
const [r1, r2] = [allocs.find((a) => a.investor_id === inv1)!, allocs.find((a) => a.investor_id === inv2)!];
const rRec1 = await act(() => cc.recordCapitalReceivedAction({ allocationId: r1.id, receivedUsdMinor: "6000000", receivedAt: "2027-01-10", wireRef: "WIRE-1" }));
check("I2 first wire -> call partial", rRec1.result?.callStatus === "partial", rRec1.error ?? JSON.stringify(rRec1.result));
const rRec2 = await act(() => cc.recordCapitalReceivedAction({ allocationId: r2.id, receivedUsdMinor: "4000000", receivedAt: "2027-01-11", wireRef: "WIRE-2" }));
check("I2 second wire -> call received", rRec2.result?.callStatus === "received", rRec2.error ?? JSON.stringify(rRec2.result));
const rShort = await act(() => cc.issueCapitalCallAction({ projectId: proj.id, totalUsdMinor: "0", purpose: "x", dueAt: "2027-02-01" }));
check("I1 zero-amount call refused", !!rShort.error);

// Does a RECEIVED capital call reach the investor's capital account / wallet?
const acct0 = await rc.computeInvestorCapitalAccount(db, A.orgId, inv1);
const [wA] = await sql`select available_balance_usd_minor, total_drawn_usd_minor from investor_wallets where id=${w1}`;
check("I3 received capital-call wire is reflected in LP capital account (contributed 60,000.00)", acct0.total.contributed === 6_000_000n, `contributed=${acct0.total.contributed} wallet.available=${wA.available_balance_usd_minor} drawn=${wA.total_drawn_usd_minor}`);

// ---- drawdown path (the one that credits wallets) ----
const reqDd = async (c: string, usd: number) => act(() => dd.requestDrawdown({ commitmentId: c, amountMinor: String(usd), currency: "USD", fxRateAtDrawdown: "1", dueDate: "2027-01-15", triggerReason: "milestone_call" }));
const d1 = await reqDd(c1, 6_000_000), d2 = await reqDd(c2, 4_000_000);
check("I4 drawdowns requested (#1 each)", d1.result?.drawdownNumber === 1 && d2.result?.drawdownNumber === 1, d1.error ?? d2.error ?? "");
const cf = (id: string) => act(() => dd.confirmDrawdownReceipt({ drawdownId: id, paymentMethod: "bank_wire", paymentReference: "W-" + id.slice(0, 4), receivedAt: "2027-01-12" }));
const cf1 = await cf(d1.result!.id), cf2 = await cf(d2.result!.id);
check("I4 confirm credits wallets (60,000.00 / 40,000.00)", cf1.result?.newAvailableBalanceUsdMinor === "6000000" && cf2.result?.newAvailableBalanceUsdMinor === "4000000", cf1.error ?? cf2.error ?? JSON.stringify(cf1.result));
const cfAgain = await cf(d1.result!.id);
check("I4 double confirm refused, wallet not double-credited", !!cfAgain.error && (await sql`select available_balance_usd_minor a from investor_wallets where id=${w1}`)[0].a === "6000000", cfAgain.error ?? "");

// ---- distribution (capital return $20,000 -> 12,000 / 8,000) ----
const rDecl = await act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "2000000", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-02-01" }));
const dec = rDecl.result!;
check("I5 declare: 2 allocations, fully allocated", !!dec && dec.allocationCount === 2 && dec.totalAllocatedUsdMinor === "2000000" && dec.unallocatedUsdMinor === "0", rDecl.error ?? JSON.stringify(dec));
const al = await sql`select commitment_id, capital_return_amount_usd_minor c, status from distribution_allocations where distribution_id=${dec.distributionId}`;
check("I5 pro-rata by outstanding capital: 12,000.00 / 8,000.00", al.find((a) => a.commitment_id === c1)?.c === "1200000" && al.find((a) => a.commitment_id === c2)?.c === "800000", JSON.stringify(al));
const rEx = await act(() => dist.executeDistribution(dec.distributionId));
check("I5 execute credits wallets, 2 allocations", rEx.result?.executedAllocations === 2 && rEx.result.totalExecutedUsdMinor === "2000000", rEx.error ?? JSON.stringify(rEx.result));
const rEx2 = await act(() => dist.executeDistribution(dec.distributionId));
check("I5 re-execute refused (no double credit)", !!rEx2.error, rEx2.error ?? "");
const wal1 = (await sql`select available_balance_usd_minor a, total_returned_capital_usd_minor r from investor_wallets where id=${w1}`)[0];
check("I5 wallet 1: available 72,000.00, returned 12,000.00", wal1.a === "7200000" && wal1.r === "1200000", JSON.stringify(wal1));
const wt = await sql`select transaction_type, amount_usd_minor from wallet_transactions where wallet_id=${w1} order by created_at, id`;
check("I5 ledger has drawdown_received 60,000 + capital_return 12,000", wt.map((t) => t.transaction_type).sort().join() === "capital_return,drawdown_received" && wt.some((t) => t.transaction_type === "capital_return" && t.amount_usd_minor === "1200000"), JSON.stringify(wt));
const acct1 = await rc.computeInvestorCapitalAccount(db, A.orgId, inv1);
check("I6 capital account: contributed 60,000.00, cash 72,000.00", acct1.total.contributed === 6_000_000n && acct1.total.cash === 7_200_000n, `contributed=${acct1.total.contributed} cash=${acct1.total.cash} economic=${acct1.total.economic}`);
const rec = await rc.recomputeWallets(db, { organizationId: A.orgId });
const wal1b = (await sql`select available_balance_usd_minor a from investor_wallets where id=${w1}`)[0];
check("I6 wallet recompute heals nothing (stored == ledger)", rec.healed === 0 && wal1b.a === "7200000", JSON.stringify(rec));
const over = await act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "99999999", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-03-01" }));
const overAl = over.result ? await sql`select sum(capital_return_amount_usd_minor)::bigint s from distribution_allocations where distribution_id=${over.result.distributionId}` : [{ s: "0" }];
check("I5 capital return capped at outstanding capital (80,000.00), remainder unallocated", over.result?.totalAllocatedUsdMinor === "8000000" && over.result.unallocatedUsdMinor === "91999999".replace("91999999", String(99999999 - 8000000)), over.error ?? JSON.stringify(over.result));

// dB: kept 'declared' for the tenancy attacks below
const dB = await act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "100000", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-04-01" }));
// Two overlapping declared distributions each sized to the FULL outstanding capital: executing both must not return more than was drawn.
const over2 = await act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "8000000", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-03-02" }));
await act(() => dist.executeDistribution(over.result!.distributionId));
const ex2 = await act(() => dist.executeDistribution(over2.result!.distributionId));
const tot = (await sql`select sum(total_drawn_usd_minor)::bigint d, sum(total_returned_capital_usd_minor)::bigint r from investor_wallets where organization_id=${A.orgId}`)[0];
check("I7 overlapping declared capital returns can't return more than drawn (100,000.00)", BigInt(tot.r) <= BigInt(tot.d), `drawn=${tot.d} returned=${tot.r} exec2=${ex2.error ?? JSON.stringify(ex2.result)}`);

// ---- ref collision: another org's project with the SAME NAME issues its first call ----
const [projB] = await sql`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"ipb" + tag}, ${'Fund ' + tag}, 'Bali') returning id`;
const [invB] = await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, kyc_status) values (${B.orgId}, ${"LB-" + tag}, 'individual', 'LP B', 'approved') returning id`;
await sql`insert into capital_commitments (organization_id, project_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status) values (${B.orgId}, ${projB.id}, ${invB.id}, ${"CMB-" + tag}, 1000000, 'USD', 1000000, 1, 10, 'active')`;
loginAs(B);
const rCallB = await act(() => cc.issueCapitalCallAction({ projectId: projB.id, totalUsdMinor: "100000", purpose: "first call", dueAt: "2027-05-01" }));
check("I8 another org's same-named project can issue its first capital call (ref unique across ALL tenants!)", !!rCallB.result?.id, (rCallB.error ?? "").slice(0, 160));

// ---- tenancy ----
loginAs(B);
const tAtt = async (name: string, p: Promise<{ result?: unknown; error?: string }>, changed: () => Promise<boolean>) => {
  const r = await p; const changedNow = await changed();
  check(`T ${name}`, !!r.error && !changedNow, `err=${r.error ?? "NONE (accepted)"} changed=${changedNow}`);
};
await tAtt("B cannot record a wire on A's allocation", act(() => cc.recordCapitalReceivedAction({ allocationId: r1.id, receivedUsdMinor: "1", receivedAt: "2027-02-01", wireRef: "EVIL" })), async () => (await sql`select wire_ref from capital_call_allocations where id=${r1.id}`)[0].wire_ref === "EVIL");
await tAtt("B cannot issue a call on A's project", act(() => cc.issueCapitalCallAction({ projectId: proj.id, totalUsdMinor: "100", purpose: "x", dueAt: "2027-02-01" })), async () => (await sql`select 1 from capital_calls where project_id=${proj.id} and organization_id=${B.orgId}`).length > 0);
await tAtt("B cannot request a drawdown on A's commitment", act(() => dd.requestDrawdown({ commitmentId: c1, amountMinor: "100", currency: "USD", fxRateAtDrawdown: "1", dueDate: "2027-02-01", triggerReason: "manual" })), async () => (await sql`select 1 from capital_drawdowns where commitment_id=${c1} and drawdown_number=2`).length > 0);
const dX = await act(() => dd.requestDrawdown({ commitmentId: c1, amountMinor: "1", currency: "USD", fxRateAtDrawdown: "1", dueDate: "2027-02-01", triggerReason: "manual" }));
await tAtt("B cannot confirm A's (pending) drawdown", act(() => dd.confirmDrawdownReceipt({ drawdownId: d1.result!.id, paymentMethod: "cash" })), async () => false);
// B tries to execute / cancel A's declared distribution
await tAtt("B cannot execute A's declared distribution", act(() => dist.executeDistribution(dB.result!.distributionId)), async () => (await sql`select status from distributions where id=${dB.result!.distributionId}`)[0].status !== "declared");
await tAtt("B cannot cancel A's declared distribution", act(() => dist.cancelDistribution(dB.result!.distributionId, "evil")), async () => (await sql`select status from distributions where id=${dB.result!.distributionId}`)[0].status !== "declared");
await tAtt("B cannot declare a distribution on A's project", act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "100", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-04-01" })), async () => (await sql`select 1 from distributions where organization_id=${B.orgId}`).length > 0);
await done();
