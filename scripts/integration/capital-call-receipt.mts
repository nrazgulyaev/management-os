// Capital-call receipt -> investor wallet / capital account / ledger chain
// (wave 9 A; migration 0230). Marks wire receipts through the REAL server
// actions on a THROWAWAY local Postgres and asserts the money lands exactly once:
//   allocation -> capital_drawdowns(received) -> investor_wallets -> wallet_transactions
//   -> capital account "contributed" -> (bank row linked to the drawdown) -> GL Cr 3000.
// Also: double click / concurrent submit idempotency, changed-amount refusal,
// pro-rata split exactness across several commitments, LP self-confirm does NOT
// credit, cancelled call / no active commitment refusal, org B attacks.
// Run: same env as investor-esign.mts, script scripts/integration/capital-call-receipt.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CrA", "developer");
const B = await makeOrg("CrB", "developer");
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"cr" + tag}, ${"Fund " + tag}, 'Bali') returning id`;
const mkInv = async (code: string) => {
  const email = `${code.toLowerCase()}-${tag}@example.test`;
  const [i] = await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, kyc_status, contact_email) values (${A.orgId}, ${code + tag}, 'lp_private', ${"LP " + code}, 'approved', ${email}) returning id`;
  const authId = randomUUID();
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id, investor_id) values (${authId}, ${email}, ${"LP " + code}, ${A.orgId}, ${i.id}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'investor_viewer'`;
  return { id: i.id as string, authId };
};
const mkCommit = async (inv: string, code: string, usd: number) => {
  const [c] = await sql`insert into capital_commitments (organization_id, project_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status)
    values (${A.orgId}, ${proj.id}, ${inv}, ${code + tag}, ${usd}, 'USD', ${usd}, 1, 10, 'active') returning id`;
  const [w] = await sql`insert into investor_wallets (organization_id, commitment_id) values (${A.orgId}, ${c.id}) returning id`;
  return { id: c.id as string, wallet: w.id as string };
};
const lp1 = await mkInv("L1-");
const lp2 = await mkInv("L2-");
const lp3 = await mkInv("L3-"); // no active commitment after the call is issued
// LP1 holds TWO commitments on the project (7:3) -> a receipt must split exactly.
const c1a = await mkCommit(lp1.id, "C1A-", 7_000_000);
const c1b = await mkCommit(lp1.id, "C1B-", 3_000_000);
const c2 = await mkCommit(lp2.id, "C2-", 10_000_000);
const c3 = await mkCommit(lp3.id, "C3-", 5_000_000);

const cc = await import("../../src/lib/development/server/capital-call-actions");
const lpActions = await import("../../src/lib/investor-portal/capital-call-actions");
const rc = await import("../../src/lib/development/server/capital-account/capital-account-recompute");
const gl = await import("../../src/lib/development/server/general-ledger/construction-gl");
const { STANDARD_COA } = await import("../../src/lib/development/server/general-ledger/chart-of-accounts");
const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

const wallet = async (id: string) => (await sql`select available_balance_usd_minor a, total_drawn_usd_minor d from investor_wallets where id = ${id}`)[0];
const wtx = async (id: string) => await sql`select transaction_type, amount_usd_minor::text a, drawdown_id from wallet_transactions where wallet_id = ${id} order by created_at, id`;
const sumWallets = async (...ids: string[]) => (await sql`select coalesce(sum(available_balance_usd_minor),0)::text s from investor_wallets where id = any(${ids})`)[0].s as string;
type Rec = { allocationId: string; callId: string; callStatus: string; walletCredits: { commitmentId: string; usdMinor: string }[]; alreadyCredited: boolean };
const rec = (allocationId: string, cents: string, wire = "WIRE") =>
  act(() => cc.recordCapitalReceivedAction({ allocationId, receivedUsdMinor: cents, receivedAt: "2027-01-10", wireRef: wire }));

// ---- issue a $10,000.00 call across lp1 (10M) / lp2 (10M) / lp3 (5M) => 40% / 40% / 20% ----
loginAs(A);
const issued = await act(() => cc.issueCapitalCallAction({ projectId: proj.id, totalUsdMinor: "1000000", kind: "construction_milestone", purpose: "Slab pour", dueAt: "2027-01-15" }));
const call = issued.result!;
const allocs = await sql`select id, investor_id, allocated_usd::text au from capital_call_allocations where call_id = ${call.id}`;
const a1 = allocs.find((a) => a.investor_id === lp1.id)!;
const a2 = allocs.find((a) => a.investor_id === lp2.id)!;
const a3 = allocs.find((a) => a.investor_id === lp3.id)!;
check("call issued with 3 allocations (4,000 / 4,000 / 2,000)", allocs.length === 3 && a1.au === "4000.00" && a2.au === "4000.00" && a3.au === "2000.00", JSON.stringify(allocs.map((a) => a.au)));
// lp3's only commitment is closed before the wire arrives
await sql`update capital_commitments set status = 'closed' where id = ${c3.id}`;

// ---- BASELINE: nothing credited before any receipt ----
check("before any receipt: wallets are 0, no ledger rows", (await sumWallets(c1a.wallet, c1b.wallet, c2.wallet)) === "0" && (await wtx(c1a.wallet)).length === 0);

// ---- 1) record LP1's wire: $4,000.00 across two commitments ----
const r1 = await rec(a1.id, "400000", "W-LP1");
const res1 = r1.result as Rec;
check("receipt recorded; call -> partial", !!res1 && res1.callStatus === "partial" && res1.alreadyCredited === false, r1.error ?? JSON.stringify(res1));
const w1a = await wallet(c1a.wallet), w1b = await wallet(c1b.wallet);
check("wallets credited pro-rata 7:3 and the shares sum EXACTLY to the wire (280,000 + 120,000 cents)", w1a.a === "280000" && w1b.a === "120000" && BigInt(w1a.a) + BigInt(w1b.a) === 400000n && w1a.d === "280000" && w1b.d === "120000", JSON.stringify([w1a, w1b]));
const t1a = await wtx(c1a.wallet), t1b = await wtx(c1b.wallet);
check("one drawdown_received ledger row per wallet, linked to a drawdown", t1a.length === 1 && t1b.length === 1 && t1a[0].transaction_type === "drawdown_received" && !!t1a[0].drawdown_id && t1a[0].a === "280000");
const dds = await sql`select commitment_id, amount_usd_minor::text a, status, trigger_reason, capital_call_allocation_id, payment_reference from capital_drawdowns where capital_call_allocation_id = ${a1.id}`;
check("drawdown rows: status received, tagged with the allocation, wire ref kept", dds.length === 2 && dds.every((d) => d.status === "received" && d.payment_reference === "W-LP1" && d.capital_call_allocation_id === a1.id));
const acct1 = await rc.computeInvestorCapitalAccount(db, A.orgId, lp1.id);
check("LP1 capital account: contributed == wire received (4,000.00); cash 4,000.00", acct1.total.contributed === 400000n && acct1.total.cash === 400000n, `contributed=${acct1.total.contributed} cash=${acct1.total.cash}`);
const [alloc1] = await sql`select received_usd::text ru, wire_ref from capital_call_allocations where id = ${a1.id}`;
check("allocation stamped (received_usd 4000.00, wire ref)", alloc1.ru === "4000.00" && alloc1.wire_ref === "W-LP1");
const aud = await sql`select after from audit_events where entity_id = ${a1.id} and action = 'capital_call.receipt'`;
check("audit event lists the wallet credits", aud.length === 1 && Array.isArray(aud[0].after?.walletCredits) && aud[0].after.walletCredits.length === 2);

// ---- 2) double click (sequential) and concurrent double submit ----
const r1b = await rec(a1.id, "400000", "W-LP1");
check("exact repeat (double click): reported alreadyCredited, NO second credit", (r1b.result as Rec)?.alreadyCredited === true && (await sumWallets(c1a.wallet, c1b.wallet)) === "400000" && (await wtx(c1a.wallet)).length === 1, r1b.error ?? JSON.stringify(r1b.result));
check("... and the stored wire ref / amount were not overwritten", (await sql`select wire_ref from capital_call_allocations where id = ${a1.id}`)[0].wire_ref === "W-LP1");
const [rp, rq] = await Promise.all([rec(a2.id, "400000", "W-LP2"), rec(a2.id, "400000", "W-LP2")]);
const okCount = [rp, rq].filter((x) => x.result).length;
const w2 = await wallet(c2.wallet);
check("two CONCURRENT identical submits: wallet credited exactly once (4,000.00)", w2.a === "400000" && (await wtx(c2.wallet)).length === 1 && okCount >= 1, `ok=${okCount} wallet=${w2.a} errs=${rp.error ?? ""}|${rq.error ?? ""}`);
check("... and exactly one drawdown row exists for the allocation", (await sql`select count(*)::int n from capital_drawdowns where capital_call_allocation_id = ${a2.id}`)[0].n === 1);
check("call still partial while LP3 has not paid", (await sql`select status from capital_calls where id = ${call.id}`)[0].status === "partial");

// ---- 3) changed amount after credit is refused (no silent double credit) ----
const rChg = await rec(a1.id, "999999", "W-LP1-EDIT");
check("re-recording a credited receipt with a DIFFERENT amount is refused, wallet untouched", !!rChg.error && /already credited/.test(rChg.error) && (await sumWallets(c1a.wallet, c1b.wallet)) === "400000");

// ---- 4) no active commitment -> refused, nothing recorded ----
const r3 = await rec(a3.id, "200000", "W-LP3");
check("investor without an active commitment: refused with a clear reason, allocation NOT stamped", !!r3.error && /no active commitment/i.test(r3.error) && (await sql`select received_at from capital_call_allocations where id = ${a3.id}`)[0].received_at === null && (await sumWallets(c3.wallet)) === "0", r3.error ?? "");
await sql`update capital_commitments set status = 'active' where id = ${c3.id}`;

// ---- 5) LP self-confirm (portal) is a claim, NOT money: it must not credit the wallet ----
const lpAuth = (lp: { authId: string }) => { (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: lp.authId, email: "lp@example.test" }; };
lpAuth(lp3);
const claim = await lpActions.confirmCapitalCallWireReceived({ allocationId: a3.id, wireRef: "LP3-CLAIM" });
check("LP3 self-confirms the wire: allocation stamped but the wallet is NOT credited", claim.ok && (await sumWallets(c3.wallet)) === "0" && (await sql`select count(*)::int n from capital_drawdowns where capital_call_allocation_id = ${a3.id}`)[0].n === 0);
loginAs(A);
const r3b = await rec(a3.id, "200000", "W-LP3-BANK");
const res3 = r3b.result as Rec;
check("operator confirms against the bank statement: wallet credited once; call -> received", !!res3 && res3.alreadyCredited === false && res3.callStatus === "received" && (await sumWallets(c3.wallet)) === "200000", r3b.error ?? JSON.stringify(res3));
const r3c = await rec(a3.id, "200000", "W-LP3-BANK");
check("... and a repeat after the LP's own claim is still idempotent", (r3c.result as Rec)?.alreadyCredited === true && (await sumWallets(c3.wallet)) === "200000");

// ---- 6) reconciliation: money conserved end to end ----
const received = 400000n + 400000n + 200000n;
const credited = BigInt(await sumWallets(c1a.wallet, c1b.wallet, c2.wallet, c3.wallet));
const ledgerSum = BigInt((await sql`select coalesce(sum(amount_usd_minor),0)::text s from wallet_transactions where organization_id = ${A.orgId}`)[0].s);
const ddSum = BigInt((await sql`select coalesce(sum(amount_usd_minor),0)::text s from capital_drawdowns where organization_id = ${A.orgId} and capital_call_allocation_id is not null`)[0].s);
const allocRecv = BigInt((await sql`select coalesce(sum(round(received_usd*100)),0)::text s from capital_call_allocations where call_id = ${call.id}`)[0].s);
check("sum(received allocations) == sum(drawdowns) == sum(wallet ledger) == sum(wallet balances) == 10,000.00 wired", allocRecv === received && ddSum === received && ledgerSum === received && credited === received, `alloc=${allocRecv} dd=${ddSum} ledger=${ledgerSum} wallets=${credited}`);
const heal = await rc.recomputeWallets(db, { organizationId: A.orgId });
check("wallet recompute heals nothing (stored == ledger)", heal.healed === 0 && heal.failed === 0, JSON.stringify(heal));
const acctAll = (await Promise.all([lp1.id, lp2.id, lp3.id].map((i) => rc.computeInvestorCapitalAccount(db, A.orgId, i)))).reduce((n, a) => n + a.total.contributed, 0n);
check("capital accounts: total contributed across LPs == wired", acctAll === received, String(acctAll));

// ---- 7) bank ledger / GL: a bank row linked to the received drawdown posts Dr 1000 / Cr 3000 ----
await sql`set session_replication_role = replica`;
for (const a of STANDARD_COA) await sql`insert into chart_of_accounts (organization_id, code, name, type, normal_balance) values (${A.orgId}, ${a.code}, ${a.name}, ${a.type}, ${a.normalBalance})`;
const [bank] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${A.orgId}, ${"BK" + tag}, 'Fund USD', 'bank', 'USD', 0, 0) returning id`;
const [ddRow] = await sql`select id, amount_usd_minor::text a from capital_drawdowns where capital_call_allocation_id = ${a2.id}`;
const [dtx] = await sql`insert into dev_transactions (organization_id, transaction_code, bank_account_id, direction, project_id, amount_minor, currency, amount_usd_minor, fx_rate_at_transaction, transaction_date, description, related_drawdown_id)
  values (${A.orgId}, ${"BT" + tag}, ${bank.id}, 'inflow', ${proj.id}, ${ddRow.a}, 'USD', ${ddRow.a}, 1, '2027-01-10', 'Wire LP2 capital call', ${ddRow.id}) returning id`;
await sql`set session_replication_role = origin`;
const posted = await gl.postTransactionToGl(db, A.orgId, dtx.id);
const bal = async (code: string) => (await sql`select coalesce(sum(l.debit_minor),0)::text d, coalesce(sum(l.credit_minor),0)::text c from journal_lines l join chart_of_accounts a on a.id = l.account_id where l.organization_id = ${A.orgId} and a.code = ${code}`)[0];
const cash = await bal("1000"), cap = await bal("3000");
check("bank inflow linked to the received drawdown posts to the GL: Dr 1000 Cash 4,000.00 / Cr 3000 Investor Capital 4,000.00", posted.outcome === "posted" && cash.d === "400000" && cap.c === "400000", JSON.stringify({ posted, cash, cap }));
check("NOTE: recording the receipt itself does not create a bank row (operator/bank import does; the drawdown id is what links them)", (await sql`select count(*)::int n from dev_transactions where organization_id = ${A.orgId}`)[0].n === 1);

// ---- 8) cancelled call refused ----
const issued2 = await act(() => cc.issueCapitalCallAction({ projectId: proj.id, totalUsdMinor: "100000", kind: "bridge", purpose: "Bridge", dueAt: "2027-03-01" }));
const call2 = issued2.result!;
const [b1] = await sql`select id from capital_call_allocations where call_id = ${call2.id} order by id limit 1`;
await sql`update capital_calls set status = 'cancelled' where id = ${call2.id}`;
const rCx = await rec(b1.id, "1000", "W-X");
check("receipt on a cancelled call refused, no credit", !!rCx.error && /cancelled/.test(rCx.error) && (await sql`select count(*)::int n from capital_drawdowns where capital_call_allocation_id = ${b1.id}`)[0].n === 0);

// ---- 9) org B attacks ----
const [a4] = await sql`select id from capital_call_allocations where call_id = ${call.id} and investor_id = ${lp2.id}`;
const snap = async () => `${await sumWallets(c1a.wallet, c1b.wallet, c2.wallet, c3.wallet)}|${(await sql`select count(*)::int n from capital_drawdowns`)[0].n}|${(await sql`select count(*)::int n from wallet_transactions`)[0].n}`;
const before = await snap();
loginAs(B);
const atk = await rec(a4.id, "50", "EVIL");
check("org B cannot record a wire on org A's allocation (not found), nothing changed", !!atk.error && /not found/i.test(atk.error) && (await snap()) === before && (await sql`select wire_ref from capital_call_allocations where id = ${a4.id}`)[0].wire_ref === "W-LP2");

// ---- a capital call requested from the commitment page is the org's own row and is listed there ----
loginAs(A);
const dda = await import("../../src/lib/development/server/drawdown-actions");
const { getCommitment } = await import("../../src/lib/development/server/commitments");
const reqd = await act(() => dda.requestDrawdown({ commitmentId: c2.id, amountMinor: "12300", currency: "USD", fxRateAtDrawdown: "1", dueDate: "2027-03-01", triggerReason: "manual" }));
const [own] = await sql`select organization_id o from capital_drawdowns where id = ${reqd.result?.id ?? null}`;
check("requested drawdown carries the org", own?.o === A.orgId, reqd.error ?? JSON.stringify(own));
const listed = (await getCommitment(c2.id))?.drawdowns.some((d) => d.id === reqd.result?.id);
// The legacy shape the read path still tolerates; production's NOT NULL is lifted on this throwaway database to seed it.
await sql`alter table capital_drawdowns alter organization_id drop not null`;
await sql`update capital_drawdowns set organization_id = null where id = ${reqd.result!.id}`;
const legacy = (await getCommitment(c2.id))?.drawdowns.some((d) => d.id === reqd.result?.id);
check("commitment page lists it, including a legacy row without an org", !!listed && !!legacy);

await done();
