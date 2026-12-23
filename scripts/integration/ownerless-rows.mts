// Rows whose organization_id is NULL, on a THROWAWAY local Postgres. Two
// companies: an unstamped row belongs to its parent's company (kept in that
// company's lists and totals), is invisible to the other one, and a row with no
// parent belongs to nobody. Run:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/ownerless-rows.mts
import { randomUUID } from "node:crypto";
import { sql as dsql } from "drizzle-orm";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("NullA", "management");
const B = await makeOrg("NullB", "management");

const year = 2100 + Math.floor(Math.random() * 7000);

const S = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const one = async (q: Promise<readonly unknown[]>) => ((await q) as Array<{ id: string }>)[0].id;
  const project = (org: string, k: string) =>
    one(tx`insert into projects (organization_id, slug, name, location) values (${org}, ${k + tag}, ${k}, 'Uluwatu') returning id`);
  const villa = (p: string, k: string) =>
    one(tx`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p}, ${k + tag}, ${k + tag}, ${k}, ${randomUUID()}) returning id`);
  const pa = await project(A.orgId, "nra");
  const pb = await project(B.orgId, "nrb");
  const va = await villa(pa, "va");
  const vb = await villa(pb, "vb");

  // Deposits: stamped A, legacy under A's villa, stamped B, orphan.
  const hold = (org: string | null, v: string, k: string) =>
    one(tx`insert into direct_booking_holds (organization_id, hold_code, hold_token_hash, token_prefix, villa_id, check_in, check_out, nights, currency, total_minor, average_nightly_minor, quote_snapshot_json, expires_at)
      values (${org}, ${k + tag}, ${k + tag}, 'p', ${v}, '2027-01-01', '2027-01-03', 2, 'USD', 1000, 500, '{}', now() + interval '1 day') returning id`);
  const hLegacy = await hold(null, va, "hl");
  const dep = (org: string | null, holdId: string | null, amount: number, k: string) =>
    one(tx`insert into direct_booking_deposits (organization_id, deposit_code, hold_id, amount_minor, currency, status)
      values (${org}, ${k + tag}, ${holdId}, ${amount}, 'USD', 'paid') returning id`);
  const depA = await dep(A.orgId, null, 1000, "da");
  const depLegacy = await dep(null, hLegacy, 500, "dl");
  const depB = await dep(B.orgId, null, 700, "db");
  const depOrphan = await dep(null, null, 999, "do");

  // Capital commitments: stamped and legacy under an A investor. Production now forbids a
  // missing organisation here; the NOT NULL is lifted on this throwaway database to seed it.
  await tx`alter table capital_commitments alter organization_id drop not null`;
  const investor = (org: string, k: string) =>
    one(tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org}, ${k + tag}, 'lp_private', ${k}) returning id`);
  const ia = await investor(A.orgId, "inva");
  const ib = await investor(B.orgId, "invb");
  const commit = (org: string | null, inv: string, amount: number, k: string) =>
    tx`insert into capital_commitments (organization_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent)
       values (${org}, ${inv}, ${k + tag}, ${amount}, 'USD', ${amount}, 1, 10)`;
  await commit(A.orgId, ia, 100000, "ca");
  await commit(null, ia, 50000, "cl");
  await commit(B.orgId, ib, 70000, "cb");

  // Legacy owner with a legacy share on A's villa.
  const owner = await one(tx`insert into owners (display_name) values ('Legacy Owner') returning id`);
  await tx`insert into ownership_shares (owner_id, villa_id, share_percent, starts_on, status) values (${owner}, ${va}, 100, '2020-01-01', 'active')`;
  const period = await one(tx`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${A.orgId}, ${`${year}-01-01`}, ${`${year}-01-31`}, ${"nr" + tag}, 'open') returning id`);

  // Lead sources: platform seed, A legacy via agent, orphan contact.
  const contact = (org: string | null, k: string) =>
    one(tx`insert into contacts (full_name, organization_id) values (${k}, ${org}) returning id`);
  const agentContact = await contact(A.orgId, "Agent A");
  const agent = await one(tx`insert into agents (contact_id) values (${agentContact}) returning id`);
  await tx`insert into lead_sources (source_code, agent_id) values (${"agent_a_" + tag}, ${agent})`;
  await tx`insert into lead_sources (source_code) values (${"seed_" + tag})`;

  // Vendors: legacy row registered by A's user.
  const vendor = await one(tx`insert into service_vendors (vendor_code, display_name, vendor_type, created_by) values (${"vl" + tag}, 'Legacy Vendor', 'laundry', ${A.userId}) returning id`);

  // Queue rows without a stamp, addressed to A's user.
  const note = await one(tx`insert into notification_queue (recipient_type, recipient_id, channel, template_key, title, body) values ('internal_user', ${A.userId}, 'in_app', 't', 'legacy', 'b') returning id`);
  // Preferences: B switches a role template off for itself.
  await tx`insert into notification_preferences (organization_id, channel, template_key, enabled) values (${B.orgId}, 'in_app', ${"pref_" + tag}, false)`;

  // Maintenance ticket long past its SLA on A's villa.
  const ticket = await one(tx`insert into maintenance_tickets (ticket_code, title, issue_category, villa_id, severity, status, reported_at)
    values (${"MT" + tag}, 'Leak', 'plumbing', ${va}, 'p0', 'open', now() - interval '3 days') returning id`);

  await tx`insert into villa_rate_overrides (villa_id, stay_date, nightly_rate_minor) values (${va}, '2031-05-01', 12345)`;

  const calendar = await one(tx`insert into working_calendars (calendar_code, name, scope) values (${"SHARED" + tag}, 'Shared', 'company_wide') returning id`);

  const doc = await one(tx`insert into documents (title, document_type, entity_type, entity_id) values ('Legacy doc', 'other', 'villa', ${va}) returning id`);

  const pr = await one(tx`insert into purchase_requests (request_code, title, villa_id, status) values (${"PR" + tag}, 'Legacy PR', ${va}, 'submitted') returning id`);

  const block = await one(tx`insert into villa_calendar_blocks (villa_id, project_id, starts_at, ends_at, title, block_type, source_type, status, owner_visible, guest_visible)
    values (${va}, ${pa}, '2031-06-01', '2031-06-03', 'Block', 'maintenance_block', 'manual', 'active', false, false) returning id`);

  await tx`insert into booking_automation_rules (rule_name, trigger_event, task_category, title_template) values (${"platform " + tag}, 'booking_created', 'housekeeping', 't')`;
  await tx`insert into booking_automation_rules (rule_name, trigger_event, task_category, title_template, villa_id) values (${"a-only " + tag}, 'booking_created', 'housekeeping', 't', ${va})`;

  const bk = await one(tx`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount) values (${A.orgId}, ${"BK" + tag}, ${va}, '2027-01-10', '2027-01-12', 2, 100) returning id`);
  return { bk, pa, va, vb, depA, depLegacy, depB, depOrphan, ia, ib, owner, period, vendor, note, ticket, calendar, doc, pr, block };
});

const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

// ---- deposits: totals ----
const deposits = await import("../../src/features/direct-booking/deposits");
const mA = await deposits.getDepositMetrics(A.orgId);
const mB = await deposits.getDepositMetrics(B.orgId);
check("deposit total: A keeps its legacy deposit", mA.totalCollectedMinor === 1500n, String(mA.totalCollectedMinor));
check("deposit total: B unchanged", mB.totalCollectedMinor === 700n, String(mB.totalCollectedMinor));
const ids = async (org: string) =>
  (await deposits.listDirectBookingDeposits({ organizationId: org })).map((d) => d.deposit.id).sort().join();
check("deposit list: A = own + legacy", (await ids(A.orgId)) === [S.depA, S.depLegacy].sort().join());
check("deposit list: B = own only", (await ids(B.orgId)) === S.depB);
check("deposit by id: foreign and orphan read as not found",
  (await deposits.getDepositById(S.depLegacy, B.orgId)) === null &&
  (await deposits.getDepositById(S.depOrphan, A.orgId)) === null &&
  (await deposits.getDepositById(S.depLegacy, A.orgId)) !== null);

// ---- commitments: totals ----
const { capitalCommitments } = await import("../../src/lib/db/schema/investor-capital");
const { commitmentOwnedByOrg } = await import("../../src/lib/development/server/commitment-scope");
const committed = async (org: string) =>
  (await db.select({ t: dsql<string>`coalesce(sum(${capitalCommitments.committedAmountUsdMinor}), 0)::text` })
    .from(capitalCommitments).where(commitmentOwnedByOrg(org)))[0].t;
check("committed total: A = stamped + legacy", (await committed(A.orgId)) === "150000", await committed(A.orgId));
check("committed total: B unchanged", (await committed(B.orgId)) === "70000", await committed(B.orgId));

// ---- statement for a legacy owner ----
const gen = await import("../../src/features/finance/statement-generator");
const [periodB] = await sql`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${B.orgId}, ${`${year}-01-01`}, ${`${year}-01-31`}, 'B', 'open') returning id`;
const sB = await gen.generateOwnerStatement({ ownerId: S.owner, periodId: periodB.id, organizationId: B.orgId });
check("statement: B cannot generate for A's legacy owner", !sB.ok && sB.reason === "owner_not_found", JSON.stringify(sB, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
loginAs(A);
const sA = await gen.generateOwnerStatement({ ownerId: S.owner, periodId: S.period, organizationId: A.orgId });
check("statement: A still generates for its legacy owner", sA.ok, JSON.stringify(sA, (_k, v) => (typeof v === "bigint" ? String(v) : v)));

// ---- lead sources ----
const leads = await import("../../src/lib/development/server/leads");
const sources = async () => (await leads.getActiveLeadSources()).map((s) => JSON.stringify(s)).join();
loginAs(A);
const la = await sources();
loginAs(B);
const lb = await sources();
check("lead sources: seed visible to both", la.includes("seed_" + tag) && lb.includes("seed_" + tag));
check("lead sources: A's agent source hidden from B", la.includes("agent_a_" + tag) && !lb.includes("agent_a_" + tag));

// ---- vendors ----
const vendors = await import("../../src/features/service-fulfilment/actions");
const vendorReads = await import("../../src/features/service-fulfilment/services");
loginAs(B);
await act(() => vendors.pauseServiceVendorAction(null, fd({ id: S.vendor })));
const status = async () => ((await sql`select status from service_vendors where id = ${S.vendor}`)[0].status as string);
check("vendor: B cannot pause A's vendor", (await status()) === "active");
check("vendor: B cannot read it", (await vendorReads.getServiceVendorById(S.vendor)) === null);
const made = await act(() => vendors.createServiceVendorAction(null, fd({ vendorCode: "nv" + tag, displayName: "New Vendor", vendorType: "laundry", defaultCurrency: "USD" })));
const listed = await vendorReads.listServiceVendors();
check("vendor: a new vendor shows in its creator's list", listed.some((v) => v.vendorCode === "nv" + tag), JSON.stringify(made.result ?? made.error));
loginAs(A);
await act(() => vendors.pauseServiceVendorAction(null, fd({ id: S.vendor })));
check("vendor: A still manages its legacy vendor", (await status()) === "paused");
check("vendor: A does not see B's new one", !(await vendorReads.listServiceVendors()).some((v) => v.vendorCode === "nv" + tag));

// ---- notifications ----
const notes = await import("../../src/features/notifications/actions");
const queue = await import("../../src/features/notifications/services");
const delivery = await import("../../src/features/notifications/delivery");
loginAs(B);
await act(() => notes.cancelNotificationAction(null, fd({ id: S.note })));
const noteStatus = async () => ((await sql`select status from notification_queue where id = ${S.note}`)[0].status as string);
check("notification: B cannot cancel A's legacy row", (await noteStatus()) === "queued");
check("notification: B cannot requeue it", !(await delivery.requeueNotification(S.note, B.orgId)).ok);
loginAs(A);
await act(() => notes.cancelNotificationAction(null, fd({ id: S.note })));
check("notification: A can cancel its legacy row", (await noteStatus()) === "cancelled");
const msg = { channel: "in_app" as const, templateKey: "t2", title: "x", body: "y", priority: "normal" as const };
const derived = await queue.queueNotification({ ...msg, recipientType: "internal_user", recipientId: B.userId });
const [dr] = await sql`select organization_id from notification_queue where id = ${derived!.notificationId}`;
check("notification: company taken from the addressee", dr.organization_id === B.orgId);
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = null;
check("notification: role message with no company is not queued",
  (await queue.queueNotification({ ...msg, recipientType: "role" })) === null);
const prefKey = { appUserId: A.userId, ownerId: null, roleKey: null, channel: "in_app" as const, templateKey: "pref_" + tag };
check("preference: B's company-wide off does not apply to A",
  (await delivery.loadEffectivePreference({ ...prefKey, organizationId: A.orgId })) === null &&
  (await delivery.loadEffectivePreference({ ...prefKey, appUserId: B.userId, organizationId: B.orgId }))?.enabled === false);

// ---- daily digest ----
const digest = await import("../../src/features/jobs/notification-digest-job");
await digest.runNotificationDigestJob({ id: randomUUID(), jobKey: "notification-digest", triggerType: "scheduled", startedAt: new Date(), event: async () => {} });
const digests = await sql`select organization_id, body from notification_queue where organization_id in (${A.orgId}, ${B.orgId}) and title like 'Daily digest%'`;
check("digest: three rows per company", digests.filter((d) => d.organization_id === A.orgId).length === 3 && digests.filter((d) => d.organization_id === B.orgId).length === 3, String(digests.length));
const [unstamped] = await sql`select count(*)::int as c from notification_queue where organization_id is null and title like 'Daily digest%' and created_at > now() - interval '1 minute'`;
check("digest: none without a company", unstamped.c === 0);

// ---- SLA breaches ----
const sla = await import("../../src/features/jobs/maintenance-sla-scan-job");
const feed = await import("../../src/features/dashboard/attention-feed");
await sla.runMaintenanceSlaScan();
const [breach] = await sql`select organization_id from sla_breaches where ticket_id = ${S.ticket}`;
check("SLA breach is stamped with the villa's company", breach?.organization_id === A.orgId);
await sql`update sla_breaches set organization_id = null where ticket_id = ${S.ticket}`;
const hasBreach = async () => JSON.stringify((await feed.getAttentionFeed(50)).items).includes("MT" + tag);
loginAs(A);
check("legacy SLA breach shows on A's dashboard", await hasBreach());
loginAs(B);
check("and not on B's", !(await hasBreach()));

// ---- rate overrides ----
const pricing = await import("../../src/features/dynamic-pricing/services");
const pricingActions = await import("../../src/features/dynamic-pricing/actions");
const rate = async (org?: string) =>
  Object.fromEntries(Object.entries((await pricing.loadNightSettings([S.va], "2031-05-01", "2031-05-02", org)).get(S.va) ?? {}).map(([d, n]) => [d, n.priceMinor]));
check("legacy override: operator quote matches the public quote",
  (await rate(A.orgId))["2031-05-01"] === 12345n && (await rate())["2031-05-01"] === 12345n);
check("legacy override: not readable by B", Object.keys(await rate(B.orgId)).length === 0);
await act(() => pricingActions.deleteVillaRateOverrideAction(S.va, "2031-05-01"));
check("legacy override: B cannot delete it", Object.keys(await rate()).length === 1);
loginAs(A);
await act(() => pricingActions.deleteVillaRateOverrideAction(S.va, "2031-05-01"));
check("legacy override: A can delete it", Object.keys(await rate()).length === 0);

// ---- shared calendar ----
const pools = await import("../../src/lib/development/server/schedule/resource-pool-actions");
const edit = await act(() => pools.editWorkingCalendar({ id: S.calendar, name: "Taken over" }));
const arch = await act(() => pools.archiveWorkingCalendar({ id: S.calendar }));
const [cal] = await sql`select name, is_active from working_calendars where id = ${S.calendar}`;
check("shared calendar is read-only to a company admin", cal.name === "Shared" && cal.is_active === true && (edit.result as { ok: boolean }).ok === false && (arch.result as { ok: boolean }).ok === false);

// ---- documents, procurement, calendar blocks, automation rules ----
const storage = await import("../../src/features/storage/storage-service");
const proc = await import("../../src/features/procurement/actions");
const avail = await import("../../src/features/availability/actions");
const auto = await import("../../src/features/booking-automation/services");
loginAs(B);
check("document: B cannot delete A's legacy document", !(await storage.deleteDocument(S.doc, B.orgId)).ok);
await act(() => proc.approvePurchaseRequestAction(null, fd({ id: S.pr })));
await act(() => avail.cancelVillaCalendarBlockAction(null, fd({ id: S.block })));
const state = async () => {
  const [p] = await sql`select status from purchase_requests where id = ${S.pr}`;
  const [b] = await sql`select status from villa_calendar_blocks where id = ${S.block}`;
  return `${p.status}/${b.status}`;
};
check("B cannot approve A's legacy request or cancel its block", (await state()) === "submitted/active", await state());
const rulesB = (await auto.listBookingAutomationRules()).map((r) => r.ruleName);
check("automation: B sees the platform rule, not A's villa rule", rulesB.includes("platform " + tag) && !rulesB.includes("a-only " + tag));
loginAs(A);
const rulesA = (await auto.listBookingAutomationRules()).map((r) => r.ruleName);
check("automation: A sees both", rulesA.includes("platform " + tag) && rulesA.includes("a-only " + tag));
await act(() => proc.approvePurchaseRequestAction(null, fd({ id: S.pr })));
await act(() => avail.cancelVillaCalendarBlockAction(null, fd({ id: S.block })));
check("A still manages its legacy request and block", (await state()) === "approved/cancelled", await state());
const [supA] = await sql`insert into suppliers (organization_id, name) values (${A.orgId}, ${"Sup " + tag}) returning id`;
const upload = async (entityType: string, entityId: string) => {
  const f = fd({ entityType, entityId });
  f.set("file", new File(["x"], "x.pdf", { type: "application/pdf" }));
  return (await act(() => storageActions.uploadDocumentAction(f))).result as { ok: boolean; error?: string };
};
const storageActions = await import("../../src/features/storage/storage-actions");
const order = async (title: string, refs: Record<string, string>) => {
  await act(() => proc.createPurchaseRequestAction(null, fd({ title, priority: "normal", ...refs })));
  await act(() => proc.createPurchaseOrderAction(null, fd({ notes: title, ...refs })));
  const [c] = await sql`select (select count(*)::int from purchase_requests where title = ${title}) + (select count(*)::int from purchase_orders where notes = ${title}) n`;
  return c.n as number;
};
check("procurement: A orders for its own villa and supplier", (await order("own " + tag, { villaId: S.va, supplierId: supA.id })) === 2);
loginAs(B);
check("procurement: B cannot order against A's villa", (await order("villa " + tag, { villaId: S.va })) === 0);
check("procurement: B cannot order from A's supplier", (await order("sup " + tag, { supplierId: supA.id })) === 0);
await act(() => proc.createPurchaseOrderAction(null, fd({ notes: "req " + tag, requestId: S.pr })));
check("procurement: B cannot order against A's request", (await sql`select 1 from purchase_orders where notes = ${"req " + tag}`).length === 0);
check("document: B cannot attach to A's booking", (await upload("booking", S.bk)).error === "Record not found.");
loginAs(A);
check("document: A's own booking passes the ownership check", (await upload("booking", S.bk)).error !== "Record not found.");
check("document: A can delete its legacy document", (await storage.deleteDocument(S.doc, A.orgId)).ok);

await done();
