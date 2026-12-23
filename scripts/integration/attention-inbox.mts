// Needs-attention inbox + payout-blocker explainer on a THROWAWAY local Postgres
// (after drizzle/0212_attention_inbox.sql): every signal source, ranking order,
// per-user snooze/dismiss/restore with fingerprint re-surface, and org B
// attacking org A (reads, snooze/dismiss/restore actions, blocker loader).
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w5b \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/attention-inbox.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("AttA", "management");
const B = await makeOrg("AttB", "management");
const A2 = await makeOrg("AttA2", "management"); // a second user would share org; use separate org-less check below

const ids = {
  A: {} as Record<string, string>,
  B: {} as Record<string, string>,
};

async function seed(w: typeof A, bag: Record<string, string>, label: string) {
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [proj] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"p" + label + tag}, ${"Proj " + label}, 'Uluwatu') returning id`;
    const [villa] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v" + label + tag}, ${"V" + label}, ${randomUUID()}) returning id`;
    const [owner] = await tx`insert into owners (organization_id, display_name) values (${w.orgId}, ${"Owner " + label}) returning id`;
    const pStart = new Date(Date.UTC(2100 + Math.floor(Math.random() * 800), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 20))).toISOString().slice(0, 10);
    const [period] = await tx`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${w.orgId}, ${pStart}::date, ${pStart}::date + 30, ${"Oct " + label + tag}, 'open') returning id`;
    const mkStmt = async (code: string, status: string, ownerState: string, extra = "") => {
      const [s] = await tx`insert into owner_statements (owner_id, period_id, statement_code, management_model, currency, status, owner_state, organization_id, net_payout_minor, approved_at, issued_at, owner_disputed_at, created_at)
        values (${owner.id}, ${period.id}, ${code + label + tag}, 'individual', 'USD', ${status}, ${ownerState}, ${w.orgId}, 250000, now() - interval '20 days', now() - interval '20 days', now() - interval '10 days', now() - interval '20 days') returning id`;
      return s.id as string;
    };
    bag.disputed = await mkStmt("D", "approved", "disputed");
    bag.stuckStmt = await mkStmt("S", "issued", "pending");
    bag.paidStmt = await mkStmt("P", "approved", "acknowledged");
    // payout lines
    const [batch] = await tx`insert into payout_batches (batch_code, period_start, period_end, currency, status, organization_id) values (${"B" + label + tag}, '2026-10-01','2026-10-31','USD','approved', ${w.orgId}) returning id`;
    bag.batch = batch.id;
    const [pm] = await tx`insert into payout_methods (owner_id, method_type, account_label, currency) values (${owner.id}, 'bank_intl', 'Main', 'USD') returning id`;
    bag.pm = pm.id;
    const [pl] = await tx`insert into payout_lines (owner_id, amount_minor, currency, status, statement_id, payout_batch_id, organization_id, created_at, updated_at)
      values (${owner.id}, 250000, 'USD', 'failed', ${bag.paidStmt}, ${batch.id}, ${w.orgId}, now() - interval '9 days', now() - interval '9 days') returning id`;
    bag.payoutLine = pl.id;
    // booking: direct, confirmed, check-in in 2 days, no payments
    const [ch] = await tx`insert into booking_channels (key, name, type) values (${"d" + label + tag}, 'Direct', 'direct') returning id`;
    const [bk] = await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
      values (${villa.id}, ${w.orgId}, ${"BK" + label + tag}, current_date + 2, current_date + 5, 3, 1500, 'USD', 'confirmed', ${ch.id}) returning id`;
    bag.booking = bk.id;
    // an OTA booking must NOT appear (second villa: one villa cannot hold two bookings for the same nights)
    const [villa2] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"w" + label + tag}, ${"W" + label}, ${randomUUID()}) returning id`;
    const [och] = await tx`insert into booking_channels (key, name, type) values (${"o" + label + tag}, 'OTA', 'ota') returning id`;
    await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
      values (${villa2.id}, ${w.orgId}, ${"OT" + label + tag}, current_date + 2, current_date + 5, 3, 900, 'USD', 'confirmed', ${och.id})`;
    // maintenance P1 open, via villa
    const [mt] = await tx`insert into maintenance_tickets (ticket_code, villa_id, title, issue_category, severity, status, estimated_cost_minor, currency, reported_at)
      values (${"MT" + label + tag}, ${villa.id}, 'Pool pump dead', 'pool', 'p1', 'open', 800000, 'USD', now() - interval '5 days') returning id`;
    bag.maint = mt.id;
    const [dm] = await tx`insert into damage_reports (villa_id, title, severity, status, estimated_cost_minor, currency, created_at)
      values (${villa.id}, 'Broken sofa', 'p2', 'open', 120000, 'USD', now() - interval '6 days') returning id`;
    bag.damage = dm.id;
    const [ot] = await tx`insert into operation_tasks (task_code, villa_id, organization_id, title, category, priority, status, due_at)
      values (${"OT" + label + tag}, ${villa.id}, ${w.orgId}, 'Deep clean', 'housekeeping', 'urgent', 'open', now() - interval '3 days') returning id`;
    bag.opTask = ot.id;
    const [ct] = await tx`insert into crm_tasks (organization_id, subject_type, subject_id, title, status, priority, due_at)
      values (${w.orgId}, 'owner', ${owner.id}, 'Call owner', 'open', 'normal', now() - interval '2 days') returning id`;
    bag.crmTask = ct.id;
    const [th] = await tx`insert into owner_threads (owner_id, organization_id, subject, kind, status) values (${owner.id}, ${w.orgId}, 'Question about Oct', 'general', 'open') returning id`;
    await tx`insert into owner_messages (thread_id, actor_kind, body, sent_at) values (${th.id}, 'owner', 'Hello?', now() - interval '3 days')`;
    bag.ownerThread = th.id;
    const [ct2] = await tx`insert into conversation_threads (organization_id, status, subject, last_inbound_at, last_outbound_at) values (${w.orgId}, 'active', 'Guest asks about pool', now() - interval '2 days', null) returning id`;
    bag.guestThread = ct2.id;
    const [rv] = await tx`insert into guest_reviews (organization_id, source, rating, status, review_date, reviewer_display_name) values (${w.orgId}, 'airbnb', 2.0, 'published', current_date - 4, 'Sam') returning id`;
    bag.review = rv.id;
    const [jr] = await tx`insert into job_runs (organization_id, job_key, trigger_type, status, started_at, error_message) values (${w.orgId}, ${"job-" + label}, 'cron', 'failed', now() - interval '2 hours', 'boom') returning id`;
    bag.jobRun = jr.id;
    bag.owner = owner.id;
    bag.villa = villa.id;
    bag.period = period.id;
  });
}
await seed(A, ids.A, "A");
await seed(B, ids.B, "B");

// Cross-org traps: org B rows that point at A's records must never surface in A.
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  // B-org payout line attached to A's statement
  await tx`insert into payout_lines (owner_id, amount_minor, currency, status, statement_id, organization_id) values (${ids.A.owner}, 777, 'USD', 'pending', ${ids.A.paidStmt}, ${B.orgId})`;
  // B-org overdue task using A's villa
  await tx`insert into operation_tasks (task_code, villa_id, organization_id, title, category, status, due_at) values (${"TRAP" + tag}, ${ids.A.villa}, ${B.orgId}, 'trap task', 'housekeeping', 'open', now() - interval '9 days')`;
  // a payout method on B's owner must not appear for A... (owner-scoped; just ensure A's loader ignores)
});

const signals = await import("../../src/features/attention/attention-signals");
const store = await import("../../src/features/attention/attention-store");
const actions = await import("../../src/features/attention/actions");
const blockers = await import("../../src/features/finance/payout-blockers-queries");
const pureB = await import("../../src/features/finance/payout-blockers-pure");
const pure = await import("../../src/features/attention/attention-pure");

// ---- reads ----
const ra = await signals.collectAttentionItems(A.orgId);
const rb = await signals.collectAttentionItems(B.orgId);
check("no source failed (A)", ra.failedSources.length === 0, JSON.stringify(ra.failedSources));
check("no source failed (B)", rb.failedSources.length === 0, JSON.stringify(rb.failedSources));
const kindsA = new Set(ra.items.map((i) => i.kind));
// commitment_due (wave 8) is seeded + asserted in concierge-commitments.mts; turnover_at_risk (wave 9) in owner-year-turnover-sla.mts;
// channel_alert in channel-delivery.mts; payment_needs_person in staff-refunds.mts.
check("A: all seeded kinds present", pure.ATTENTION_KINDS.filter((k) => k !== "commitment_due" && k !== "turnover_at_risk" && k !== "channel_alert" && k !== "payment_needs_person").every((k) => kindsA.has(k)), [...kindsA].join(","));
const hasEntity = (items: { entityId: string }[], id: string) => items.some((i) => i.entityId === id);
check("A has its disputed stmt (critical, 10d)", ra.items.find((i) => i.entityId === ids.A.disputed)?.severity === "critical");
check("A: draft/issued stuck stmt present", hasEntity(ra.items, ids.A.stuckStmt));
check("A: failed payout line present w/ money", ra.items.find((i) => i.entityId === ids.A.payoutLine)?.moneyMinor === 250000);
check("A: unpaid direct booking present, balance 150000 minor", ra.items.find((i) => i.entityId === ids.A.booking)?.moneyMinor === 150000, String(ra.items.find((i) => i.entityId === ids.A.booking)?.moneyMinor));
check("A: unpaid booking severity high/critical (check-in in 2d)", ["high", "critical"].includes(ra.items.find((i) => i.entityId === ids.A.booking)?.severity ?? ""));
check("A: OTA booking excluded", ra.items.filter((i) => i.kind === "booking_unpaid").length === 1);
check("A: P1 maintenance", ra.items.find((i) => i.entityId === ids.A.maint)?.severity === "high");
check("A: ops task + crm task both overdue", hasEntity(ra.items, ids.A.opTask) && hasEntity(ra.items, ids.A.crmTask));
check("A: owner thread, guest thread, review, job", [ids.A.ownerThread, ids.A.guestThread, ids.A.review, ids.A.jobRun].every((x) => hasEntity(ra.items, x)));
// isolation
const aIds = new Set(Object.values(ids.A));
const bIds = new Set(Object.values(ids.B));
check("A inbox contains zero of org B's entities", !ra.items.some((i) => bIds.has(i.entityId)));
check("B inbox contains zero of org A's entities", !rb.items.some((i) => aIds.has(i.entityId)));
check("B-org trap rows on A's records absent from A (no 'trap' / 777)", !ra.items.some((i) => i.title.includes("trap") || i.moneyMinor === 777));
check("B has its own items", rb.items.length >= 11, String(rb.items.length));
check("org with no data -> empty, no failures", await (async () => { const r = await signals.collectAttentionItems(A2.orgId); return r.items.length === 0 && r.failedSources.length === 0; })());

// ---- inbox ranking + states ----
const inbox = await store.loadAttentionInbox(A.orgId, A.userId);
const scores = inbox.visible.map((i) => i.score);
check("inbox ranked by score desc", scores.every((s, i) => i === 0 || scores[i - 1] >= s));
check("counts by kind sum to visible", Object.values(inbox.counts).reduce((a, b) => a + (b ?? 0), 0) === inbox.visible.length);

loginAs(A);
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const sn = await act(() => actions.snoozeAttentionItemAction({ kind: "maintenance_open", entityId: ids.A.maint, preset: "3d" }));
check("snooze maintenance ok", ok(sn), JSON.stringify(sn));
let ib = await store.loadAttentionInbox(A.orgId, A.userId);
check("snoozed item hidden for this user", !hasEntity(ib.visible, ids.A.maint) && ib.hiddenCount === 1);
const hid = await store.loadHiddenItems(A.orgId, A.userId);
check("hidden list shows it with snooze date", hid.length === 1 && hid[0].state.action === "snoozed" && hid[0].state.snoozedUntil !== null);
// material change -> re-surface
await sql`update maintenance_tickets set severity = 'p0' where id = ${ids.A.maint}`;
ib = await store.loadAttentionInbox(A.orgId, A.userId);
check("snoozed item re-surfaces when severity changes (fingerprint)", hasEntity(ib.visible, ids.A.maint));
// dismiss + restore
const dm = await act(() => actions.dismissAttentionItemAction({ kind: "job_failed", entityId: ids.A.jobRun }));
ib = await store.loadAttentionInbox(A.orgId, A.userId);
check("dismissed item hidden", ok(dm) && !hasEntity(ib.visible, ids.A.jobRun));
// other user (no userId) is unaffected
const noUser = await store.loadAttentionInbox(A.orgId, null);
check("states are per-user (anonymous view still shows it)", hasEntity(noUser.visible, ids.A.jobRun));
const rs = await act(() => actions.restoreAttentionItemAction({ kind: "job_failed", entityId: ids.A.jobRun }));
ib = await store.loadAttentionInbox(A.orgId, A.userId);
check("restore brings it back", ok(rs) && hasEntity(ib.visible, ids.A.jobRun));
// expired snooze
await sql`update attention_item_states set snoozed_until = now() - interval '1 hour' where entity_id = ${ids.A.maint}`;
// (maintenance was re-fingerprinted so state is stale anyway; assert snooze of crm task expires)
await act(() => actions.snoozeAttentionItemAction({ kind: "task_overdue", entityId: ids.A.crmTask, preset: "1d" }));
await sql`update attention_item_states set snoozed_until = now() - interval '1 hour' where entity_id = ${ids.A.crmTask}`;
ib = await store.loadAttentionInbox(A.orgId, A.userId);
check("expired snooze shows item again", hasEntity(ib.visible, ids.A.crmTask));
check("invalid preset / kind rejected", !ok(await act(() => actions.snoozeAttentionItemAction({ kind: "nope" as never, entityId: ids.A.maint, preset: "3d" }))) && !ok(await act(() => actions.snoozeAttentionItemAction({ kind: "maintenance_open", entityId: ids.A.maint, preset: "99d" as never }))));

// ---- org B attacks org A ----
loginAs(B);
const before = Number((await sql`select count(*)::int c from attention_item_states`)[0].c);
const atk1 = await act(() => actions.snoozeAttentionItemAction({ kind: "statement_disputed", entityId: ids.A.disputed, preset: "14d" }));
const atk2 = await act(() => actions.dismissAttentionItemAction({ kind: "maintenance_open", entityId: ids.A.maint }));
check("B cannot snooze A's item", !ok(atk1) && (atk1.result as { error?: string })?.error?.includes("no longer"), JSON.stringify(atk1));
check("B cannot dismiss A's item", !ok(atk2));
check("no state row written by the attack", Number((await sql`select count(*)::int c from attention_item_states`)[0].c) === before);
// B restoring A's key must not delete A's state
await sql`insert into attention_item_states (organization_id, user_id, item_key, kind, entity_id, fingerprint, action) values (${A.orgId}, ${A.userId}, ${"job_failed:" + ids.A.jobRun}, 'job_failed', ${ids.A.jobRun}, 'x', 'dismissed') on conflict do nothing`;
await act(() => actions.restoreAttentionItemAction({ kind: "job_failed", entityId: ids.A.jobRun }));
check("B restore cannot delete A's state", Number((await sql`select count(*)::int c from attention_item_states where organization_id = ${A.orgId} and entity_id = ${ids.A.jobRun}`)[0].c) === 1);
check("B reading A's user states returns nothing", (await store.listItemStates(B.orgId, A.userId)).length === 0);

// ---- payout blockers ----
const inA = await blockers.loadPayoutBlockerInput(A.orgId, ids.A.disputed);
check("A loads own statement", inA !== null && inA.statement.ownerState === "disputed");
check("B cannot load A's statement (null)", (await blockers.loadPayoutBlockerInput(B.orgId, ids.A.disputed)) === null);
const inA2 = (await blockers.loadPayoutBlockerInput(A.orgId, ids.A.paidStmt))!;
check("B-org trap payout line on A's statement excluded", inA2.lines.length === 1 && inA2.lines[0].id === ids.A.payoutLine, JSON.stringify(inA2.lines.map((l) => l.id)));
check("batch + owner payout method loaded for A", inA2.batches.length === 1 && inA2.ownerPayoutMethods.length === 1);
const exp = pureB.explainPayoutBlockers(inA2);
check("failed line explained as blocked", exp.verdict === "blocked" && exp.rows.some((r) => r.id.endsWith("_status") && r.status === "blocked"));
check("no-method warning (line has no method) is a check, not a block", exp.rows.some((r) => r.id.endsWith("_method") && r.status === "check"));
const expD = pureB.explainPayoutBlockers(inA!);
check("disputed explained", expD.rows.find((r) => r.id === "dispute")?.status === "blocked");
// owner payout methods of ANOTHER org's owner never load for A's statement
await sql`insert into payout_methods (owner_id, method_type, account_label, currency) values (${ids.B.owner}, 'wise', 'B only', 'EUR')`;
check("other-org owner's methods not loaded", (await blockers.loadPayoutBlockerInput(A.orgId, ids.A.paidStmt))!.ownerPayoutMethods.every((m) => m.currency === "USD"));

// amounts are sent only to the roles that may see them
const priced = (await store.loadAttentionInbox(A.orgId, A.userId, { money: true })).visible;
const plain = (await store.loadAttentionInbox(A.orgId, A.userId)).visible;
const desk = (await store.loadAttentionInbox(A.orgId, A.userId, { balances: true })).visible;
check("without finance access no amount is sent", priced.some((i) => i.moneyMinor !== null) && plain.every((i) => i.moneyMinor === null && i.currency === null));
check("and the order stays the same", plain.map((i) => i.key).join() === priced.map((i) => i.key).join());
check("whoever takes bookings sees only what guests owe", desk.some((i) => i.moneyMinor !== null) && desk.every((i) => i.moneyMinor === null || i.kind === "booking_unpaid"));
await done();

