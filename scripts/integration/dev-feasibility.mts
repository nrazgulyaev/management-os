// Dev OS feasibility models on a THROWAWAY local Postgres (after
// drizzle/0210_feasibility_models.sql is applied): project pre-fill (land
// schedule + transaction costs, budget vs approved IDR BoQ at the FX rate,
// units + prices, handover timing), save validation, refresh keeps the
// user's assumptions, one baseline per project, publish → investor portal
// read (only investors with a commitment in that project, same org),
// unpublish / archive hide it, and org B attacking org A.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/dev-feasibility.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("FeasA", "developer");
const B = await makeOrg("FeasB", "developer");

// FX: newest snapshot wins (global table) — pin a far-future date.
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${A.orgId}, '2099-01-01', 16000)
          on conflict (snapshot_date) do update set rate_idr = 16000`;

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkProject = async (org: string, name: string, handover: string | null) =>
    (await tx`insert into projects (organization_id, slug, name, location, target_handover_date) values (${org}, ${"fz" + name.slice(0, 3).toLowerCase() + tag + Math.floor(Math.random() * 1e6)}, ${name}, 'Uluwatu', ${handover}) returning id`)[0].id as string;
  const handover = new Date(Date.UTC(new Date().getUTCFullYear() + 2, 0, 15)).toISOString().slice(0, 10);
  const p1 = await mkProject(A.orgId, "Budget Villas", handover);
  const p2 = await mkProject(A.orgId, "BoQ Villas", null);
  const pB = await mkProject(B.orgId, "B Villas", null);

  // p1: land USD 600k + 18k transaction costs; budget 2.0M USD; 4 villas, 3 priced.
  const [lp] = await tx`insert into land_profiles (organization_id, project_id, acquisition_mode) values (${A.orgId}, ${p1}, 'leasehold') returning id`;
  await tx`insert into land_payment_schedules (land_profile_id, total_purchase_price_minor, currency) values (${lp.id}, ${60_000_000}, 'USD')`;
  await tx`insert into land_transaction_costs (land_profile_id, cost_type, cost_label, planned_amount_minor, currency) values (${lp.id}, 'notary', 'Notary', ${1_800_000}, 'USD')`;
  const [cat] = await tx`insert into dev_cost_categories (organization_id, category_code, category_type, display_name) values (${A.orgId}, ${"C" + tag}, 'construction', 'Build') returning id`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p1}, ${cat.id}, ${150_000_000}, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p1}, ${cat.id}, ${50_000_000}, '2026-01-01')`;
  // a superseded line must be ignored
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from, superseded_at) values (${A.orgId}, ${p1}, ${cat.id}, ${999_000_000}, '2025-01-01', now())`;
  const prices = [50_000_000, 55_000_000, 60_000_000, null];
  for (const [k, price] of prices.entries()) {
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p1}, ${"fzv" + k + tag}, ${"V" + k}, ${"Villa " + k}, ${randomUUID()}, 'ready') returning id`;
    await tx`insert into unit_development_meta (villa_id) values (${v.id})`;
    if (price) await tx`insert into unit_price_snapshots (villa_id, price_usd_minor, price_idr_minor, fx_rate_usd_to_idr, price_basis, triggered_by) values (${v.id}, ${price}, ${price * 16000}, 16000, 'manual_override', 'manual')`;
  }
  // p2: no budget, approved IDR BoQ 3.2bn IDR (minor ×100) → $200k at 16,000; a draft BoQ must be ignored.
  await tx`insert into boq_documents (organization_id, project_id, boq_code, title, version_label, status, total_amount_minor, currency) values (${A.orgId}, ${p2}, ${"B1" + tag}, 'Main BoQ', 'v1', 'approved', ${320_000_000_000}, 'IDR')`;
  await tx`insert into boq_documents (organization_id, project_id, boq_code, title, version_label, status, total_amount_minor, currency) values (${A.orgId}, ${p2}, ${"B2" + tag}, 'Draft', 'v2', 'draft', ${999_000_000_000}, 'IDR')`;

  // Investors: inv1 committed to p1 (org A); inv2 committed to p2 only; invB in org B.
  const mkInv = async (org: string, code: string) =>
    (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org}, ${code + tag}, 'individual', ${"LP " + code}) returning id`)[0].id as string;
  const inv1 = await mkInv(A.orgId, "I1");
  const inv2 = await mkInv(A.orgId, "I2");
  const invB = await mkInv(B.orgId, "IB");
  const commit = async (org: string, inv: string, project: string, code: string) =>
    tx`insert into capital_commitments (organization_id, investor_id, project_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent)
       values (${org}, ${inv}, ${project}, ${code + tag}, 10000000, 'USD', 10000000, 1, 10)`;
  await commit(A.orgId, inv1, p1, "C1");
  await commit(A.orgId, inv2, p2, "C2");
  // Cross-org commitment pointing at A's project must NOT expose A's forecast.
  await commit(B.orgId, invB, p1, "CB");
  return { p1, p2, pB, inv1, inv2, invB };
});

const actions = await import("../../src/lib/development/server/feasibility/feasibility-actions");
const reads = await import("../../src/lib/development/server/feasibility/feasibility");
const pure = await import("../../src/lib/development/feasibility/feasibility-pure");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const idOf = (r: { result?: unknown }) => (r.result as { id?: string }).id!;

// ---- create + pre-fill ----
loginAs(A);
const c1 = await act(() => actions.createModelAction({ name: `Budget base ${tag}`, projectId: seeded.p1 }));
check("create from project", ok(c1), JSON.stringify(c1).slice(0, 400));
const m1 = idOf(c1);
const d1 = (await reads.getModel(A.orgId, m1))!;
check("pre-fill land price 600k from schedule", d1.inputs.land.price === 600_000, String(d1.inputs.land.price));
check("pre-fill acquisition 3% from transaction costs", d1.inputs.land.acquisitionCostsPct === 3, String(d1.inputs.land.acquisitionCostsPct));
check("pre-fill build cost = active budget lines only (2.0M)", d1.inputs.build.hardCost === 2_000_000, String(d1.inputs.build.hardCost));
check("budget pre-fill zeroes soft costs + contingency", d1.inputs.build.softCostPct === 0 && d1.inputs.build.contingencyPct === 0);
check("pre-fill 4 units, avg of 3 priced = 550k", d1.inputs.sales.units === 4 && d1.inputs.sales.avgPrice === 550_000, JSON.stringify(d1.inputs.sales));
check("handover date drives build duration", d1.prefillSources.some((s) => s.field === "Build timing") && d1.inputs.build.durationMonths > 6, JSON.stringify(d1.inputs.build));
check("sources recorded", d1.prefillSources.length >= 5, JSON.stringify(d1.prefillSources));

const c2 = await act(() => actions.createModelAction({ name: `BoQ base ${tag}`, projectId: seeded.p2 }));
const d2 = (await reads.getModel(A.orgId, idOf(c2)))!;
check("BoQ pre-fill: approved IDR BoQ at 16,000 → $200k (draft ignored)", d2.inputs.build.hardCost === 200_000, String(d2.inputs.build.hardCost));
check("BoQ pre-fill keeps soft cost / contingency defaults", d2.inputs.build.softCostPct === 10 && d2.inputs.build.contingencyPct === 5);
const missing2 = (c2.result as { missing: string[] }).missing;
check("missing land / units / price reported", ["Land price", "Units", "Average sale price"].every((x) => missing2.includes(x)), JSON.stringify(missing2));

const c3 = await act(() => actions.createModelAction({ name: `Land deal ${tag}`, projectId: null }));
const d3 = (await reads.getModel(A.orgId, idOf(c3)))!;
check("model without project starts from defaults", ok(c3) && d3.projectId === null && d3.inputs.sales.units === 0);

// ---- save + validation ----
const good = { ...d1.inputs, sales: { ...d1.inputs.sales, unitsPerMonth: 0.5 }, targets: { ...d1.inputs.targets, targetIrrPct: 18 } };
const saved = await act(() => actions.saveModelAction({ id: m1, name: `Budget base ${tag}`, notes: "Assume 0.5 sales/month", inputs: good, scenarios: pure.DEFAULT_SCENARIOS }));
const d1b = (await reads.getModel(A.orgId, m1))!;
check("save persists inputs + notes", ok(saved) && d1b.inputs.sales.unitsPerMonth === 0.5 && d1b.notes === "Assume 0.5 sales/month");
const bad = await act(() => actions.saveModelAction({ id: m1, name: "x", notes: null, inputs: { ...good, sales: { ...good.sales, depositPct: 150 } }, scenarios: pure.DEFAULT_SCENARIOS }));
check("out-of-range input rejected", !ok(bad));
const badSc = await act(() => actions.saveModelAction({ id: m1, name: "x", notes: null, inputs: good, scenarios: { ...pure.DEFAULT_SCENARIOS, downside: { pricePct: -95, costPct: 0, pacePct: 0, delayMonths: 0 } } }));
check("out-of-range scenario rejected", !ok(badSc));

// ---- refresh from project keeps assumptions ----
await sql`update land_payment_schedules set total_purchase_price_minor = 70000000 where land_profile_id in (select id from land_profiles where project_id = ${seeded.p1})`;
const rf = await act(() => actions.refreshFromProjectAction({ id: m1 }));
const d1c = (await reads.getModel(A.orgId, m1))!;
check("refresh updates land price to 700k", ok(rf) && d1c.inputs.land.price === 700_000, String(d1c.inputs.land.price));
check("refresh keeps the user's pace + target", d1c.inputs.sales.unitsPerMonth === 0.5 && d1c.inputs.targets.targetIrrPct === 18);
check("refresh on a model without project refused", !ok(await act(() => actions.refreshFromProjectAction({ id: idOf(c3) }))));

// ---- baseline: one per project ----
const dup = await act(() => actions.duplicateModelAction({ id: m1 }));
const m1copy = idOf(dup);
check("duplicate", ok(dup) && (await reads.getModel(A.orgId, m1copy))?.name.endsWith("(copy)") === true);
check("set baseline", ok(await act(() => actions.setBaselineAction({ id: m1, baseline: true }))));
check("baseline on a model without project refused", !ok(await act(() => actions.setBaselineAction({ id: idOf(c3), baseline: true }))));

// ---- publish → investor portal ----
const pub = await act(() => actions.publishToInvestorsAction({ id: m1 }));
check("publish", ok(pub), JSON.stringify(pub).slice(0, 300));
let f1 = await reads.listPublishedForecastsForInvestor(seeded.inv1);
const snap = f1[0]?.snapshot;
check("investor in the project sees 3 scenarios", f1.length === 1 && f1[0].projectId === seeded.p1 && snap.scenarios.length === 3, JSON.stringify(f1).slice(0, 300));
const engineBase = pure.computeFeasibility(d1c.inputs);
const snapBase = snap.scenarios.find((s) => s.key === "base")!;
check("snapshot base = engine on saved inputs", snapBase.gdv === Math.round(engineBase.gdv) && snapBase.profit === Math.round(engineBase.profit));
check("investor in another project sees nothing", (await reads.listPublishedForecastsForInvestor(seeded.inv2)).length === 0);
check("org-B investor with a commitment pointing at A's project sees nothing", (await reads.listPublishedForecastsForInvestor(seeded.invB)).length === 0);
check("draft edits after publishing don't leak to investors", await (async () => {
  await act(() => actions.saveModelAction({ id: m1, name: `Budget base ${tag}`, notes: null, inputs: { ...d1c.inputs, sales: { ...d1c.inputs.sales, avgPrice: 9_999_999 } }, scenarios: pure.DEFAULT_SCENARIOS }));
  const again = await reads.listPublishedForecastsForInvestor(seeded.inv1);
  return again[0]?.snapshot.scenarios.find((s) => s.key === "base")!.gdv === snapBase.gdv;
})());

// Publishing the copy makes it the baseline and un-shares the old one.
const pub2 = await act(() => actions.publishToInvestorsAction({ id: m1copy }));
const [{ n: baselines }] = await sql`select count(*)::int n from feasibility_models where project_id = ${seeded.p1} and is_baseline and archived_at is null`;
const old = (await reads.getModel(A.orgId, m1))!;
check("publishing another model moves baseline + sharing", ok(pub2) && baselines === 1 && !old.isBaseline && old.sharedAt === null);
f1 = await reads.listPublishedForecastsForInvestor(seeded.inv1);
check("investor sees exactly one forecast per project", f1.length === 1 && f1[0].snapshot.modelName.endsWith("(copy)"));
check("unique index blocks a second baseline at DB level", await sql`update feasibility_models set is_baseline = true where id = ${m1}`.then(() => false, () => true));

check("unpublish", ok(await act(() => actions.unpublishAction({ id: m1copy }))));
check("unpublished → investor sees nothing", (await reads.listPublishedForecastsForInvestor(seeded.inv1)).length === 0);
await act(() => actions.publishToInvestorsAction({ id: m1copy }));
check("archive", ok(await act(() => actions.archiveModelAction({ id: m1copy }))));
check("archived → gone from list + investor portal", (await reads.listPublishedForecastsForInvestor(seeded.inv1)).length === 0 && !(await reads.listModels(A.orgId)).some((m) => m.id === m1copy));
check("incomplete model can't be published", !ok(await act(() => actions.publishToInvestorsAction({ id: idOf(c2) }))));

// ---- org B attacks org A ----
loginAs(B);
check("B can't read A's model", (await reads.getModel(B.orgId, m1)) === null);
check("B's list doesn't include A's models", !(await reads.listModels(B.orgId)).some((m) => m.id === m1));
check("B can't create a model on A's project", !ok(await act(() => actions.createModelAction({ name: "steal", projectId: seeded.p1 }))));
check("B can't save A's model", !ok(await act(() => actions.saveModelAction({ id: m1, name: "pwn", notes: null, inputs: good, scenarios: pure.DEFAULT_SCENARIOS }))));
check("B can't publish A's model", !ok(await act(() => actions.publishToInvestorsAction({ id: m1 }))));
check("B can't set A's baseline", !ok(await act(() => actions.setBaselineAction({ id: m1, baseline: true }))));
check("B can't duplicate / refresh / archive A's model",
  !ok(await act(() => actions.duplicateModelAction({ id: m1 }))) &&
  !ok(await act(() => actions.refreshFromProjectAction({ id: m1 }))) &&
  !ok(await act(() => actions.archiveModelAction({ id: m1 }))));
const stillA = (await reads.getModel(A.orgId, m1))!;
check("A's model untouched", stillA.name === `Budget base ${tag}`);
check("B's project list has only B projects", (await reads.listFeasibilityProjects(B.orgId)).every((p) => p.id === seeded.pB));
check("B's prefill of A's project returns nothing", (await reads.getProjectPrefill(B.orgId, seeded.p1, new Date())) === null);

done();
