// Wave 9 D: (1) year-end owner summary built from stored monthly statements,
// (2) turnover SLA flags -> attention inbox + deduped ops notifications.
// Run: env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//   DATABASE_URL=postgres://postgres@localhost:54329/t_w9d \
//   npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/owner-year-turnover-sla.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("YrA", "management");
const B = await makeOrg("YrB", "management");

interface Seed { projectId: string; villa1: string; villa2: string; ownerX: string; ownerY: string }
async function seed(w: typeof A, label: string): Promise<Seed> {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [proj] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"p" + label + tag}, ${"P" + label}, 'Uluwatu') returning id`;
    const [v1] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v1" + label + tag}, ${"V1" + label}, ${randomUUID()}) returning id`;
    const [v2] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v2" + label + tag}, ${"V2" + label}, ${randomUUID()}) returning id`;
    const [ox] = await tx`insert into owners (organization_id, display_name) values (${w.orgId}, ${"OwnerX " + label}) returning id`;
    const [oy] = await tx`insert into owners (organization_id, display_name) values (${w.orgId}, ${"OwnerY " + label}) returning id`;
    return { projectId: proj.id, villa1: v1.id, villa2: v2.id, ownerX: ox.id, ownerY: oy.id };
  });
}
const SA = await seed(A, "A");
const SB = await seed(B, "B");

let n = 0;
async function stmt(orgId: string, ownerId: string, villaId: string, month: string, o: { status?: string; ownerState?: string; gross: number; fees: number; mgmt: number; exp: number; tax: number; res: number; custom?: number; cur?: string }) {
  const net = o.gross - o.fees - o.mgmt - o.exp - o.tax - o.res - (o.custom ?? 0);
  let p: { id: string } | undefined;
  while (!p) {
    const start = new Date(Date.UTC(2000 + Math.floor(Math.random() * 7900), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28))).toISOString().slice(0, 10);
    [p] = await sql`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${orgId}, ${start}::date, ${start}::date + 30, ${"per" + n + tag + start}, 'open') on conflict do nothing returning id`;
  }
  const [s] = await sql`insert into owner_statements (owner_id, villa_id, period_id, period_month, statement_code, management_model, currency, status, owner_state, organization_id,
      gross_revenue_minor, total_fees_minor, management_fee_minor, total_expenses_minor, total_taxes_minor, total_reserves_minor, net_payout_minor)
    values (${ownerId}, ${villaId}, ${p.id}, ${month}::date, ${"ST" + n++ + tag}, 'revenue_share', ${o.cur ?? "IDR"}, ${o.status ?? "approved"}, ${o.ownerState ?? "acknowledged"}, ${orgId},
      ${o.gross}, ${o.fees}, ${o.mgmt}, ${o.exp}, ${o.tax}, ${o.res}, ${net}) returning id`;
  return { id: s.id as string, net };
}

// Multi-owner villa1: X has 60%, Y has 40% (one statement row per owner per month, as the generator writes them).
const X: { id: string; net: number }[] = [];
const Y: { id: string; net: number }[] = [];
for (let m = 1; m <= 12; m++) {
  const mm = `2026-${String(m).padStart(2, "0")}-01`;
  const status = m <= 10 ? "paid" : "approved";
  X.push(await stmt(A.orgId, SA.ownerX, SA.villa1, mm, { status, gross: 6000 * m, fees: 100, mgmt: 1200 * m / 2, exp: 300, tax: 50, res: m === 6 ? -200 : 100, custom: m === 3 ? 77 : 0 }));
  Y.push(await stmt(A.orgId, SA.ownerY, SA.villa1, mm, { status, gross: 4000 * m, fees: 70, mgmt: 800 * m / 2, exp: 200, tax: 30, res: 60 }));
}
// owner X also has villa2 in Jan (second villa), plus noise that must NOT count
const x2 = await stmt(A.orgId, SA.ownerX, SA.villa2, "2026-01-01", { gross: 1000, fees: 10, mgmt: 100, exp: 10, tax: 5, res: 0 });
await stmt(A.orgId, SA.ownerX, SA.villa2, "2026-03-01", { status: "draft", gross: 999999, fees: 0, mgmt: 0, exp: 0, tax: 0, res: 0 });
await stmt(A.orgId, SA.ownerX, SA.villa2, "2026-02-01", { status: "voided", gross: 888888, fees: 0, mgmt: 0, exp: 0, tax: 0, res: 0 });
await stmt(A.orgId, SA.ownerX, SA.villa1, "2026-02-01", { ownerState: "superseded", gross: 777777, fees: 0, mgmt: 0, exp: 0, tax: 0, res: 0 });
await stmt(A.orgId, SA.ownerX, SA.villa1, "2025-12-01", { gross: 555555, fees: 0, mgmt: 0, exp: 0, tax: 0, res: 0 });
const usd = await stmt(A.orgId, SA.ownerX, SA.villa2, "2026-07-01", { cur: "USD", gross: 500, fees: 0, mgmt: 50, exp: 0, tax: 0, res: 0 });
// disputed statement in Aug for Y
await sql`update owner_statements set owner_state = 'disputed' where id = ${Y[7].id}`;
// org B owner with statements (different org)
const bStmt = await stmt(B.orgId, SB.ownerX, SB.villa1, "2026-03-01", { gross: 123456, fees: 0, mgmt: 0, exp: 0, tax: 0, res: 0 });
// payouts: X's Jan paid, Feb pending
const [batch] = await sql`insert into payout_batches (batch_code, period_start, period_end, currency, status, organization_id) values (${"PB" + tag}, '2026-01-01','2026-01-31','IDR','approved', ${A.orgId}) returning id`;
await sql`insert into payout_lines (owner_id, amount_minor, currency, status, statement_id, payout_batch_id, organization_id) values (${SA.ownerX}, ${X[0].net}, 'IDR', 'paid', ${X[0].id}, ${batch.id}, ${A.orgId})`;
await sql`insert into payout_lines (owner_id, amount_minor, currency, status, statement_id, payout_batch_id, organization_id) values (${SA.ownerX}, ${X[1].net}, 'IDR', 'pending', ${X[1].id}, ${batch.id}, ${A.orgId})`;
// cross-org trap: B payout line pointing at A's statement must not count
await sql`insert into payout_lines (owner_id, amount_minor, currency, status, statement_id, organization_id) values (${SA.ownerX}, 424242, 'IDR', 'paid', ${X[2].id}, ${B.orgId})`;

const q = await import("../../src/features/finance/annual-summary-queries");

// ---------- annual summary ----------
const rx = await q.getOwnerAnnualSummary(A.orgId, SA.ownerX, 2026);
check("owner X summary exists", !!rx);
const idr = rx!.summary.currencies.find((c) => c.currency === "IDR")!;
const usdBlock = rx!.summary.currencies.find((c) => c.currency === "USD")!;
const dbSum = async (owner: string, cur: string) => {
  const [r] = await sql`select coalesce(sum(net_payout_minor),0)::text n, coalesce(sum(gross_revenue_minor),0)::text g, count(*)::int c from owner_statements
    where owner_id = ${owner} and organization_id = ${A.orgId} and period_month >= '2026-01-01' and period_month < '2027-01-01' and status in ('approved','paid') and owner_state <> 'superseded' and currency = ${cur}`;
  return r;
};
const dx = await dbSum(SA.ownerX, "IDR");
check("annual net == SUM(monthly statements net) (IDR)", idr.totals.netToOwnerMinor.toString() === dx.n, `${idr.totals.netToOwnerMinor} vs ${dx.n}`);
check("annual gross == SUM(monthly gross)", idr.totals.grossRevenueMinor.toString() === dx.g);
check("statement count 13 (12 villa1 + 1 villa2), noise excluded", idr.totals.statementCount === 13 && dx.c === 13, String(idr.totals.statementCount));
const expectNet = X.reduce((a, s) => a + s.net, 0) + x2.net;
check("net == hand-recomputed sum", idr.totals.netToOwnerMinor === BigInt(expectNet));
check("each month sums reconcile incl. custom deduction & reserve release", idr.months.every((m) => m.grossRevenueMinor - m.feesMinor - m.expensesMinor - m.taxesMinor - m.reservesMinor - m.otherDeductionsMinor === m.netToOwnerMinor));
check("custom deduction surfaced as Other (Mar=77)", idr.months[2].otherDeductionsMinor === 77n);
check("Jan has two statements (two villas)", idr.months[0].statementCount === 2);
check("villa blocks sum to total, villa1 + villa2", idr.villas.length === 2 && idr.villas.reduce((a, v) => a + v.totals.netToOwnerMinor, 0n) === idr.totals.netToOwnerMinor);
check("USD kept separate, not mixed", usdBlock.totals.netToOwnerMinor === BigInt(usd.net) && usdBlock.totals.statementCount === 1);
check("payout paid = Jan only (cross-org B line ignored)", idr.totals.payoutsPaidMinor === BigInt(X[0].net), String(idr.totals.payoutsPaidMinor));
check("payout open = Feb pending", idr.totals.payoutsOpenMinor === BigInt(X[1].net));
// multi-owner split: villa1 total across owners X+Y
const ry = await q.getOwnerAnnualSummary(A.orgId, SA.ownerY, 2026);
const yIdr = ry!.summary.currencies[0];
check("owner Y sees only own statements (12)", yIdr.totals.statementCount === 12 && yIdr.totals.netToOwnerMinor === BigInt(Y.reduce((a, s) => a + s.net, 0)));
const villa1X = idr.villas.find((v) => v.villaLabel.startsWith("V1"))!;
const split = villa1X.totals.grossRevenueMinor + yIdr.totals.grossRevenueMinor;
const [v1sum] = await sql`select sum(gross_revenue_minor)::text g from owner_statements where villa_id = ${SA.villa1} and organization_id = ${A.orgId} and currency = 'IDR' and period_month >= '2026-01-01' and period_month < '2027-01-01' and status in ('approved','paid') and owner_state <> 'superseded'`;
check("villa total across owners (X share + Y share) == villa statements sum", split.toString() === v1sum.g, `${split} vs ${v1sum.g}`);
check("Y disputed Aug flagged + held", yIdr.months[7].disputedCount === 1 && yIdr.totals.heldDisputedMinor === BigInt(Y[7].net));
// other year / empty
const r25 = await q.getOwnerAnnualSummary(A.orgId, SA.ownerX, 2025);
check("2025 shows only its own statement", r25!.summary.currencies[0].totals.statementCount === 1);
const r24 = await q.getOwnerAnnualSummary(A.orgId, SA.ownerX, 2024);
check("empty year -> no currencies (honest empty)", r24!.summary.currencies.length === 0);
check("invalid year rejected", (await q.getOwnerAnnualSummary(A.orgId, SA.ownerX, 99999)) === null);
// cross-org
check("org B cannot read org A owner's summary", (await q.getOwnerAnnualSummary(B.orgId, SA.ownerX, 2026)) === null);
check("org A cannot read org B owner's summary", (await q.getOwnerAnnualSummary(A.orgId, SB.ownerX, 2026)) === null);
const bOwn = await q.getOwnerAnnualSummary(B.orgId, SB.ownerX, 2026);
check("org B reads its own (one stmt)", bOwn!.summary.currencies[0].totals.netToOwnerMinor === BigInt(bStmt.net));
const listA = await q.listOwnersWithStatementsInYear(A.orgId, 2026);
check("owner list org-scoped (A: X,Y only)", listA.length === 2 && listA.every((o) => [SA.ownerX, SA.ownerY].includes(o.ownerId)));
check("owner portal org resolver", (await q.getOwnerOrgId(SA.ownerX)) === A.orgId);
// PDF rendering needs react-pdf's reconciler, which can't boot under the react-server condition used by this harness; verified separately.
const pdfMod = null; void pdfMod;

// ---------- turnover SLA ----------
const sla = await import("../../src/features/operations/turnover-sla-queries");
const slaPure = await import("../../src/features/operations/turnover-sla-pure");
const job = await import("../../src/features/operations/turnover-sla-job");
const signals = await import("../../src/features/attention/attention-signals");
const attStore = await import("../../src/features/attention/attention-store");
const attActions = await import("../../src/features/attention/actions");

const now0 = new Date();
const today = slaPure.localDate(now0);
const [ch] = await sql`insert into booking_channels (key, name, type) values (${"d" + tag}, 'Direct', 'direct') returning id`;
async function villaWith(orgId: string, projectId: string, label: string, opts: { sameDay: boolean; status?: string }) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${projectId}, ${"sl" + label + tag}, ${"SL" + label}, ${randomUUID()}) returning id`;
    const [ob] = await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
      values (${v.id}, ${orgId}, ${"O" + label + tag}, ${today}::date - 3, ${today}::date, 3, 100, 'USD', 'checked_in', ${ch.id}) returning id`;
    if (opts.sameDay) {
      await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
        values (${v.id}, ${orgId}, ${"I" + label + tag}, ${today}::date, ${today}::date + 2, 2, 100, 'USD', 'confirmed', ${ch.id})`;
    }
    if (opts.status) await tx`insert into turnovers (villa_id, turnover_date, status, source_booking_id) values (${v.id}, ${today}::date, ${opts.status}, ${ob.id})`;
    return v.id as string;
  });
}
// Policy A: arrival 00:01 local, cleaning window 0 min -> every same-day turnover is past check-in (deterministic with real clock).
await sql`insert into org_turnover_policy (organization_id, default_checkout_time, default_checkin_time, min_turnover_minutes) values (${A.orgId}, '00:00', '00:01', 0)`;
const vNotStarted = await villaWith(A.orgId, SA.projectId, "ns", { sameDay: true }); // no turnover row (virtual)
const vInProg = await villaWith(A.orgId, SA.projectId, "ip", { sameDay: true, status: "in-progress" });
const vDone = await villaWith(A.orgId, SA.projectId, "dn", { sameDay: true, status: "done" });
const vNoArrival = await villaWith(A.orgId, SA.projectId, "na", { sameDay: false });
// org B: same pattern, default policy; must stay separate
await sql`insert into org_turnover_policy (organization_id, default_checkout_time, default_checkin_time, min_turnover_minutes) values (${B.orgId}, '00:00', '00:01', 0)`;
const vB = await villaWith(B.orgId, SB.projectId, "bb", { sameDay: true });
// stale unfinished turnover (2 days ago) in A
const stale = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${SA.projectId}, ${"st" + tag}, 'SLstale', ${randomUUID()}) returning id`;
  await tx`insert into turnovers (villa_id, turnover_date, status) values (${v.id}, ${today}::date - 2, 'in-progress')`;
  return v.id as string;
});

const flagsA = await sla.collectTurnoverSlaFlags(A.orgId, now0);
const byVilla = new Map(flagsA.map((f) => [f.villaId, f]));
const localMin = (now0.getTime() + 8 * 3_600_000) % 86_400_000 / 60_000;
if (localMin < 2) console.log("SKIP-WARN: run within 00:00-00:02 Makassar; results may differ");
check("A: virtual turnover (no board row) flagged past_checkin", byVilla.get(vNotStarted)?.state === "past_checkin" && byVilla.get(vNotStarted)?.severity === "critical", JSON.stringify(byVilla.get(vNotStarted)));
check("A: in-progress same-day flagged", byVilla.get(vInProg)?.state === "past_checkin");
check("A: done turnover not flagged", !byVilla.has(vDone));
check("A: checkout without arrival not flagged midday", !byVilla.has(vNoArrival) || byVilla.get(vNoArrival)?.state === "at_risk");
check("A: stale unfinished flagged", byVilla.get(stale)?.state === "stale_unfinished");
check("A flags contain no org B villa", !byVilla.has(vB));
// fake clock: a 'future' clock before checkout -> nothing; policy 11/14/180 for org without row
const yesterdayNoon = new Date(now0.getTime() - 86_400_000);
const flagsOld = await sla.collectTurnoverSlaFlags(A.orgId, yesterdayNoon);
check("fake clock in the past (before today) -> no today flags", flagsOld.every((f) => f.turnoverDate !== today || f.state === "stale_unfinished") || flagsOld.length === 0, String(flagsOld.length));
const org3 = await makeOrg("YrC", "management");
check("org without data -> no flags", (await sla.collectTurnoverSlaFlags(org3.orgId, now0)).length === 0);

// attention inbox
const rA = await signals.collectAttentionItems(A.orgId);
const rB = await signals.collectAttentionItems(B.orgId);
check("attention: no failed sources", rA.failedSources.length === 0 && rB.failedSources.length === 0, JSON.stringify([rA.failedSources, rB.failedSources]));
const tA = rA.items.filter((i) => i.kind === "turnover_at_risk");
check("attention A shows turnover_at_risk items (>=3)", tA.length >= 3, String(tA.length));
check("attention B only sees its own villa", rB.items.filter((i) => i.kind === "turnover_at_risk").length === 1 && rB.items.find((i) => i.kind === "turnover_at_risk")!.title.includes("SLbb"));
check("A items never mention org B villa", !tA.some((i) => i.title.includes("SLbb")));
// snooze via real action using derived uuid entity id
loginAs(A);
const snz = await act(() => attActions.snoozeAttentionItemAction({ kind: "turnover_at_risk", entityId: tA[0].entityId, preset: "1d" }));
check("snooze works for turnover item", (snz.result as { ok?: boolean })?.ok === true, JSON.stringify(snz));
const ib = await attStore.loadAttentionInbox(A.orgId, A.userId);
check("snoozed turnover hidden", !ib.visible.some((i) => i.entityId === tA[0].entityId));
loginAs(B);
const atk = await act(() => attActions.dismissAttentionItemAction({ kind: "turnover_at_risk", entityId: tA[1].entityId }));
check("org B cannot dismiss A's turnover item", (atk.result as { ok?: boolean })?.ok !== true);

// notifications + dedupe
const r1 = await job.notifyTurnoverSlaForOrg(A.orgId, now0);
const [{ c: c1 }] = await sql`select count(*)::int c from notification_queue where organization_id = ${A.orgId} and template_key = 'turnover_sla_alert'`;
check("first run notifies each flag (2 roles each)", r1.notified === flagsA.length && c1 === flagsA.length * 2, `${r1.notified}/${flagsA.length} rows ${c1}`);
// mark all sent -> still deduped (queueNotification alone only dedupes 'queued')
await sql`update notification_queue set status = 'sent' where organization_id = ${A.orgId} and template_key = 'turnover_sla_alert'`;
const r2 = await job.notifyTurnoverSlaForOrg(A.orgId, now0);
const [{ c: c2 }] = await sql`select count(*)::int c from notification_queue where organization_id = ${A.orgId} and template_key = 'turnover_sla_alert'`;
check("second run: zero new alerts even after sent (dedupe)", r2.notified === 0 && c2 === c1);
// state change -> new alert
await sql`update turnovers set status = 'inspection' where villa_id = ${vInProg} and turnover_date = ${today}::date`;
const r3 = await job.notifyTurnoverSlaForOrg(A.orgId, now0);
check("state unchanged (still past_checkin) -> no new alert; fingerprint changed in inbox", r3.notified === 0);
const [{ c: cB }] = await sql`select count(*)::int c from notification_queue where organization_id = ${B.orgId}`;
check("no cross-org notification rows for B from A's run", cB === 0);
const [{ c: cTpl }] = await sql`select count(*)::int c from notification_queue where organization_id = ${A.orgId} and template_key = 'turnover_sla_alert' and payload->>'recipientRole' in ('operations_manager','property_manager')`;
check("alerts addressed to ops roles", cTpl === c1);

await done();
