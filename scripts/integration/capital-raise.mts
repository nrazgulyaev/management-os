// Capital-raise pipeline + funding gap on a THROWAWAY local Postgres (after drizzle/0214).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("RaiseA", "developer");
const B = await makeOrg("RaiseB", "developer");

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkProject = async (org: string, name: string) =>
    (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"cr" + name.slice(0, 3).toLowerCase() + tag + Math.floor(Math.random() * 1e6)}, ${name}, 'Uluwatu') returning id`)[0].id as string;
  const p1 = await mkProject(A.orgId, "Raise Villas");
  const p2 = await mkProject(A.orgId, "Budget Only");
  const pB = await mkProject(B.orgId, "B Project");
  const mkInv = async (org: string, code: string) =>
    (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name, contact_email) values (${org}, ${code + tag}, 'lp_private', ${"LP " + code}, ${code.toLowerCase() + "@x.test"}) returning id`)[0].id as string;
  const invA = await mkInv(A.orgId, "IA");
  const invB = await mkInv(B.orgId, "IB");
  // existing commitments on p1: 600k active + 100k cancelled (ignored)
  const mkC = async (code: string, usd: number, status: string) =>
    (await tx`insert into capital_commitments (organization_id, investor_id, project_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status)
       values (${A.orgId}, ${invA}, ${p1}, ${code + tag}, ${usd}, 'USD', ${usd}, 1, 10, ${status}) returning id`)[0].id as string;
  const c1 = await mkC("E1", 60_000_000, "active");
  await mkC("E2", 10_000_000, "cancelled");
  await tx`insert into capital_drawdowns (organization_id, commitment_id, drawdown_number, amount_minor, currency, amount_usd_minor, fx_rate_at_drawdown, due_date, status, trigger_reason, received_at)
           values (${A.orgId}, ${c1}, 1, 20_000_000, 'USD', 20_000_000, 1, '2026-01-01', 'received', 'manual', now())`;
  await tx`insert into capital_drawdowns (organization_id, commitment_id, drawdown_number, amount_minor, currency, amount_usd_minor, fx_rate_at_drawdown, due_date, status, trigger_reason)
           values (${A.orgId}, ${c1}, 2, 5_000_000, 'USD', 5_000_000, 1, '2026-02-01', 'requested', 'manual')`;
  // p2: budget only 3.0M
  const [cat] = await tx`insert into dev_cost_categories (organization_id, category_code, category_type, display_name) values (${A.orgId}, ${"C" + tag}, 'construction', 'Build') returning id`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p2}, ${cat.id}, 200_000_000, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p2}, ${cat.id}, 100_000_000, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from, superseded_at) values (${A.orgId}, ${p2}, ${cat.id}, 999_000_000, '2025-01-01', now())`;
  return { p1, p2, pB, invA, invB };
});

const actions = await import("../../src/lib/development/server/capital-raise/capital-raise-actions");
const reads = await import("../../src/lib/development/server/capital-raise/capital-raise");
const ok = (r: { result?: unknown; error?: string }) => !r.error && (r.result as { ok: boolean }).ok === true;
const idOf = (r: { result?: unknown }) => (r.result as { id: string }).id;

loginAs(A);
// ---- target ----
check("save target", ok(await act(() => actions.saveRaiseTargetAction({ projectId: seeded.p1, targetUsd: "2,000,000", targetCloseDate: "2027-06-30", notes: "Series A" }))));
check("bad target rejected", !ok(await act(() => actions.saveRaiseTargetAction({ projectId: seeded.p1, targetUsd: "abc", targetCloseDate: null, notes: null }))));
check("update target upserts one row", ok(await act(() => actions.saveRaiseTargetAction({ projectId: seeded.p1, targetUsd: "2000000.50", targetCloseDate: null, notes: null }))) &&
  (await sql`select count(*)::int c from capital_raise_targets where project_id = ${seeded.p1}`)[0].c === 1);
await act(() => actions.saveRaiseTargetAction({ projectId: seeded.p1, targetUsd: "2000000", targetCloseDate: "2027-06-30", notes: null }));

// ---- prospects ----
const mk = (o: Record<string, unknown>) => act(() => actions.createProspectAction({
  projectId: seeded.p1, name: "Prospect", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "100000",
  probabilityPct: 50, stage: "soft_circled", expectedCloseDate: null, ownerUserId: null, notes: null, ...o }));
const s1 = await mk({ name: "Alice Capital", amountUsd: "500,000", probabilityPct: 50, contactEmail: "alice@x.test" });
const s2 = await mk({ name: "Bob", amountUsd: "200000", probabilityPct: 10, stage: "contacted" });
const s3 = await mk({ name: "Declined Dan", amountUsd: "900000", probabilityPct: 90, stage: "declined" });
const s4 = await mk({ investorId: seeded.invA, name: "ignored", amountUsd: "300000", probabilityPct: 80, stage: "committed" });
check("4 prospects created", [s1, s2, s3, s4].every(ok));
check("bad email rejected", !ok(await mk({ contactEmail: "nope" })));
check("zero amount rejected", !ok(await mk({ amountUsd: "0" })));
check("probability >100 rejected", !ok(await mk({ probabilityPct: 150 })));
check("existing investor name resolved from record", (await sql`select prospect_name from capital_raise_prospects where id = ${idOf(s4)}`)[0].prospect_name === "LP IA");
check("owner defaults to actor", (await sql`select owner_user_id from capital_raise_prospects where id = ${idOf(s1)}`)[0].owner_user_id === A.userId);
check("created activity logged", (await sql`select count(*)::int c from capital_raise_activity where prospect_id = ${idOf(s1)} and kind='created'`)[0].c === 1);

// ---- view math ----
const v = (await reads.getRaiseView(A.orgId, seeded.p1))!;
check("committed excludes cancelled = 600k", v.committedMinor === 60_000_000n, String(v.committedMinor));
check("received = only 'received' drawdown 200k", v.receivedDrawdownsMinor === 20_000_000n, String(v.receivedDrawdownsMinor));
// open: 500k@50=250k, 200k@10=20k, 300k@80=240k  (declined excluded)
check("pipeline unweighted = 1.0M, excl declined", v.pipeline.unweightedMinor === 100_000_000n, String(v.pipeline.unweightedMinor));
check("pipeline weighted = 510k", v.pipeline.weightedMinor === 51_000_000n, String(v.pipeline.weightedMinor));
check("capacity: target 2.0M - committed 600k = 1.4M", v.capacity.uncommittedMinor === 140_000_000n, String(v.capacity.uncommittedMinor));
check("no baseline/budget on p1 -> need none, gap null", v.need.source === "none" && v.gap.gapMinor === null);
const v2 = (await reads.getRaiseView(A.orgId, seeded.p2))!;
check("need falls back to active budget lines = 3.0M", v2.need.source === "project_budget" && v2.need.minor === 300_000_000n, `${v2.need.source} ${v2.need.minor}`);
check("no target -> capacity null", v2.capacity.uncommittedMinor === null);

// baseline feasibility need
const pure = await import("../../src/lib/development/feasibility/feasibility-pure");
const inputs = pure.defaultInputs("2027-01");
inputs.land.price = 500_000; inputs.build.hardCost = 1_500_000; inputs.sales.units = 4; inputs.sales.avgPrice = 900_000;
const peak = pure.computeFeasibility(inputs).peakFunding;
await sql`insert into feasibility_models (organization_id, project_id, name, inputs, scenarios, is_baseline) values (${A.orgId}, ${seeded.p1}, 'Base', ${JSON.stringify(inputs)}::text::jsonb, ${JSON.stringify(pure.DEFAULT_SCENARIOS)}::text::jsonb, true)`;
const v3 = (await reads.getRaiseView(A.orgId, seeded.p1))!;
check("need = baseline peak funding", v3.need.source === "feasibility_baseline" && v3.need.minor === BigInt(Math.round(peak * 100)), `${v3.need.minor} vs ${peak}`);
const needM = v3.need.minor!;
const exp = needM - (60_000_000n + 51_000_000n);
check("gap = need - committed - weighted", v3.gap.gapMinor === (exp > 0n ? exp : 0n), String(v3.gap.gapMinor));
check("committed-not-received = 400k", v3.gap.committedUncalledMinor === 40_000_000n);

// ---- stage moves ----
check("move stage", ok(await act(() => actions.moveProspectStageAction({ id: idOf(s2), stage: "interested" }))));
const mv = (await sql`select stage, probability_pct from capital_raise_prospects where id = ${idOf(s2)}`)[0];
check("stage + default probability applied", mv.stage === "interested" && mv.probability_pct === 25);
check("stage change logged", (await sql`select count(*)::int c from capital_raise_activity where prospect_id = ${idOf(s2)} and kind='stage_changed'`)[0].c === 1);
check("note added", ok(await act(() => actions.addProspectNoteAction({ id: idOf(s2), body: "Called, wants deck" }))));
check("update prospect", ok(await act(() => actions.updateProspectAction({ id: idOf(s2), name: "Bob", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "250000", probabilityPct: 30, stage: "interested", expectedCloseDate: "2027-03-01", ownerUserId: A.userId, notes: null }))));

// ---- convert ----
check("declined cannot convert", !ok(await act(() => actions.convertProspectAction({ id: idOf(s3), profitSharePercent: "10" }))));
check("bad profit share rejected", !ok(await act(() => actions.convertProspectAction({ id: idOf(s1), profitSharePercent: "150" }))));
const cv = await act(() => actions.convertProspectAction({ id: idOf(s1), profitSharePercent: "12.5", capitalReturnPriority: 1, investorType: "lp_private" }));
check("convert new prospect (creates investor + commitment)", ok(cv), JSON.stringify(cv));
const cvr = cv.result as { commitmentId: string };
const cmRow = (await sql`select * from capital_commitments where id = ${cvr.commitmentId}`)[0];
check("commitment USD 500k, org + project stamped, unsigned", cmRow.committed_amount_usd_minor === 50_000_000n || String(cmRow.committed_amount_usd_minor) === "50000000");
check("commitment org/project/signed", cmRow.organization_id === A.orgId && cmRow.project_id === seeded.p1 && cmRow.signed_at === null && String(cmRow.profit_share_percent).startsWith("12.5"));
check("wallet created", (await sql`select count(*)::int c from investor_wallets where commitment_id = ${cvr.commitmentId}`)[0].c === 1);
const pr = (await sql`select * from capital_raise_prospects where id = ${idOf(s1)}`)[0];
check("prospect linked + investor created in org", pr.commitment_id === cvr.commitmentId && pr.converted_at !== null &&
  (await sql`select organization_id from investors where id = ${pr.investor_id}`)[0].organization_id === A.orgId);
check("double convert refused", !ok(await act(() => actions.convertProspectAction({ id: idOf(s1), profitSharePercent: "12.5" }))));
check("exactly one commitment from it", (await sql`select count(*)::int c from capital_commitments where notes = 'Converted from a capital-raise prospect.' and investor_id = ${pr.investor_id}`)[0].c === 1);
const cv2 = await act(() => actions.convertProspectAction({ id: idOf(s4), profitSharePercent: "8" }));
check("convert existing-investor prospect", ok(cv2) && (await sql`select investor_id from capital_commitments where id = ${(cv2.result as { commitmentId: string }).commitmentId}`)[0].investor_id === seeded.invA);
check("converted prospect not editable / movable", !ok(await act(() => actions.moveProspectStageAction({ id: idOf(s1), stage: "declined" }))));
const v4 = (await reads.getRaiseView(A.orgId, seeded.p1))!;
check("converted moves from pipeline to committed (no double count)", v4.committedMinor === 60_000_000n + 50_000_000n + 30_000_000n && v4.pipeline.count === 1, `${v4.committedMinor} ${v4.pipeline.count}`);

// ---- org B attacks org A ----
loginAs(B);
const idsA = { pr: idOf(s2), pr2: idOf(s3) };
check("B cannot read A's project view", (await reads.getRaiseView(B.orgId, seeded.p1)) === null);
check("B cannot set target on A's project", !ok(await act(() => actions.saveRaiseTargetAction({ projectId: seeded.p1, targetUsd: "1", targetCloseDate: null, notes: null }))));
check("B cannot add prospect to A's project", !ok(await act(() => actions.createProspectAction({ projectId: seeded.p1, name: "x", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "1", probabilityPct: 1, stage: "contacted", expectedCloseDate: null, ownerUserId: null, notes: null }))));
check("B cannot link A's investor on own project", !ok(await act(() => actions.createProspectAction({ projectId: seeded.pB, name: "x", investorId: seeded.invA, contactEmail: null, contactPhone: null, amountUsd: "1", probabilityPct: 1, stage: "contacted", expectedCloseDate: null, ownerUserId: null, notes: null }))));
check("B cannot assign A's user as owner", !ok(await act(() => actions.createProspectAction({ projectId: seeded.pB, name: "x", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "1", probabilityPct: 1, stage: "contacted", expectedCloseDate: null, ownerUserId: A.userId, notes: null }))));
check("B cannot move A's prospect", !ok(await act(() => actions.moveProspectStageAction({ id: idsA.pr, stage: "declined" }))));
check("B cannot note A's prospect", !ok(await act(() => actions.addProspectNoteAction({ id: idsA.pr, body: "hi" }))));
check("B cannot update A's prospect", !ok(await act(() => actions.updateProspectAction({ id: idsA.pr, name: "Hacked", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "1", probabilityPct: 1, stage: "declined", expectedCloseDate: null, ownerUserId: null, notes: null }))));
check("B cannot convert A's prospect", !ok(await act(() => actions.convertProspectAction({ id: idsA.pr, profitSharePercent: "10" }))));
const after = (await sql`select stage, prospect_name, converted_at from capital_raise_prospects where id = ${idsA.pr}`)[0];
check("A's prospect untouched", after.stage === "interested" && after.prospect_name === "Bob" && after.converted_at === null);
// B converting its own prospect whose investor_id was forged to A's investor is impossible via API; simulate DB forge
loginAs(B);
const own = await act(() => actions.createProspectAction({ projectId: seeded.pB, name: "BProspect", investorId: null, contactEmail: null, contactPhone: null, amountUsd: "1000", probabilityPct: 10, stage: "contacted", expectedCloseDate: null, ownerUserId: null, notes: null }));
await sql`update capital_raise_prospects set investor_id = ${seeded.invA} where id = ${idOf(own)}`;
check("convert with forged cross-org investor link refused", !ok(await act(() => actions.convertProspectAction({ id: idOf(own), profitSharePercent: "10" }))));
check("no commitment created for forged link", (await sql`select count(*)::int c from capital_commitments where project_id = ${seeded.pB}`)[0].c === 0);
check("B's own project funding view is empty of A data", (await reads.getRaiseView(B.orgId, seeded.pB))!.committedMinor === 0n);
check("B's projects list excludes A", (await reads.listRaiseProjects(B.orgId)).every((p) => p.id === seeded.pB));

await done();
