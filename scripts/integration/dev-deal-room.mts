// Dev OS Deal Room on a THROWAWAY local Postgres (after
// drizzle/0208_deal_room.sql is applied): auto items from contract facts,
// manual ticks + due dates + notes, custom items, hide/restore, the AJB hard
// gate on handing over keys, org closed days, deals list, and org B
// attacking org A's deal.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/dev-deal-room.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const A = await makeOrg("DealA", "developer");
const B = await makeOrg("DealB", "developer");

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"dr" + tag}, 'Deal Project', 'Uluwatu') returning id`;
  const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"dr1" + tag}, 'D1', 'Villa D1', ${randomUUID()}, 'ready') returning id`;
  const [c] = await tx`insert into contacts (full_name, organization_id) values ('Anna Buyer', ${A.orgId}) returning id`;
  const [tpl] = await tx`insert into contract_templates (organization_id, name) values (${A.orgId}, 'Off-plan') returning id`;
  const [r] = await tx`insert into reservations (contact_id, villa_id, project_id, reservation_fee_usd_minor, reservation_fee_idr_minor, fx_rate_at_reservation, payment_method, price_locked_usd_minor, status, paid_at)
                       values (${c.id}, ${v.id}, ${p.id}, 500000, 8000000000, 16000, 'bank_transfer', 35000000, 'converted_to_contract', now() - interval '30 days') returning id`;
  const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, reservation_id, group_type,
                         total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
                       values (${A.orgId}, ${c.id}, ${v.id}, ${p.id}, ${tpl.id}, ${r.id}, 'off_plan_three_part', 35000000, 560000000000, 16000, 35000000, '2026-11-20', 'in_payment') returning id`;
  for (const [seq, st] of [[1, "signed"], [2, "signed"]] as const)
    await tx`insert into contracts (contract_group_id, sequence, component_type, component_name, amount_usd_minor, amount_idr_minor, fx_rate, net_received_by_seller_usd_minor, status)
             values (${g.id}, ${seq}, 'leasehold_agreement', ${"Part " + seq}, 17500000, 280000000000, 16000, 17500000, ${st})`;
  const [m1] = await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected, expected_due_date, status)
                        values (${A.orgId}, ${g.id}, 1, 'Deposit 30%', 'on_signing', 30, 10500000, 168000000000, 16000, current_date - 3, 'invoiced') returning id`;
  await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected, expected_due_date, status)
           values (${A.orgId}, ${g.id}, 2, 'Balance 70%', 'on_handover', 70, 24500000, 392000000000, 16000, current_date + 60, 'pending')`;
  // A cancelled deal (read-only) and one of org B.
  const [gc] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type,
                          total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
                        values (${A.orgId}, ${c.id}, ${v.id}, ${p.id}, ${tpl.id}, 'off_plan_three_part', 1, 1, 16000, 1, '2026-10-01', 'cancelled') returning id`;
  return { groupId: g.id as string, cancelledId: gc.id as string, m1: m1.id as string, villaId: v.id as string };
});

const reads = await import("../../src/lib/development/server/sales/deal-room");
const actions = await import("../../src/lib/development/server/sales/deal-room-actions");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const room = async () => (await reads.getDealRoom(A.orgId, seeded.groupId))!.room;
const item = async (key: string) => (await room()).stages.flatMap((s) => s.items).find((i) => i.key === key)!;
const stage = async (key: string) => (await room()).stages.find((s) => s.key === key)!;
const gid = seeded.groupId;

// ---- auto facts ----
const r0 = await room();
check("reservation fee auto-done", (await item("auto:res_paid")).done);
check("parts signed auto-done (2/2)", (await item("auto:parts_signed")).done && /2\/2/.test((await item("auto:parts_signed")).label));
check("overdue deposit is the first key date", r0.keyDates[0]?.label === "Deposit 30%" && r0.keyDates[0].overdue && r0.overdueCount === 1);
check("reservation stage active (manual items open)", r0.current === "reservation");
check("org B cannot read A's deal room", (await reads.getDealRoom(B.orgId, gid)) === null);

// ---- manual ticks ----
loginAs(A);
for (const k of ["res_id_copy", "res_form", "agr_draft_sent", "agr_review"]) {
  const t = await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: k, done: true }));
  if (!ok(t)) console.log(k, JSON.stringify(t.result ?? t.error));
}
check("ticking reservation items completes the stage", (await stage("reservation")).status === "done");
const orig = await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "agr_originals", done: true }));
check("signed originals can be ticked once all parts are signed", ok(orig), JSON.stringify(orig.result ?? orig.error));
check("agreement done → payments is current", (await room()).current === "payments");

// ---- hard gate ----
const keys = await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "ho_keys", done: true }));
check("keys before AJB refused by the server", !ok(keys) && /AJB/.test(JSON.stringify(keys.result)), JSON.stringify(keys.result));
check("auto item can't be ticked by hand", !ok(await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "auto:deed_done", done: true }))));
check("unknown template key refused", !ok(await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "nope", done: true }))));

// ---- due dates, notes, custom, hide ----
const due = await act(() => actions.setDealItemDetailsAction({ contractGroupId: gid, itemKey: "deed_notary", dueDate: "2027-01-08", note: "Notary Made, Denpasar" }));
check("set due date + note on a not-yet-ticked step", ok(due) && (await item("deed_notary")).dueDate === "2027-01-08" && (await item("deed_notary")).note === "Notary Made, Denpasar");
check("its countdown appears among key dates", (await room()).keyDates.some((k) => k.label.startsWith("Notary")));
const dueOnly = await act(() => actions.setDealItemDetailsAction({ contractGroupId: gid, itemKey: "deed_notary", dueDate: "2027-01-11" }));
check("changing the date keeps the note", ok(dueOnly) && (await item("deed_notary")).note === "Notary Made, Denpasar");
const add = await act(() => actions.addDealCustomItemAction({ contractGroupId: gid, stage: "deed", label: "Bank letter for PPAT", dueDate: "2027-01-05" }));
const customKey = (add.result as { itemKey?: string })?.itemKey!;
check("custom step added", ok(add) && (await item(customKey))?.label === "Bank letter for PPAT");
check("custom step can be ticked", ok(await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: customKey, done: true }))) && (await item(customKey)).done);
const hide = await act(() => actions.setDealItemHiddenAction({ contractGroupId: gid, itemKey: "deed_title_check", hidden: true }));
check("hide a step that doesn't apply", ok(hide) && (await stage("deed")).hidden.some((h) => h.key === "deed_title_check") && !(await item("deed_title_check")));
check("restore it", ok(await act(() => actions.setDealItemHiddenAction({ contractGroupId: gid, itemKey: "deed_title_check", hidden: false }))) && !!(await item("deed_title_check")));
check("bad date refused", !ok(await act(() => actions.setDealItemDetailsAction({ contractGroupId: gid, itemKey: "deed_notary", dueDate: "08/01/2027" }))));

// ---- closed days shift countdowns ----
const before = (await item("deed_notary")).bizDaysLeft!;
check("add company closed day", ok(await act(() => actions.addClosedDayAction({ date: "2027-01-06", name: "Galungan (test)" }))));
check("closed day reduces the business-day countdown by one", (await item("deed_notary")).bizDaysLeft === before - 1, `${before} → ${(await item("deed_notary")).bizDaysLeft}`);
check("remove closed day", ok(await act(() => actions.removeClosedDayAction({ date: "2027-01-06" }))) && (await item("deed_notary")).bizDaysLeft === before);

// ---- AJB completes → keys unlock ----
await sql`update contract_milestones set status = 'paid', paid_at = now() where contract_group_id = ${gid}`;
await sql`update contract_groups set status = 'completed', completed_at = now() where id = ${gid}`;
check("after AJB the deed auto item is done", (await item("auto:deed_done")).done);
const keys2 = await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "ho_keys", done: true }));
check("keys can be ticked after AJB", ok(keys2), JSON.stringify(keys2.result ?? keys2.error));

// ---- deals list ----
const live = await reads.listDeals(A.orgId);
check("completed deal hidden from live list", !live.deals.some((d) => d.id === gid));
const all = await reads.listDeals(A.orgId, { includeClosed: true });
check("…shown with completed; cancelled never listed", all.deals.some((d) => d.id === gid) && !all.deals.some((d) => d.id === seeded.cancelledId));
check("org B's list doesn't include A's deal", !(await reads.listDeals(B.orgId, { includeClosed: true })).deals.some((d) => d.id === gid));

// ---- cross-org + cancelled ----
loginAs(B);
check("org B cannot tick A's deal", !ok(await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: "ho_snag", done: true }))));
check("org B cannot add a step to A's deal", !ok(await act(() => actions.addDealCustomItemAction({ contractGroupId: gid, stage: "deed", label: "x-org" }))));
check("org B cannot re-date A's step", !ok(await act(() => actions.setDealItemDetailsAction({ contractGroupId: gid, itemKey: "deed_notary", dueDate: "2030-01-01" }))) && (await item("deed_notary")).dueDate === "2027-01-11");
check("org B cannot tick A's custom step by key", !ok(await act(() => actions.toggleDealItemAction({ contractGroupId: gid, itemKey: customKey, done: false }))) && (await item(customKey)).done);
check("org B's closed day doesn't touch A", ok(await act(() => actions.addClosedDayAction({ date: "2027-01-07", name: "B only" }))) && (await item("deed_notary")).bizDaysLeft === before);
loginAs(A);
check("cancelled deal is read-only", !ok(await act(() => actions.toggleDealItemAction({ contractGroupId: seeded.cancelledId, itemKey: "res_form", done: true }))));
const [audit] = await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action like 'dev.deal_room.%'`;
check("writes are audited", audit.n >= 8, String(audit.n));

await done();
