// Quarterly investor updates + pre-call brief on a THROWAWAY local Postgres
// (after drizzle/0211_investor_updates.sql): facts come only from the org's
// real rows, draft -> edited -> approved -> sent workflow, only approved can
// be sent, edit clears approval, sent snapshot is frozen, delivery to
// investors with a commitment in the project only, email honestly reported
// (dry-run), AI polish refused when AI isn't configured, org B attacking org A.
// Run: see docs in the wave-5 brief (env -i ... tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs).
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("UpdA", "developer");
const B = await makeOrg("UpdB", "developer");

const s = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkProject = async (org: string, name: string) =>
    (await tx`insert into projects (organization_id, slug, name, location, status, target_handover_date) values (${org}, ${"iu" + name.slice(0, 3).toLowerCase() + tag + Math.floor(Math.random() * 1e6)}, ${name}, 'Uluwatu', 'active', '2027-06-30') returning id`)[0].id as string;
  const p = await mkProject(A.orgId, "Ocean Villas");
  const p2 = await mkProject(A.orgId, "Other Villas");
  const pB = await mkProject(B.orgId, "B Villas");

  // milestones: Foundation done in Q3 2026, Roof upcoming, Permit overdue
  await tx`insert into milestones (organization_id, project_id, name, kind, target_date, actual_date, status) values
    (${A.orgId}, ${p}, 'Foundation', 'foundation', '2026-08-10', '2026-08-15', 'done'),
    (${A.orgId}, ${p}, 'Roof', 'frame', '2026-11-30', null, 'planned'),
    (${A.orgId}, ${p}, 'Permit', 'permit', '2026-07-01', null, 'in_progress'),
    (${A.orgId}, ${p2}, 'Secret other-project milestone', 'frame', '2026-09-01', null, 'planned')`;
  // budget 2,000,000.00 USD; spending: 1,000,000 before the quarter, 500,000 in the quarter, 700,000 after quarter end (must not count)
  const [cat] = await tx`insert into dev_cost_categories (organization_id, category_code, category_type, display_name) values (${A.orgId}, ${"C" + tag}, 'capex', 'Build') returning id`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p}, ${cat.id}, ${200_000_000}, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from, superseded_at) values (${A.orgId}, ${p}, ${cat.id}, ${999_000_000}, '2025-01-01', now())`;
  const bank = { id: crypto.randomUUID() };
  let k = 0;
  for (const [dir, date, amt, proj] of [["outflow", "2026-05-10", 100_000_000, p], ["outflow", "2026-08-20", 50_000_000, p], ["outflow", "2026-11-05", 70_000_000, p], ["inflow", "2026-08-21", 999_000_000, p], ["outflow", "2026-08-22", 888_000_000, p2]] as const) {
    await tx`insert into dev_transactions (organization_id, transaction_code, bank_account_id, direction, project_id, amount_minor, currency, amount_usd_minor, fx_rate_at_transaction, transaction_date, description)
             values (${A.orgId}, ${"T" + tag + k++}, ${bank.id}, ${dir}, ${proj}, ${amt}, 'USD', ${amt}, 1, ${date}, 'x')`;
  }
  // sales: 3 villas; contract group signed in Q3 ($900k) + one signed earlier ($700k) + one cancelled; milestone paid in Q3 $300k
  const vids: string[] = [];
  for (const i of [0, 1, 2]) vids.push((await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p}, ${"iuv" + i + tag}, ${"V" + i}, ${"Villa " + i}, gen_random_uuid(), 'ready') returning id`)[0].id as string);
  const [ct] = await tx`insert into contacts (full_name) values ('Buyer One') returning id`;
  const cg = async (villa: string, val: number, status: string, signed: string) =>
    (await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status, first_signed_at)
              values (${A.orgId}, ${ct.id}, ${villa}, ${p}, gen_random_uuid(), 'completed_leasehold', ${val}, ${val * 16000}, 16000, ${val}, ${signed}, ${status}, ${signed}) returning id`)[0].id as string;
  const g1 = await cg(vids[0], 90_000_000, "fully_signed", "2026-08-01");
  await cg(vids[1], 70_000_000, "fully_signed", "2026-04-01");
  await cg(vids[2], 55_000_000, "cancelled", "2026-08-02");
  await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected, paid_amount_usd_minor, paid_at, status)
           values (${A.orgId}, ${g1}, 1, 'Deposit', 'on_signing', 30, 30_000_000, 480_000_000_000, 16000, 30_000_000, '2026-08-05', 'paid')`;
  // risks / decisions
  await tx`insert into project_risks (organization_id, risk_code, title, project_id, description, category, probability, impact, risk_score, identified_at) values
    (${A.orgId}, ${"R1" + tag}, 'Rain delays', ${p}, 'd', 'weather', 'high', 'major', 12, '2026-06-01'),
    (${A.orgId}, ${"R2" + tag}, 'Closed risk', ${p}, 'd', 'weather', 'low', 'minor', 1, '2026-06-01')`;
  await tx`update project_risks set closed_at = '2026-07-01' where risk_code = ${"R2" + tag}`;
  // investors
  const mkInv = async (org: string, code: string, email: string | null, lang: string, contact?: string) =>
    (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name, contact_email, reporting_language, contact_id) values (${org}, ${code + tag}, 'lp_private', ${"LP " + code}, ${email}, ${lang}, ${contact ?? null}) returning id`)[0].id as string;
  const [invContact] = await tx`insert into contacts (full_name) values ('Inv One') returning id`;
  const i1 = await mkInv(A.orgId, "I1", "i1@example.com", "ru", invContact.id);
  const i2 = await mkInv(A.orgId, "I2", null, "en");
  const i3 = await mkInv(A.orgId, "I3", "i3@example.com", "en");
  const iB = await mkInv(B.orgId, "IB", "ib@example.com", "en");
  const commit = async (org: string, inv: string, project: string, code: string, status = "active") =>
    (await tx`insert into capital_commitments (organization_id, investor_id, project_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status)
              values (${org}, ${inv}, ${project}, ${code + tag}, 300_000_00, 'USD', 300_000_00, 1, 10, ${status}) returning id`)[0].id as string;
  const c1 = await commit(A.orgId, i1, p, "C1");
  const c2 = await commit(A.orgId, i2, p, "C2");
  await commit(A.orgId, i3, p2, "C3");
  await commit(B.orgId, iB, p, "CB"); // org-B investor pointing at A's project: must NOT receive
  // drawdowns for p: received in Q3 $1,000,000 (c1), received earlier $2,000,000 (c2), outstanding overdue $200,000 (c1)
  const dd = (c: string, n: number, amt: number, status: string, due: string, recv: string | null) =>
    tx`insert into capital_drawdowns (organization_id, commitment_id, drawdown_number, amount_minor, currency, amount_usd_minor, fx_rate_at_drawdown, due_date, trigger_reason, status, received_at) values ((select organization_id from capital_commitments where id = ${c}), ${c}, ${n}, ${amt}, 'USD', ${amt}, 1, ${due}, 'manual', ${status}, ${recv})`;
  await dd(c1, 1, 100_000_000, "received", "2026-08-01", "2026-08-10");
  await dd(c2, 1, 200_000_000, "received", "2026-02-01", "2026-02-05");
  await dd(c1, 2, 20_000_000, "overdue", "2026-12-01", null);
  // a distribution in Q3 ($10,000), allocation executed for c1
  const [dist] = await tx`insert into distributions (organization_id, project_id, distribution_number, distribution_type, total_amount_usd_minor, trigger_reason, effective_date, declared_at, status) values (${A.orgId}, ${p}, 1, 'profit_distribution', 1_000_000, 'manual', '2026-09-10', '2026-09-10', 'completed') returning id`;
  await tx`insert into distribution_allocations (organization_id, distribution_id, commitment_id, total_amount_usd_minor, profit_amount_usd_minor, outstanding_capital_at_declare_usd_minor, profit_share_percent_used, status, executed_at) values (${A.orgId}, ${dist.id}, ${c1}, 1_000_000, 1_000_000, 0, 10, 'executed', now() - interval '5 days')`;
  await tx`insert into investor_portal_requests (organization_id, investor_id, request_code, request_type, requested_amount_minor, status, submitted_at) values (${A.orgId}, ${i1}, ${"REQ" + tag}, 'withdrawal', 5_000_00, 'submitted', now() - interval '4 days')`;
  await tx`insert into contact_interactions (contact_id, organization_id, interaction_type, direction, occurred_at, subject) values (${invContact.id}, ${A.orgId}, 'call', 'outbound', now() - interval '10 days', 'Quarterly catch-up')`;
  return { p, p2, pB, i1, i2, i3, iB, c1 };
});

const actions = await import("../../src/lib/development/server/investor-updates/update-actions");
const reads = await import("../../src/lib/development/server/investor-updates/updates");
const pure = await import("../../src/lib/development/investor-updates/update-pure");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const errOf = (r: { result?: unknown }) => (r.result as { error?: string } | undefined)?.error ?? "";
const idOf = (r: { result?: unknown }) => (r.result as { id?: string }).id!;

// ---- create: facts from real data only ----
loginAs(A);
const cr = await act(() => actions.createUpdateAction({ projectId: s.p, year: 2026, quarter: 3 }));
check("create draft", ok(cr), JSON.stringify(cr).slice(0, 300));
const id = idOf(cr);
let u = (await reads.getUpdate(A.orgId, id))!;
const f = u.facts;
check("status draft, template mode", u.status === "draft" && u.draftMode === "template");
check("milestones: 3 of project only (other project's excluded)", f.milestones.total === 3 && f.milestones.done === 1 && !JSON.stringify(f).includes("Secret"));
check("completed in period = Foundation", f.milestones.completedInPeriod.length === 1 && f.milestones.completedInPeriod[0].name === "Foundation");
check("overdue = Permit, upcoming = Roof", f.milestones.overdueList[0]?.name === "Permit" && f.milestones.upcoming[0]?.name === "Roof");
check("budget = active lines only (2.0M)", f.budget.budgetedMinor === 200_000_000, String(f.budget.budgetedMinor));
check("spent to period end 1.5M (no inflow / other project / after end)", f.budget.spentToDateMinor === 150_000_000, String(f.budget.spentToDateMinor));
check("spent in period 500k", f.budget.spentInPeriodMinor === 50_000_000, String(f.budget.spentInPeriodMinor));
check("sales: 3 units; 1 signed in period ($900k); 2 signed total ($1.6M); cancelled ignored", f.sales.totalUnits === 3 && f.sales.signedInPeriod === 1 && f.sales.signedValueInPeriodMinor === 90_000_000 && f.sales.signedTotal === 2 && f.sales.signedValueTotalMinor === 160_000_000, JSON.stringify(f.sales));
check("receipts in period $300k", f.sales.receiptsInPeriodMinor === 30_000_000);
check("capital: committed $600k (2 commitments of p)", f.capital.committedMinor === 60_000_000, String(f.capital.committedMinor));
check("capital received in period $1.0M, to date $3.0M", f.capital.receivedInPeriodMinor === 100_000_000 && f.capital.receivedToDateMinor === 300_000_000, JSON.stringify(f.capital));
check("outstanding call 1 / $200k", f.capital.outstandingCount === 1 && f.capital.outstandingMinor === 20_000_000);
check("distribution in period 1 / $10k", f.capital.distributionsInPeriodCount === 1 && f.capital.distributionsInPeriodMinor === 1_000_000);
check("only open risk listed", f.risks.openCount === 1 && f.risks.top[0].title === "Rain delays");
check("every number in all 3 texts comes from the facts", (["en", "ru", "id"] as const).every((l) => {
  const src = pure.factsLines(f).map((x) => `${x.label} ${x.value}`).join("\n") + `\n${f.projectName} ${f.period.label}`;
  return pure.unknownNumbers(u.bodies[l].body + u.bodies[l].title, src).length === 0;
}));
check("duplicate period refused", !ok(await act(() => actions.createUpdateAction({ projectId: s.p, year: 2026, quarter: 3 }))));
check("bad quarter refused", !ok(await act(() => actions.createUpdateAction({ projectId: s.p, year: 2026, quarter: 5 }))));

// ---- workflow gates ----
check("can't send a draft", !ok(await act(() => actions.sendUpdateAction({ id }))) );
check("AI polish refused when AI isn't configured", errOf(await act(() => actions.polishWithAiAction({ id, lang: "en" }))).includes("not configured"));
const edited = { ...u.bodies, en: { ...u.bodies.en, body: u.bodies.en.body + "\n\nP.S. Site visit planned." } };
check("save edit -> edited", ok(await act(() => actions.saveUpdateAction({ id, bodies: edited }))) && (await reads.getUpdate(A.orgId, id))!.status === "edited");
check("empty body rejected", !ok(await act(() => actions.saveUpdateAction({ id, bodies: { ...edited, ru: { title: "x", body: "" } } }))));
check("approve", ok(await act(() => actions.approveUpdateAction({ id }))));
u = (await reads.getUpdate(A.orgId, id))!;
check("approval recorded (who + when)", u.status === "approved" && !!u.approvedAt && !!u.approvedByName, JSON.stringify([u.approvedAt, u.approvedByName]));
check("can't approve twice", !ok(await act(() => actions.approveUpdateAction({ id }))));
const edited2 = { ...edited, id: { ...edited.id, title: edited.id.title + " (rev)" } };
check("editing an approved update clears approval", ok(await act(() => actions.saveUpdateAction({ id, bodies: edited2 }))) && (await reads.getUpdate(A.orgId, id))!.status === "edited" && (await reads.getUpdate(A.orgId, id))!.approvedAt === null);
check("edited can't be sent", !ok(await act(() => actions.sendUpdateAction({ id }))));
check("rebuild resets text to template + draft", ok(await act(() => actions.rebuildDraftAction({ id }))) && (await reads.getUpdate(A.orgId, id))!.bodies.en.body === u.bodies.en.body.replace(/\n\nP\.S\. Site visit planned\./, "") );
await act(() => actions.saveUpdateAction({ id, bodies: edited }));
check("re-approve", ok(await act(() => actions.approveUpdateAction({ id }))));

// ---- send ----
const sentText = edited.en.body;
const snd = await act(() => actions.sendUpdateAction({ id }));
check("send approved update", ok(snd), JSON.stringify(snd).slice(0, 300));
const summary = (snd.result as { summary: { recipients: number; emailSent: number; emailDryRun: number; noEmail: number; emailFailed: number } }).summary;
check("recipients = investors with a commitment in the project, same org (i1, i2)", summary.recipients === 2, JSON.stringify(summary));
check("email honestly reported: dry-run for i1, no-email for i2, none 'sent'", summary.emailDryRun === 1 && summary.noEmail === 1 && summary.emailSent === 0, JSON.stringify(summary));
check("second send refused (no double-send)", !ok(await act(() => actions.sendUpdateAction({ id }))));
check("sent update can't be edited / rebuilt / deleted", !ok(await act(() => actions.saveUpdateAction({ id, bodies: edited2 }))) && !ok(await act(() => actions.rebuildDraftAction({ id }))) && !ok(await act(() => actions.deleteDraftAction({ id }))));
u = (await reads.getUpdate(A.orgId, id))!;
check("sent snapshot stored + sent_by", u.status === "sent" && !!u.sentSnapshot && !!u.sentByName);
const [{ n: emailLog }] = await sql`select count(*)::int n from dev_notification_delivery_log where trigger_entity_type = 'investor_update' and trigger_entity_id = ${id} and organization_id = ${A.orgId}`;
check("dry-run email logged in delivery log (1)", emailLog === 1);

// snapshot frozen even if someone tampers with the editable columns
await sql`update investor_updates set bodies = jsonb_set(bodies, '{en,body}', '"TAMPERED"') where id = ${id}`;
const p1 = await reads.getSentUpdateForInvestor(s.i1, id, "ru");
check("investor 1 sees the update in their language (ru)", !!p1 && p1.title === edited.ru.title);
const p1en = await reads.getSentUpdateForInvestor(s.i2, id, "en");
check("investor sees frozen snapshot text, not later edits", p1en?.body === sentText);
check("investor 3 (other project) can't read it", (await reads.getSentUpdateForInvestor(s.i3, id, "en")) === null && (await reads.listSentUpdatesForInvestor(s.i3, "en")).length === 0);
check("org-B investor with commitment on A's project can't read it", (await reads.getSentUpdateForInvestor(s.iB, id, "en")) === null && (await reads.listSentUpdatesForInvestor(s.iB, "en")).length === 0);
check("list + unread count for investor 1", (await reads.listSentUpdatesForInvestor(s.i1, "en")).length === 1 && (await reads.countUnreadUpdatesForInvestor(s.i1)) === 1);
await reads.markUpdateRead(s.i1, id);
check("mark read", (await reads.countUnreadUpdatesForInvestor(s.i1)) === 0 && (await reads.countUnreadUpdatesForInvestor(s.i2)) === 1);
check("another investor can't mark someone else's read", await (async () => { await reads.markUpdateRead(s.i3, id); return (await reads.countUnreadUpdatesForInvestor(s.i2)) === 1; })());
const detail = (await reads.getUpdate(A.orgId, id))!;
check("dev detail shows deliveries with opened state", detail.deliveries.length === 2 && detail.deliveries.filter((d) => d.readAt).length === 1);

// draft (unsent) must not be visible: create Q2 draft + approve (not sent)
const cr2 = await act(() => actions.createUpdateAction({ projectId: s.p, year: 2026, quarter: 2 }));
await act(() => actions.approveUpdateAction({ id: idOf(cr2) }));
check("approved-but-unsent update invisible to investors", (await reads.listSentUpdatesForInvestor(s.i1, "en")).length === 1);

// audit trail
const audits = await sql`select action from audit_events where entity_id = ${id}`.catch(() => []);
check("audit events recorded for each step", ["created", "edited", "approved", "rebuilt", "sent"].every((a) => audits.some((r: { action: string }) => r.action === `dev.investor_update.${a}`)), JSON.stringify(audits.map((r: { action: string }) => r.action)));

// ---- pre-call brief ----
const brief = (await reads.getInvestorBrief(A.orgId, s.i1))!;
check("brief: commitment, called, committed", brief.commitments.length === 1 && brief.totals.committedMinor === 30_000_000 && brief.totals.calledMinor === 100_000_000, JSON.stringify(brief.totals));
check("brief: overdue call listed w/ days overdue", brief.outstandingCalls.length === 1 && brief.outstandingCalls[0].daysOverdue > 0);
check("brief: distribution received $10k", brief.totals.distributedMinor === 1_000_000 && brief.recentDistributions.length === 1);
check("brief: open request + last comms", brief.openRequests.length === 1 && brief.lastComms.length === 1 && brief.lastComms[0].subject === "Quarterly catch-up");
check("brief: upcoming has no invented dates (Roof is 2026-11-30, outside the 60-day window)", brief.upcoming.every((x) => !x.label.includes("Roof")));
check("brief: 3 rule-based talking points (overdue, request, distribution)", brief.talkingPoints.length === 3 && brief.talkingPoints[0].includes("overdue") && brief.talkingPoints[1].includes("REQ"), JSON.stringify(brief.talkingPoints));
const briefNoContact = (await reads.getInvestorBrief(A.orgId, s.i2))!;
check("brief without contact says so honestly", briefNoContact.lastComms.length === 0 && !!briefNoContact.commsNote);

// ---- org B attacks org A ----
loginAs(B);
check("B can't read A's update", (await reads.getUpdate(B.orgId, id)) === null && !(await reads.listUpdates(B.orgId)).some((x) => x.id === id));
check("B can't create an update on A's project", !ok(await act(() => actions.createUpdateAction({ projectId: s.p, year: 2025, quarter: 1 }))));
for (const [name, fn] of [
  ["save", () => actions.saveUpdateAction({ id: idOf(cr2), bodies: edited })],
  ["rebuild", () => actions.rebuildDraftAction({ id: idOf(cr2) })],
  ["approve", () => actions.approveUpdateAction({ id: idOf(cr2) })],
  ["send", () => actions.sendUpdateAction({ id: idOf(cr2) })],
  ["delete", () => actions.deleteDraftAction({ id: idOf(cr2) })],
  ["polish", () => actions.polishWithAiAction({ id: idOf(cr2), lang: "en" })],
] as const) check(`B can't ${name} A's update`, !ok(await act(fn as () => Promise<unknown>)));
check("A's Q2 update untouched by B", (await reads.getUpdate(A.orgId, idOf(cr2)))?.status === "approved");
check("B can't read A's investor brief", (await reads.getInvestorBrief(B.orgId, s.i1)) === null);
check("B's project list excludes A's", (await reads.listProjectsForUpdates(B.orgId)).every((x) => x.id === s.pB));
check("B's recipient lookup on A's project never returns an org-A investor", (await reads.listRecipients(B.orgId, s.p)).every((r) => r.id === s.iB));
check("recipients(A, p) excludes org-B investor", (await reads.listRecipients(A.orgId, s.p)).every((r) => r.id !== s.iB));
check("B facts for A's project = null", (await reads.collectFacts(B.orgId, s.p, pure.quarterPeriod(2026, 3))) === null);

done();
