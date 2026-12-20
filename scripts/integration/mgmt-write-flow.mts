// Management OS write path on a THROWAWAY local Postgres, through the REAL
// server actions (auth stubbed by _harness): villa -> rate plan/quote ->
// booking -> payment -> owner statement (math) -> lifecycle -> payout, ops
// tasks + turnover automation, and a second org attacking the same ids.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/mgmt-write-flow.mts
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const A = await makeOrg("MA", "management");
const B = await makeOrg("MB", "management");
const [projA] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"pa" + tag}, 'Proj A', 'Bali') returning id`;
const [projB] = await sql`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"pb" + tag}, 'Proj B', 'Bali') returning id`;

const { createVillaAction } = await import("../../src/features/villas/actions");
const { createRatePlanAction, createRatePlanSeasonAction } = await import("../../src/features/pricing/actions");
const { quoteForRange } = await import("../../src/features/pricing/services");
const { createBookingAction } = await import("../../src/features/bookings/actions");
const { recordBookingPaymentAction } = await import("../../src/features/bookings/detail-actions");
const fin = await import("../../src/features/finance/actions");
const gen = await import("../../src/features/finance/statement-generation");
const ops = await import("../../src/features/operations/actions");

// ---------------- A. villa ----------------
loginAs(A);
const rV = await act(() => createVillaAction(null, fd({ projectId: projA.id, unitCode: "V1", slug: "v1-" + tag, name: "Villa One", bedrooms: 3, managementModel: "individual", status: "ready" })));
const [villa] = await sql`select id, project_id from villas where slug = ${"v1-" + tag}`;
check("A create villa (redirect to detail, row in DB, under own project)", !!rV.redirect && villa?.project_id === projA.id, rV.error ?? rV.redirect ?? "");
const rVx = await act(() => createVillaAction(null, fd({ projectId: projB.id, unitCode: "X1", slug: "x1-" + tag, bedrooms: 1 })));
check("A villa under ANOTHER org's project refused", (rVx.result as { ok?: boolean })?.ok === false, JSON.stringify(rVx.result ?? rVx.error));

// ---------------- B. pricing + booking ----------------
const rPlan = await act(() => createRatePlanAction(null, fd({ name: "Std", villaId: villa.id, baseCurrency: "USD", baseNightlyRate: 200 })));
const planId = (rPlan.result as { ratePlanId?: string })?.ratePlanId;
check("B rate plan created", !!planId, JSON.stringify(rPlan.result ?? rPlan.error));
const rSeason = await act(() => createRatePlanSeasonAction(null, fd({ ratePlanId: planId, name: "Peak", startsOn: "2026-11-12", endsOn: "2026-11-12", multiplier: 1.5 })));
check("B season created", (rSeason.result as { ok?: boolean })?.ok === true, JSON.stringify(rSeason.result ?? rSeason.error));
const q = await act(() => quoteForRange({ villaId: villa.id, checkIn: "2026-11-10", checkOut: "2026-11-13" }));
const quote = q.result!;
check("B quote 3 nights = 200+200+300 USD = 70000 minor", quote?.available === true && quote.grossAmountMinor === 70000 && quote.nights === 3, JSON.stringify({ g: quote?.grossAmountMinor, r: quote?.reason, e: q.error }));

const gross = (quote?.grossAmountMinor ?? 0) / 100;
const rBk = await act(() => createBookingAction(null, fd({ villaId: villa.id, bookingCode: "BK-" + tag, status: "confirmed", checkIn: "2026-11-10", checkOut: "2026-11-13", adults: 2, currency: "USD", grossAmount: gross, cleaningFeeAmount: 50, channelFeeAmount: 70, paymentFeeAmount: 20 })));
const [bk] = await sql`select id, nights, gross_amount, net_expected_amount, organization_id, status from bookings where booking_code = ${"BK-" + tag}`;
check("B booking created in own org, nights=3", !!rBk.redirect && bk?.organization_id === A.orgId && bk.nights === 3, rBk.error ?? JSON.stringify(rBk.result));
check("B booking net_expected = gross + cleaning − channel − payment (700+50−70−20=660)", Number(bk?.net_expected_amount) === 660, String(bk?.net_expected_amount));
const rOv = await act(() => createBookingAction(null, fd({ villaId: villa.id, bookingCode: "BK2-" + tag, status: "confirmed", checkIn: "2026-11-11", checkOut: "2026-11-14", currency: "USD", grossAmount: 100 })));
check("B overlapping booking refused", (rOv.result as { ok?: boolean })?.ok === false, JSON.stringify(rOv.result ?? rOv.error));

// ---------------- C. payment ----------------
const rPay = await act(() => recordBookingPaymentAction(bk.id, fd({ method: "transfer", amount: 330, receivedAt: "2026-11-01", note: "deposit 50%" })));
const rPay2 = await act(() => recordBookingPaymentAction(bk.id, fd({ method: "cash", amount: 330, receivedAt: "2026-11-10" })));
const pays = await sql`select amount, status, organization_id from booking_payments where booking_id = ${bk.id} order by received_at`;
check("C two payments recorded captured, org-stamped, sum 660", pays.length === 2 && pays.every((p) => p.status === "captured" && p.organization_id === A.orgId) && pays.reduce((s, p) => s + Number(p.amount), 0) === 660, JSON.stringify(pays) + (rPay.error ?? "") + (rPay2.error ?? ""));
const rPayBad = await act(() => recordBookingPaymentAction(bk.id, fd({ method: "cash", amount: -5 })));
check("C negative/zero payment refused", (rPayBad.result as { ok?: boolean })?.ok === false);

// ---------------- D. owner statement ----------------
const [owner] = await sql`insert into owners (organization_id, display_name, email, commission_pct) values (${A.orgId}, 'Owner One', 'o@example.test', 0.25) returning id`;
await sql`insert into ownership_shares (owner_id, organization_id, villa_id, share_percent, model, starts_on, status) values (${owner.id}, ${A.orgId}, ${villa.id}, 60, 'individual', '2026-01-01', 'active')`;
const stm = await act(() => gen.generateStatementForOwnerVilla(A.orgId, owner.id, villa.id, "2026-11-01"));
const sum = stm.result;
check("D statement generated", !!sum, stm.error ?? "");
const [st] = await sql`select * from owner_statements where id = ${sum!.statementId}`;
const lines = await sql`select line_type, amount_minor, source_table from statement_lines where statement_id = ${st.id}`;
const fx = Number(st.fx_rate_snapshot);
const g = Math.round(Math.round(700 * fx * 100) * 0.6);
const fee = Math.round(Math.round(70 * fx * 100) * 0.6);
const tax = Math.round(g * 0.11), res = Math.round(g * 0.03), mg = Math.round(g * 0.25);
const net = g - fee - tax - res - mg;
check("D gross = 60% of 700 USD @fx", BigInt(st.gross_revenue_minor) === BigInt(g), `${st.gross_revenue_minor} vs ${g} fx=${fx}`);
check("D channel fee = 60% of 70 USD @fx", BigInt(st.total_fees_minor) === BigInt(fee), `${st.total_fees_minor} vs ${fee}`);
check("D mgmt fee 25% of gross, tax 11%, reserve 3%", BigInt(st.management_fee_minor) === BigInt(mg) && BigInt(st.total_taxes_minor) === BigInt(tax) && BigInt(st.total_reserves_minor) === BigInt(res));
check("D net payout = gross − fee − tax − reserve − mgmt", BigInt(st.net_payout_minor) === BigInt(net), `${st.net_payout_minor} vs ${net}`);
check("D signed statement lines sum to net payout", lines.reduce((s, l) => s + BigInt(l.amount_minor), 0n) === BigInt(st.net_payout_minor));
check("D revenue line linked to the booking", lines.some((l) => l.line_type === "revenue" && l.source_table === "bookings"));
check("D statement stamped with org + draft + period_month", st.organization_id === A.orgId && st.status === "draft" && JSON.stringify(st.period_month).includes("2026-11-01"), JSON.stringify({o: st.organization_id, s: st.status, p: st.period_month}));
const again = await act(() => gen.generateStatementForOwnerVilla(A.orgId, owner.id, villa.id, "2026-11-01"));
const cnt = await sql`select count(*)::int c from owner_statements where owner_id=${owner.id} and period_month='2026-11-01'`;
const [stNow] = await sql`select id, net_payout_minor from owner_statements where owner_id=${owner.id} and period_month='2026-11-01'`;
check("D regenerate keeps same net", BigInt(stNow.net_payout_minor) === BigInt(net));
st.id = stNow.id;
check("D regenerate is idempotent (one row)", cnt[0].c === 1 && !!again.result);
// cleaning fee & payment fee: informational probe, not an assertion of intent
const cleaningInStmt = lines.some((l) => /clean/i.test(String(l.source_table)));
console.log("INFO cleaning fee/payment fee on booking are NOT reflected in the statement (cleaningInStmt=" + cleaningInStmt + ")");

// ---------------- E. statement lifecycle + payout ----------------
const setSt = (id: string, next: string) => act(() => fin.setStatementStatusAction(null, fd({ id, next })));
const sk = await setSt(st.id, "paid");
check("E draft→paid jump refused", (sk.result as { ok?: boolean })?.ok === false);
for (const n of ["issued", "approved"]) await setSt(st.id, n);
const [st2] = await sql`select status, issued_at, approved_at from owner_statements where id=${st.id}`;
check("E draft→issued→approved with timestamps", st2.status === "approved" && !!st2.issued_at && !!st2.approved_at);
const rBatch = await act(() => fin.createPayoutBatchAction(null, fd({ batchCode: "PB-" + tag, periodStart: "2026-11-01", periodEnd: "2026-11-30", currency: "IDR" })));
const [batch] = await sql`select id, status, organization_id from payout_batches where batch_code=${"PB-" + tag}`;
check("E payout batch created (draft, org-stamped)", !!rBatch.redirect && batch?.status === "draft" && batch.organization_id === A.orgId, rBatch.error ?? "");
const rLine = await act(() => fin.createPayoutLineAction(null, fd({ payoutBatchId: batch.id, ownerId: owner.id, statementId: st.id, amountMinor: String(st.net_payout_minor), currency: "IDR", reference: "NOV payout" })));
const [pl] = await sql`select id, status, amount_minor, statement_id from payout_lines where payout_batch_id=${batch.id}`;
check("E payout line created = statement net", (rLine.result as { ok?: boolean })?.ok === true && BigInt(pl.amount_minor) === BigInt(st.net_payout_minor) && pl.statement_id === st.id, JSON.stringify(rLine.result ?? rLine.error));
const rMis = await act(() => fin.createPayoutLineAction(null, fd({ payoutBatchId: batch.id, ownerId: owner.id, amountMinor: "100", currency: "USD" })));
check("E currency-mismatched line refused", (rMis.result as { ok?: boolean })?.ok === false);
const setLn = (id: string, next: string) => act(() => fin.setPayoutLineStatusAction(null, fd({ id, next })));
const skp = await setLn(pl.id, "paid");
check("E pending→paid jump refused", (skp.result as { ok?: boolean })?.ok === false);
await setLn(pl.id, "approved"); await setLn(pl.id, "paid");
await act(() => fin.setPayoutBatchStatusAction(null, fd({ id: batch.id, next: "approved" })));
const rBp = await act(() => fin.setPayoutBatchStatusAction(null, fd({ id: batch.id, next: "paid" })));
const [plF] = await sql`select status, paid_at from payout_lines where id=${pl.id}`;
const [bF] = await sql`select status from payout_batches where id=${batch.id}`;
check("E payout line paid (paid_at) + batch paid", plF.status === "paid" && !!plF.paid_at && bF.status === "paid", JSON.stringify({ plF, bF, e: rBp.result ?? rBp.error }));
await setSt(st.id, "paid");
const [st3] = await sql`select status from owner_statements where id=${st.id}`;
check("E statement approved→paid", st3.status === "paid");

// ---------------- F. ops: tasks + turnover ----------------
const autoTasks = await sql`select id, title, category, status, scheduled_for, due_at from operation_tasks where booking_id=${bk.id} order by created_at`;
check("F booking automation spawned turnover/cleaning task(s) on confirm", autoTasks.length >= 1, `tasks=${autoTasks.map((t) => t.title + "[" + t.category + "]").join(" | ")}`);
const staff = await sql`insert into app_users (email, full_name, organization_id) values (${"hk-" + tag + "@example.test"}, 'HK Staff', ${A.orgId}) returning id`;
const rT = await act(() => ops.createOperationTaskAction(null, fd({ title: "Deep clean pool deck " + tag, category: "housekeeping", priority: "high", villaId: villa.id })));
const [task] = await sql`select id, status, organization_id, task_code from operation_tasks where title=${'Deep clean pool deck ' + tag}`;
check("F create housekeeping task (open, org-stamped)", (rT.result as { ok?: boolean })?.ok === true && task?.status === "open" && task.organization_id === A.orgId, JSON.stringify(rT.result ?? rT.error));
const rAs = await act(() => ops.assignOperationTaskAction(null, fd({ id: task.id, assignedTo: staff[0].id })));
const [t2] = await sql`select status, assigned_to from operation_tasks where id=${task.id}`;
check("F assign → scheduled + assignee set", t2.status === "scheduled" && t2.assigned_to === staff[0].id, JSON.stringify(rAs.result ?? rAs.error));
const upd = (status: string) => act(() => ops.updateOperationTaskStatusAction(null, fd({ id: task.id, status })));
const jump = await upd("approved");
check("F scheduled→approved jump refused", (jump.result as { ok?: boolean })?.ok === false);
await upd("in_progress"); await upd("completed");
const [t3] = await sql`select status, started_at, completed_at from operation_tasks where id=${task.id}`;
check("F in_progress→completed stamps started/completed", t3.status === "completed" && !!t3.started_at && !!t3.completed_at);
const rTk = await act(() => ops.createMaintenanceTicketAction(null, fd({ title: "AC not cooling " + tag, issueCategory: "ac", severity: "p1", villaId: villa.id, currency: "USD", estimatedCostMinor: "15000" })));
const [tk] = await sql`select id, status, villa_id, project_id from maintenance_tickets where title=${'AC not cooling ' + tag}`;
console.log("INFO maintenance ticket columns:", JSON.stringify(tk), rTk.error ?? JSON.stringify(rTk.result));
const mt = (status: string) => act(() => ops.updateMaintenanceTicketStatusAction(null, fd({ id: tk.id, status })));
for (const s of ["in_progress", "resolved"]) await mt(s);
const [tk2] = await sql`select status, resolved_at from maintenance_tickets where id=${tk.id}`;
check("F maintenance ticket open→in_progress→resolved (resolved_at)", tk2.status === "resolved" && !!tk2.resolved_at, JSON.stringify(tk2));
// ticket WITHOUT a villa/project: who can ever move it?
await act(() => ops.createMaintenanceTicketAction(null, fd({ title: "General lobby bulb " + tag, issueCategory: "electrical", severity: "p3" })));
const [orphan] = await sql`select id from maintenance_tickets where title=${'General lobby bulb ' + tag}`;
const rOrph = await act(() => ops.updateMaintenanceTicketStatusAction(null, fd({ id: orphan.id, status: "in_progress" })));
check("F ticket created without villa can still be worked by its own org", (rOrph.result as { ok?: boolean })?.ok === true, JSON.stringify(rOrph.result ?? rOrph.error));

// ---------------- G. TENANCY: org B attacks org A ids ----------------
loginAs(B);
const tAttack = async (name: string, p: Promise<{ result?: unknown; redirect?: string; error?: string }>, mutated: () => Promise<boolean>) => {
  const r = await p;
  const res = r.result as { ok?: boolean } | undefined;
  const rejected = !!r.error || res?.ok === false;
  const changed = await mutated();
  check(`G ${name}`, rejected && !changed, `rejected=${rejected} changed=${changed} ${r.error ?? JSON.stringify(r.result ?? "")}`);
};
await tAttack("B cannot record payment on A's booking", act(() => recordBookingPaymentAction(bk.id, fd({ method: "cash", amount: 1 }))), async () => (await sql`select 1 from booking_payments where booking_id=${bk.id}`).length !== 2);
await tAttack("B cannot move A's statement", act(() => fin.setStatementStatusAction(null, fd({ id: st.id, next: "voided" }))), async () => (await sql`select status from owner_statements where id=${st.id}`)[0].status !== "paid");
await tAttack("B cannot mark A's payout line", act(() => fin.setPayoutLineStatusAction(null, fd({ id: pl.id, next: "failed" }))), async () => (await sql`select status from payout_lines where id=${pl.id}`)[0].status !== "paid");
await tAttack("B cannot reassign A's task", act(() => ops.assignOperationTaskAction(null, fd({ id: task.id, assignedTo: B.userId }))), async () => (await sql`select assigned_to from operation_tasks where id=${task.id}`)[0].assigned_to !== staff[0].id);
await tAttack("B cannot change A's task status", act(() => ops.updateOperationTaskStatusAction(null, fd({ id: task.id, status: "cancelled" }))), async () => (await sql`select status from operation_tasks where id=${task.id}`)[0].status !== "completed");
await tAttack("B cannot move A's maintenance ticket", act(() => ops.updateMaintenanceTicketStatusAction(null, fd({ id: tk.id, status: "closed" }))), async () => (await sql`select status from maintenance_tickets where id=${tk.id}`)[0].status !== "resolved");
const gB = await act(() => gen.generateStatementForOwnerVilla(B.orgId, owner.id, villa.id, "2026-11-01"));
check("G B cannot generate a statement from A's owner+villa", gB.result === null || gB.result === undefined, JSON.stringify(gB.result ?? gB.error));
const cB = await sql`select count(*)::int c from owner_statements where organization_id=${B.orgId}`;
check("G ...and no statement row exists for B", cB[0].c === 0);
// B creates a booking on A's villa (villa id from another tenant)
const bX = await act(() => createBookingAction(null, fd({ villaId: villa.id, bookingCode: "EVIL-" + tag, status: "confirmed", checkIn: "2027-03-01", checkOut: "2027-03-03", currency: "USD", grossAmount: 1 })));
const evil = await sql`select id, organization_id from bookings where booking_code=${"EVIL-" + tag}`;
check("G B cannot book A's villa", evil.length === 0, `created=${evil.length} org=${evil[0]?.organization_id === B.orgId ? "B(caller)" : evil[0]?.organization_id}`);
// B creates a task / ticket pointing at A's villa
await act(() => ops.createOperationTaskAction(null, fd({ title: "EVIL task " + tag, category: "admin", villaId: villa.id })));
const evT = await sql`select id from operation_tasks where title=${"EVIL task " + tag}`;
check("G B cannot attach a task to A's villa", evT.length === 0, `created=${evT.length}`);
await act(() => ops.createMaintenanceTicketAction(null, fd({ title: "EVIL ticket " + tag, issueCategory: "ac", severity: "p3", villaId: villa.id })));
const evK = await sql`select id from maintenance_tickets where title=${"EVIL ticket " + tag}`;
const evKorg = evK.length ? (await sql`select count(*)::int c from maintenance_tickets m join villas v on v.id=m.villa_id join projects p on p.id=v.project_id where m.id=${evK[0].id} and p.organization_id=${A.orgId}`)[0].c : 0;
check("G B cannot attach a maintenance ticket to A's villa", evK.length === 0, `created=${evK.length} (resolves into A's org via villa: ${evKorg === 1})`);
// payout line for A's owner / A's statement from B
const bBatch = await act(() => fin.createPayoutBatchAction(null, fd({ batchCode: "PBB-" + tag, periodStart: "2026-11-01", periodEnd: "2026-11-30", currency: "IDR" })));
const [bb] = await sql`select id from payout_batches where batch_code=${"PBB-" + tag}`;
const bPl = await act(() => fin.createPayoutLineAction(null, fd({ payoutBatchId: bb.id, ownerId: owner.id, amountMinor: "1", currency: "IDR" })));
const bPlRows = await sql`select id from payout_lines where payout_batch_id=${bb.id}`;
check("G B cannot create a payout line for A's owner", bPlRows.length === 0, `created=${bPlRows.length}`);

await done();
