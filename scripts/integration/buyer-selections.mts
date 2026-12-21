// Buyer selections / upgrades on a THROWAWAY local Postgres (after drizzle/0237_buyer_selections.sql):
// GP catalog (categories, options, deadlines), buyer picks + submit in the portal, own-unit scoping,
// deadline lock, GP approve/reject, PENDING contract variation (contract totals / payment schedule /
// invoices UNCHANGED), optional draft change order, site-team summary, and org B attacking org A.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w10c \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/buyer-selections.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("SelA", "developer");
const B = await makeOrg("SelB", "developer");

const gp = await import("../../src/lib/development/server/selections/selection-actions");
const bp = await import("../../src/lib/buyer-portal/selection-actions");
const reads = await import("../../src/lib/development/server/selections/selections");

const asBuyer = (b: { authId: string }) => {
  (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: b.authId, email: "buyer@example.test" };
};

// ---------------- seed ----------------
type Seed = { projectId: string; v1: string; v2: string; v3: string; t1: string; t2: string; groupId: string; buyer1: { id: string; authId: string }; buyer2: { id: string; authId: string } };
async function seed(org: string, label: string): Promise<Seed> {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"sp" + label + tag}, ${"Sel Villas " + label}, 'Uluwatu') returning id`;
    const [t1] = await tx`insert into unit_types (organization_id, project_id, name) values (${org}, ${p.id}, 'Type 1') returning id`;
    const [t2] = await tx`insert into unit_types (organization_id, project_id, name) values (${org}, ${p.id}, 'Type 2') returning id`;
    const mkVilla = async (code: string, typeId: string | null) => {
      const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"v" + code + label + tag}, ${code + label}, 'Villa', ${randomUUID()}, 'ready') returning id`;
      if (typeId) await tx`insert into unit_development_meta (villa_id, unit_type_id) values (${v.id}, ${typeId})`;
      return v.id as string;
    };
    const v1 = await mkVilla("U1", t1.id);
    const v2 = await mkVilla("U2", t2.id);
    const v3 = await mkVilla("U3", t1.id);
    const [c] = await tx`insert into contacts (full_name, email, organization_id) values ('Anna Buyer', ${`anna-${label}-${tag}@example.test`}, ${org}) returning id`;
    const [tpl] = await tx`insert into contract_templates (organization_id, name) values (${org}, ${"Off-plan " + label}) returning id`;
    const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type,
        total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
        values (${org}, ${c.id}, ${v1}, ${p.id}, ${tpl.id}, 'off_plan_three_part', 35000000, 560000000000, 16000, 35000000, '2026-11-20', 'in_payment') returning id`;
    for (let seq = 1; seq <= 2; seq++)
      await tx`insert into contracts (contract_group_id, sequence, component_type, component_name, amount_usd_minor, amount_idr_minor, fx_rate, net_received_by_seller_usd_minor, status)
               values (${g.id}, ${seq}, 'leasehold_agreement', ${"Part " + seq}, 17500000, 280000000000, 16000, 17500000, 'draft')`;
    const mkBuyer = async (code: string, villa: string) => {
      const authId = randomUUID();
      const [b] = await tx`insert into buyers (organization_id, buyer_code, display_name, primary_email, supabase_user_id, portal_access_enabled)
        values (${org}, ${code + label + tag}, ${"Buyer " + code}, ${`${code}-${label}-${tag}@example.test`}, ${authId}, true) returning id`;
      await tx`insert into buyer_unit_assignments (organization_id, buyer_id, unit_id, assigned_at) values (${org}, ${b.id}, ${villa}, current_date)`;
      return { id: b.id as string, authId };
    };
    const buyer1 = await mkBuyer("B1", v1);
    const buyer2 = await mkBuyer("B2", v2);
    return { projectId: p.id, v1, v2, v3, t1: t1.id, t2: t2.id, groupId: g.id, buyer1, buyer2 };
  });
}
const sa = await seed(A.orgId, "A");
const sb = await seed(B.orgId, "B");

// Snapshot of everything that must NOT change when a variation is created.
async function moneySnapshot(groupId: string) {
  const [g] = await sql`select total_contract_value_usd_minor::text t, total_contract_value_idr_minor::text i, status from contract_groups where id = ${groupId}`;
  const cs = await sql`select sequence, amount_usd_minor::text a, amount_idr_minor::text i, status from contracts where contract_group_id = ${groupId} order by sequence`;
  const ms = await sql`select count(*)::int n from contract_milestones where contract_group_id = ${groupId}`;
  const inv = await sql`select count(*)::int n from invoices`;
  return JSON.stringify({ g, cs, ms, inv });
}
const before = await moneySnapshot(sa.groupId);

// ---------------- GP catalog ----------------
loginAs(A);
const cat = async (name: string, deadline: string | null) =>
  (await act(() => gp.createSelectionCategory({ projectId: sa.projectId, name, deadline }))).result as { ok: boolean; id?: string; error?: string };
const opt = async (categoryId: string, name: string, priceUsd: string, extra: Record<string, unknown> = {}) =>
  (await act(() => gp.createSelectionOption({ categoryId, name, priceUsd, unitTypeIds: [], ...extra } as never))).result as { ok: boolean; id?: string; error?: string };

const fl = await cat("Flooring", "2099-12-31");
const kt = await cat("Kitchen", "2099-12-31");
const pt = await cat("Pool tiles", null);
check("GP creates 3 categories", fl.ok && kt.ok && pt.ok, JSON.stringify([fl, kt, pt]));
check("duplicate category name refused", !(await cat("flooring", null)).ok);
check("category in someone else's project refused", !((await act(() => gp.createSelectionCategory({ projectId: sb.projectId, name: "X" }))).result as { ok: boolean }).ok);
check("bad deadline refused", !((await act(() => gp.createSelectionCategory({ projectId: sa.projectId, name: "Bad", deadline: "tomorrow" }))).result as { ok: boolean }).ok);

const standard = await opt(fl.id!, "Standard tile", "0", { description: "Included porcelain" });
const marble = await opt(fl.id!, "Italian marble", "1,500", { leadTimeDays: 45, costEstimateUsd: "900", imageUrl: "https://img.example.test/marble.jpg" });
const teak = await opt(fl.id!, "Teak (Type 2 only)", "2000", { unitTypeIds: [sa.t2] });
const kStd = await opt(kt.id!, "Standard kitchen", "0");
const kPro = await opt(kt.id!, "Pro kitchen", "8000");
const pStd = await opt(pt.id!, "Standard pool tile", "0");
const pPrem = await opt(pt.id!, "Glass mosaic", "3200.50");
check("options created", [standard, marble, teak, kStd, kPro, pStd, pPrem].every((o) => o.ok), JSON.stringify([standard, marble, teak]));
const [mrow] = await sql`select price_delta_usd_minor::text p, cost_estimate_usd_minor::text c, unit_type_ids from selection_options where id = ${marble.id}`;
check("price stored as USD minor (1,500 -> 150000), cost 90000", mrow.p === "150000" && mrow.c === "90000");
check("negative price refused", !(await opt(fl.id!, "Neg", "-5")).ok);
check("non-https image refused", !(await opt(fl.id!, "Img", "1", { imageUrl: "http://x.test/a.jpg" })).ok);
check("javascript: image refused", !(await opt(fl.id!, "Img2", "1", { imageUrl: "javascript:alert(1)" })).ok);
check("unit type of another project/org refused", !(await opt(fl.id!, "BadType", "1", { unitTypeIds: [sb.t1] })).ok);

// Past-deadline category (set directly: the UI would let a GP set a past date too, to close a category).
const [pastCat] = await sql`insert into selection_categories (organization_id, project_id, name, deadline, sort_order) values (${A.orgId}, ${sa.projectId}, 'Closed category', '2020-01-01', 99) returning id`;
const [pastOpt] = await sql`insert into selection_options (organization_id, category_id, name, price_delta_usd_minor) values (${A.orgId}, ${pastCat.id}, 'Late option', 100) returning id`;

// ---- org B attacks the catalog ----
loginAs(B);
const bAtk = [
  await act(() => gp.createSelectionOption({ categoryId: fl.id!, name: "evil", priceUsd: "1", unitTypeIds: [] })),
  await act(() => gp.updateSelectionCategory({ categoryId: fl.id!, name: "pwned", deadline: null })),
  await act(() => gp.archiveSelectionCategory({ categoryId: fl.id! })),
  await act(() => gp.updateSelectionOption({ optionId: marble.id!, name: "pwned", priceUsd: "0", unitTypeIds: [] })),
  await act(() => gp.archiveSelectionOption({ optionId: marble.id! })),
].map((r) => (r.result as { ok: boolean } | undefined)?.ok === true);
check("org B cannot create/update/archive org A catalog", bAtk.every((x) => !x));
const [flAfter] = await sql`select name, deadline::text d from selection_categories where id = ${fl.id}`;
check("org A category untouched by org B", flAfter.name === "Flooring" && flAfter.d === "2099-12-31");
check("org B catalog read returns nothing of A", (await reads.getCatalog(B.orgId, sa.projectId)).length === 0);

// ---------------- buyer picks ----------------
const pick = async (unitId: string, categoryId: string, optionId: string) =>
  (await act(() => bp.selectUnitOption({ unitId, categoryId, optionId }))).result as { ok: boolean; error?: string };

asBuyer(sa.buyer1);
check("buyer1 picks marble on own unit", (await pick(sa.v1, fl.id!, marble.id!)).ok);
check("teak (type-2 only) refused on a type-1 unit", !(await pick(sa.v1, fl.id!, teak.id!)).ok);
check("option from another category refused", !(await pick(sa.v1, kt.id!, marble.id!)).ok);
check("buyer1 cannot pick on buyer2's unit", !(await pick(sa.v2, fl.id!, marble.id!)).ok);
check("buyer1 cannot pick on an unassigned unit", !(await pick(sa.v3, fl.id!, marble.id!)).ok);
check("pick after deadline refused", !(await pick(sa.v1, pastCat.id, pastOpt.id)).ok);
check("clear after deadline refused", !((await act(() => bp.clearUnitSelection({ unitId: sa.v1, categoryId: pastCat.id }))).result as { ok: boolean }).ok);
check("buyer can switch a draft (standard then marble)", (await pick(sa.v1, fl.id!, standard.id!)).ok && (await pick(sa.v1, fl.id!, marble.id!)).ok);
check("kitchen pro + pool premium picked", (await pick(sa.v1, kt.id!, kPro.id!)).ok && (await pick(sa.v1, pt.id!, pPrem.id!)).ok);

const view1 = await reads.getBuyerUnitSelections(sa.buyer1.id, A.orgId, sa.v1);
check("own unit view: 3 open categories + closed one hidden when no options applicable", !!view1 && view1.categories.length === 4);
check("teak not offered to a type-1 unit", !!view1 && !view1.categories.find((c) => c.id === fl.id)!.options.some((o) => o.id === teak.id));
check("closed category shows locked", !!view1 && view1.categories.find((c) => c.id === pastCat.id)!.locked === true);
check("buyer2 sees no view of buyer1's unit", (await reads.getBuyerUnitSelections(sa.buyer2.id, A.orgId, sa.v1)) === null);
check("buyer1 sees no view of buyer2's unit", (await reads.getBuyerUnitSelections(sa.buyer1.id, A.orgId, sa.v2)) === null);
check("buyer unit list contains only own unit", (await reads.listBuyerSelectionUnits(sa.buyer1.id, A.orgId)).map((r) => r.villa_id).join() === sa.v1);
check("org B buyer cannot read org A unit", (await reads.getBuyerUnitSelections(sb.buyer1.id, B.orgId, sa.v1)) === null);
const total = view1!.categories.reduce((s, c) => s + (c.selection?.priceDeltaUsdMinor ?? 0n), 0n);
check("running total = 1500 + 8000 + 3200.50 = $12,700.50 (1270050)", total === 1270050n, String(total));

// buyer org-B attack on org A
asBuyer(sb.buyer1);
check("org B buyer cannot pick on org A unit/category/option", !(await pick(sa.v1, fl.id!, standard.id!)).ok && !(await pick(sb.v1, fl.id!, standard.id!)).ok);
check("org B buyer cannot submit org A unit", !((await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { ok: boolean }).ok);
check("org B buyer cannot clear org A selection", !((await act(() => bp.clearUnitSelection({ unitId: sa.v1, categoryId: fl.id! }))).result as { ok: boolean }).ok);
asBuyer(sa.buyer2);
check("buyer2 cannot submit buyer1's unit", !((await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { ok: boolean }).ok);
check("buyer2 cannot clear buyer1's selection", !((await act(() => bp.clearUnitSelection({ unitId: sa.v1, categoryId: fl.id! }))).result as { ok: boolean }).ok);
const [still] = await sql`select count(*)::int n from unit_selections where villa_id = ${sa.v1} and status = 'draft'`;
check("attacks left buyer1's 3 drafts intact", still.n === 3);

// clear + re-pick
asBuyer(sa.buyer1);
check("buyer clears a draft", ((await act(() => bp.clearUnitSelection({ unitId: sa.v1, categoryId: pt.id! }))).result as { ok: boolean }).ok);
check("buyer re-picks it", (await pick(sa.v1, pt.id!, pPrem.id!)).ok);

// submit
const sub = (await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { ok: boolean; submitted?: number; error?: string };
check("submit moves 3 drafts -> submitted", sub.ok && sub.submitted === 3, JSON.stringify(sub));
const [subRow] = await sql`select count(*)::int n from unit_selections where villa_id = ${sa.v1} and status = 'submitted' and submitted_at is not null`;
check("rows are submitted with a timestamp", subRow.n === 3);
check("buyer cannot change a submitted choice", !(await pick(sa.v1, fl.id!, standard.id!)).ok);
check("buyer cannot clear a submitted choice", !((await act(() => bp.clearUnitSelection({ unitId: sa.v1, categoryId: fl.id! }))).result as { ok: boolean }).ok);
check("re-submit with nothing in draft refused", !((await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { ok: boolean }).ok);
const nq = await sql`select recipient_type, organization_id, dedupe_key from notification_queue where template_key = 'buyer_selections_submitted' and organization_id = ${A.orgId}`;
check("GP notified (role fan-out, org-anchored, dedupe keyed)", nq.length === 2 && nq.every((n) => n.recipient_type === "role" && String(n.dedupe_key).startsWith("selections-submitted:" + sa.v1)));
const [aud1] = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action = 'unit_selection.submitted'`;
check("submit audited", aud1.n === 1);

// price change AFTER submit does not alter the snapshot
await sql`update selection_options set price_delta_usd_minor = 999999 where id = ${marble.id}`;
const [snap] = await sql`select price_delta_usd_minor::text p from unit_selections where villa_id = ${sa.v1} and category_id = ${fl.id}`;
check("submitted price is a snapshot (unchanged by later catalog edit)", snap.p === "150000", snap.p);
await sql`update selection_options set price_delta_usd_minor = 150000 where id = ${marble.id}`;

// ---------------- GP review ----------------
const selOf = async (villa: string, category: string) => (await sql`select id, status, variation_id from unit_selections where villa_id = ${villa} and category_id = ${category}`)[0];
const sFl = await selOf(sa.v1, fl.id!);
const sKt = await selOf(sa.v1, kt.id!);
const sPt = await selOf(sa.v1, pt.id!);

loginAs(B);
check("org B cannot approve/reject org A selections", ![
  await act(() => gp.reviewUnitSelection({ selectionId: sFl.id, decision: "approve" })),
  await act(() => gp.reviewUnitSelection({ selectionId: sKt.id, decision: "reject", note: "no" })),
].some((r) => (r.result as { ok: boolean } | undefined)?.ok));
check("org B review left selections submitted", (await selOf(sa.v1, fl.id!)).status === "submitted" && (await selOf(sa.v1, kt.id!)).status === "submitted");
check("org B cannot read org A review queue", (await reads.listSelectionsForReview(B.orgId, sa.projectId, ["submitted"])).length === 0);

loginAs(A);
check("reject without a reason refused", !((await act(() => gp.reviewUnitSelection({ selectionId: sKt.id, decision: "reject" }))).result as { ok: boolean }).ok);
const queue = await reads.listSelectionsForReview(A.orgId, sa.projectId, ["submitted"]);
check("review queue lists the 3 submitted rows with names", queue.length === 3 && queue.some((q) => q.optionName === "Italian marble" && q.buyerName === "Buyer B1"));

const ap = (await act(() => gp.reviewUnitSelection({ selectionId: sFl.id, decision: "approve", note: "ok" }))).result as { ok: boolean; variationId?: string | null; error?: string };
check("approve marble -> approved + variation created", ap.ok && !!ap.variationId, JSON.stringify(ap));
const [vr] = await sql`select * from contract_variations where id = ${ap.variationId}`;
check("variation: pending_amendment, USD 150000, linked to contract group + villa + buyer, organization", vr.status === "pending_amendment" && vr.price_delta_usd_minor === "150000" && vr.contract_group_id === sa.groupId && vr.villa_id === sa.v1 && vr.buyer_id === sa.buyer1.id && vr.organization_id === A.orgId && vr.currency === "USD");
const approvedSel = await selOf(sa.v1, fl.id!);
check("selection approved + linked to variation", approvedSel.status === "approved" && approvedSel.variation_id === ap.variationId);
check("CONTRACT TOTALS / PARTS / MILESTONES / INVOICES UNCHANGED after approval", (await moneySnapshot(sa.groupId)) === before);
check("approving again refused (no second variation)", !((await act(() => gp.reviewUnitSelection({ selectionId: sFl.id, decision: "approve" }))).result as { ok: boolean }).ok
  && (await sql`select count(*)::int n from contract_variations where source_id = ${sFl.id}`)[0].n === 1);
check("cannot flip an approved selection to rejected", !((await act(() => gp.reviewUnitSelection({ selectionId: sFl.id, decision: "reject", note: "x" }))).result as { ok: boolean }).ok);

const rj = (await act(() => gp.reviewUnitSelection({ selectionId: sKt.id, decision: "reject", note: "Pro kitchen is not available in this phase" }))).result as { ok: boolean };
check("reject with reason ok, no variation", rj.ok && (await sql`select count(*)::int n from contract_variations where source_id = ${sKt.id}`)[0].n === 0);
const [rjRow] = await sql`select status, review_note from unit_selections where id = ${sKt.id}`;
check("rejection reason stored for the buyer", rjRow.status === "rejected" && rjRow.review_note.includes("not available"));

// pool tile: approve (3200.50)
const ap2 = (await act(() => gp.reviewUnitSelection({ selectionId: sPt.id, decision: "approve" }))).result as { ok: boolean; variationId?: string | null };
check("second priced approval -> second variation 320050", ap2.ok && (await sql`select price_delta_usd_minor::text p from contract_variations where id = ${ap2.variationId}`)[0].p === "320050");
const [recon] = await sql`select coalesce(sum(price_delta_usd_minor),0)::text v from contract_variations where organization_id = ${A.orgId} and status = 'pending_amendment'`;
const [reconSel] = await sql`select coalesce(sum(price_delta_usd_minor),0)::text s from unit_selections where organization_id = ${A.orgId} and status = 'approved'`;
check("RECONCILIATION: sum(pending variations) == sum(approved selections) == 470050", recon.v === reconSel.s && recon.v === "470050", `${recon.v} vs ${reconSel.s}`);
check("contract totals still unchanged after 2nd approval", (await moneySnapshot(sa.groupId)) === before);
const auditActs = (await sql`select action from audit_events where organization_id = ${A.orgId} and action like 'unit_selection.%' or action like 'contract_variation.%'`).map((r) => r.action as string);
check("approve/reject/variation audited", ["unit_selection.approved", "unit_selection.rejected", "contract_variation.created"].every((a) => auditActs.includes(a)));
const emails = await sql`select template_name from dev_notification_delivery_log where organization_id = ${A.orgId} and template_name like 'selection_%'`;
check("buyer told by email (dry-run honest log) on approve + reject", emails.length === 3, String(emails.length));

// rejected -> buyer re-picks, resubmits
asBuyer(sa.buyer1);
check("buyer can re-pick a rejected category", (await pick(sa.v1, kt.id!, kStd.id!)).ok);
check("rejected-then-changed is draft with note cleared", (await selOf(sa.v1, kt.id!)).status === "draft");
check("buyer resubmits (1)", ((await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { submitted?: number }).submitted === 1);
loginAs(A);
const ktSelId = (await selOf(sa.v1, kt.id!)).id;
const ap3 = (await act(() => gp.reviewUnitSelection({ selectionId: ktSelId, decision: "approve" }))).result as { ok: boolean; variationId?: string | null };
check("included (0) option approved without a variation", ap3.ok && ap3.variationId === null);

// deadline lock arriving AFTER submission of a draft: draft in a category whose deadline then passes cannot be submitted
asBuyer(sa.buyer1);
await sql`insert into unit_selections (organization_id, villa_id, buyer_id, category_id, option_id, price_delta_usd_minor, status) values (${A.orgId}, ${sa.v1}, ${sa.buyer1.id}, ${pastCat.id}, ${pastOpt.id}, 100, 'draft')`;
check("draft in a closed category is NOT submitted", !((await act(() => bp.submitUnitSelections({ unitId: sa.v1 }))).result as { ok: boolean }).ok);
await sql`delete from unit_selections where category_id = ${pastCat.id}`;

// ---------------- change order + variations ----------------
loginAs(B);
check("org B cannot draft a CO / resolve a variation of org A", !((await act(() => gp.createDraftChangeOrderForVariation({ variationId: ap.variationId! }))).result as { ok: boolean } | undefined)?.ok
  && !((await act(() => gp.resolveContractVariation({ variationId: ap.variationId!, status: "cancelled" }))).result as { ok: boolean } | undefined)?.ok);
check("org B cannot list org A variations", (await reads.listVariations(B.orgId, sa.projectId)).length === 0);
loginAs(A);
const co = (await act(() => gp.createDraftChangeOrderForVariation({ variationId: ap.variationId! }))).result as { ok: boolean; changeOrderId?: string; error?: string };
check("draft change order created", co.ok && !!co.changeOrderId, JSON.stringify(co));
const [cor] = await sql`select status, initiated_by_type, cost_impact_minor::text c, cost_impact_currency cur, organization_id, project_id, villa_id from change_orders where id = ${co.changeOrderId}`;
check("CO is DRAFT-ish (requested, never approved), buyer_request, cost = option estimate 90000 USD, org A", cor.status === "requested" && cor.initiated_by_type === "buyer_request" && cor.c === "90000" && cor.cur === "USD" && cor.organization_id === A.orgId && cor.villa_id === sa.v1);
check("second CO for the same variation refused", !((await act(() => gp.createDraftChangeOrderForVariation({ variationId: ap.variationId! }))).result as { ok: boolean }).ok);
check("CO creation did not change contract money", (await moneySnapshot(sa.groupId)) === before);
const resolved = (await act(() => gp.resolveContractVariation({ variationId: ap.variationId!, status: "amended", note: "Amendment 1 signed" }))).result as { ok: boolean };
check("GP records the manual amendment (variation row only)", resolved.ok && (await sql`select status from contract_variations where id = ${ap.variationId}`)[0].status === "amended");
check("resolving twice refused", !((await act(() => gp.resolveContractVariation({ variationId: ap.variationId!, status: "cancelled" }))).result as { ok: boolean }).ok);
check("contract totals unchanged after resolving", (await moneySnapshot(sa.groupId)) === before);
const vars = await reads.listVariations(A.orgId, sa.projectId);
check("variation list: pending first, with contract link id", vars.length === 2 && vars[0].status === "pending_amendment" && vars[0].contractGroupId === sa.groupId);

// ---------------- site summary ----------------
const sum = await reads.getUnitSummary(A.orgId, sa.v1);
check("site summary shows build choices per category incl. lock flag", !!sum && sum.rows.length === 4 && sum.rows.find((r) => r.categoryName === "Closed category")!.locked && sum.rows.find((r) => r.categoryName === "Flooring")!.optionName === "Italian marble" && sum.contractGroupId === sa.groupId);
check("org B cannot read org A site summary", (await reads.getUnitSummary(B.orgId, sa.v1)) === null);

// archive guards
check("cannot archive an option a buyer has had approved", !((await act(() => gp.archiveSelectionOption({ optionId: marble.id! }))).result as { ok: boolean }).ok);
check("cannot archive a category with approved choices", !((await act(() => gp.archiveSelectionCategory({ categoryId: fl.id! }))).result as { ok: boolean }).ok);
check("can archive an unused option", ((await act(() => gp.archiveSelectionOption({ optionId: teak.id! }))).result as { ok: boolean }).ok);

await done();
