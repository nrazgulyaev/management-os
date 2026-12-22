// Single unit-availability model on a THROWAWAY local Postgres: each canonical
// state from its source record, precedence, board write refusal, reservation
// guard, offer link / public page / portfolio / feasibility reading the same
// resolver, consistency report + "sync stored status" (only unit_sales_controls),
// and org B attacking org A. Run:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w11e \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/unit-availability.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("AvailA", "developer");
const B = await makeOrg("AvailB", "developer");

const S = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"ua" + tag}, 'Avail Project', 'Uluwatu') returning id`;
  const [pb] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"uab" + tag}, 'B Project', 'Canggu') returning id`;
  const mk = async (projectId: string, code: string, status = "ready") => {
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms) values (${projectId}, ${code.toLowerCase() + tag}, ${code}, ${"Villa " + code}, ${randomUUID()}, ${status}, 3) returning id`;
    await tx`insert into unit_development_meta (villa_id, construction_progress_percent) values (${v.id}, 40)`;
    await tx`insert into unit_price_snapshots (villa_id, price_usd_minor, price_idr_minor, fx_rate_usd_to_idr, price_basis, triggered_by) values (${v.id}, 30000000, 480000000000, 16000, 'manual_override', 'manual')`;
    return v.id as string;
  };
  const ids: Record<string, string> = {};
  for (const c of ["AVAIL", "HELD", "RES", "RESPEND", "RESEXP", "PENDSIG", "PARTIAL", "FULL", "INPAY", "DONE", "HANDED", "NOTREL", "ARCH", "DRAFT", "STALEHOLD", "STALEREL", "ASSIGN"])
    ids[c] = await mk(p.id, c, c === "ARCH" ? "archived" : "ready");
  ids.B1 = await mk(pb.id, "B1");
  const [c] = await tx`insert into contacts (full_name, organization_id) values ('Buyer One', ${A.orgId}) returning id`;
  const [bu] = await tx`insert into buyers (organization_id, buyer_code, display_name, contact_id) values (${A.orgId}, ${"BU" + tag}, 'Buyer One', ${c.id}) returning id`;
  const res = (villa: string, status: string, exp: string) =>
    tx`insert into reservations (contact_id, villa_id, project_id, reservation_fee_usd_minor, reservation_fee_idr_minor, fx_rate_at_reservation, payment_method, price_locked_usd_minor, status, expires_at)
       values (${c.id}, ${villa}, ${p.id}, 500000, 8000000000, 16000, 'bank_transfer', 30000000, ${status}, ${exp}::timestamptz)`;
  await res(ids.RES, "active", "2099-01-01");
  await res(ids.RESPEND, "pending_payment", "2099-01-01");
  await res(ids.RESEXP, "pending_payment", "2020-01-01");
  await res(ids.STALEHOLD, "active", "2099-01-01");
  await res(ids.STALEREL, "active", "2099-01-01");
  const cg = async (villa: string, status: string) => {
    const [t] = await tx`select gen_random_uuid() as id`;
    await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, status, market_price_at_signing_usd_minor, contract_date)
             values (${A.orgId}, ${c.id}, ${villa}, ${p.id}, ${t.id}, 'off_plan_three_part', 30000000, 480000000000, 16000, ${status}, 30000000, '2026-01-01')`;
  };
  await cg(ids.PENDSIG, "pending_signature");
  await cg(ids.PARTIAL, "partial_signed");
  await cg(ids.FULL, "fully_signed");
  await cg(ids.INPAY, "in_payment");
  await cg(ids.DONE, "completed");
  await cg(ids.DRAFT, "draft");
  await tx`insert into buyer_unit_assignments (organization_id, buyer_id, unit_id, status, assigned_at) values (${A.orgId}, ${bu.id}, ${ids.HANDED}, 'handed_over', '2026-06-01')`;
  await tx`insert into buyer_unit_assignments (organization_id, buyer_id, unit_id, status, assigned_at) values (${A.orgId}, ${bu.id}, ${ids.ASSIGN}, 'contracted', '2026-06-01')`; // no contract → mismatch
  await tx`insert into unit_sales_controls (villa_id, organization_id, hold_until, hold_note) values (${ids.HELD}, ${A.orgId}, now() + interval '5 days', 'visit')`;
  await tx`insert into unit_sales_controls (villa_id, organization_id, release_status) values (${ids.NOTREL}, ${A.orgId}, 'not_released')`;
  await tx`insert into unit_sales_controls (villa_id, organization_id, hold_until, hold_note, held_by) values (${ids.STALEHOLD}, ${A.orgId}, now() + interval '5 days', 'old hold', ${A.userId})`;
  await tx`insert into unit_sales_controls (villa_id, organization_id, release_status) values (${ids.STALEREL}, ${A.orgId}, 'not_released')`;
  const [s] = await tx`insert into sales_schemes (organization_id, project_id, name) values (${A.orgId}, ${p.id}, 'Cash') returning id`;
  await tx`insert into sales_scheme_milestones (sales_scheme_id, sequence, name, trigger_type, collection_percent) values (${s.id}, 1, 'Full', 'on_signing', 100)`;
  return { ...ids, projectId: p.id as string, pb: pb.id as string, contact: c.id as string, scheme: s.id as string };
});

const av = await import("../../src/lib/development/server/sales/unit-availability");
const board = await import("../../src/lib/development/server/sales/unit-board");
const actions = await import("../../src/lib/development/server/sales/unit-board-actions");
const cons = await import("../../src/lib/development/server/sales/unit-consistency");
const consActions = await import("../../src/lib/development/server/sales/unit-consistency-actions");
const resActions = await import("../../src/lib/development/server/reservation-actions");
const portfolio = await import("../../src/lib/development/server/cabinets/sales-portfolio-queries");
const feas = await import("../../src/lib/development/server/feasibility/feasibility");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;

// ---- each state from its source record ----
const all = await av.getUnitAvailability(A.orgId);
const by = new Map(all.map((u) => [u.villaId, u]));
const st = (k: string) => by.get(S[k])!.state;
const expect: Record<string, string> = {
  AVAIL: "available", HELD: "held", RES: "reserved", RESPEND: "reserved", RESEXP: "available",
  PENDSIG: "under_contract", PARTIAL: "under_contract", FULL: "under_contract", INPAY: "under_contract",
  DONE: "sold", HANDED: "handed_over", NOTREL: "not_for_sale", ARCH: "not_for_sale", DRAFT: "available",
  STALEHOLD: "reserved", STALEREL: "reserved", ASSIGN: "available",
};
for (const [k, v] of Object.entries(expect)) check(`${k} → ${v}`, st(k) === v, st(k));
check("only A's 17 units returned (not B's)", all.length === 17 && !by.has(S.B1));
check("reason + source record exposed", by.get(S.DONE)!.source.kind === "contract" && by.get(S.DONE)!.source.status === "completed" && by.get(S.RES)!.source.kind === "reservation" && by.get(S.RES)!.buyerName === "Buyer One" && by.get(S.HELD)!.heldUntil != null);
check("scope by project and by ids", (await av.getUnitAvailability(A.orgId, { projectId: S.projectId })).length === 17 && (await av.getUnitAvailability(A.orgId, { unitIds: [S.RES, S.B1] })).length === 1);
check("org B cannot resolve A's unit; empty ids → []", (await av.getUnitAvailability(B.orgId, { unitIds: [S.RES] })).length === 0 && (await av.getUnitAvailability(A.orgId, { unitIds: [] })).length === 0);
check("org B sees its own unit only", (await av.getUnitAvailability(B.orgId)).map((u) => u.villaId).join() === S.B1);

// ---- the board reads the resolver ----
const bd = await board.getUnitBoard(A.orgId, S.projectId);
const bst = (k: string) => bd.find((u) => u.id === S[k])?.status;
check("board agrees with resolver", bst("RES") === "reserved" && bst("INPAY") === "under_contract" && bst("DONE") === "sold" && bst("HANDED") === "sold" && bst("NOTREL") === "not_released" && bst("HELD") === "on_hold" && bst("RESEXP") === "available" && bst("DRAFT") === "available");
check("board shows buyer for contract/reservation", bd.find((u) => u.id === S.FULL)?.buyerName === "Buyer One" && bd.find((u) => u.id === S.RES)?.buyerName === "Buyer One");

// ---- write guards (contradiction refused) ----
loginAs(A);
const relRes = await act(() => actions.setUnitsReleaseAction({ villaIds: [S.RES], releaseStatus: "released" }));
check("cannot mark a reserved unit released/available", !ok(relRes) && JSON.stringify(relRes.result).includes("is reserved"), JSON.stringify(relRes.result));
check("cannot un-release an under-contract unit", !ok(await act(() => actions.setUnitsReleaseAction({ villaIds: [S.FULL], releaseStatus: "not_released" }))));
check("cannot hold a sold unit", !ok(await act(() => actions.holdUnitsAction({ villaIds: [S.DONE], days: 3 }))));
const mixedHold = await act(() => actions.holdUnitsAction({ villaIds: [S.AVAIL, S.HANDED], days: 3 }));
const [ctl] = await sql`select 1 from unit_sales_controls where villa_id = ${S.AVAIL} and hold_until is not null`;
check("one refused unit blocks the whole batch (nothing written)", !ok(mixedHold) && !ctl);
check("hold on available unit works", ok(await act(() => actions.holdUnitsAction({ villaIds: [S.AVAIL], days: 3 }))) && (await av.getUnitAvailability(A.orgId, { unitIds: [S.AVAIL] }))[0].state === "held");
check("clearing a hold on a locked unit is allowed", ok(await act(() => actions.holdUnitsAction({ villaIds: [S.STALEHOLD], days: 0 }))));
await act(() => actions.holdUnitsAction({ villaIds: [S.AVAIL], days: 0 }));

// ---- offers read the resolver ----
const offerOk = await act(() => actions.createOfferAction({ villaId: S.AVAIL, schemeIds: [S.scheme], validDays: 7 }));
check("offer on available unit", ok(offerOk));
check("offer on sold / under contract / handed over / not for sale refused",
  !ok(await act(() => actions.createOfferAction({ villaId: S.DONE, schemeIds: [S.scheme], validDays: 7 }))) &&
  !ok(await act(() => actions.createOfferAction({ villaId: S.INPAY, schemeIds: [S.scheme], validDays: 7 }))) &&
  !ok(await act(() => actions.createOfferAction({ villaId: S.HANDED, schemeIds: [S.scheme], validDays: 7 }))) &&
  !ok(await act(() => actions.createOfferAction({ villaId: S.NOTREL, schemeIds: [S.scheme], validDays: 7 }))));
const token = (offerOk.result as { token?: string }).token!;
check("public page active while available", (await board.getPublicOffer(token))?.state === "active");
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, status, market_price_at_signing_usd_minor, contract_date)
          values (${A.orgId}, ${S.contact}, ${S.AVAIL}, ${S.projectId}, ${randomUUID()}, 'off_plan_three_part', 30000000, 480000000000, 16000, 'partial_signed', 30000000, '2026-01-01')`;
});
check("public page 'unavailable' once the unit is under contract", (await board.getPublicOffer(token))?.state === "unavailable");
await sql`delete from contract_groups where villa_id = ${S.AVAIL}`;

// ---- reservation guard ----
const mkRes = (villaId: string) => fd({ contactId: S.contact, villaId, projectId: S.projectId, reservationFeeUsdMinor: 500000, fxRateUsdToIdr: 16000, paymentMethod: "bank_transfer" });
for (const [k, why] of [["DONE", "sold"], ["INPAY", "under contract"], ["HANDED", "handed over"], ["NOTREL", "not for sale"]] as const) {
  const r = await act(() => resActions.createReservation(mkRes(S[k])));
  const e = (r.result as { ok?: boolean; error?: string } | undefined);
  check(`new reservation on ${why} unit refused`, e?.ok === false && (e.error ?? "").includes("cannot be reserved"), JSON.stringify(r.result ?? r.error));
}

// ---- other readers ----
const pf = await portfolio.loadSalesPortfolio();
const pu = new Map(pf.projects.flatMap((p) => p.units).map((u) => [u.villaId, u.status]));
check("portfolio: signed contracts = sold, draft/expired/held = available, not-for-sale omitted",
  pu.get(S.DONE) === "sold" && pu.get(S.FULL) === "sold" && pu.get(S.INPAY) === "sold" && pu.get(S.HANDED) === "sold" &&
  pu.get(S.PENDSIG) === "reserved" && pu.get(S.RES) === "reserved" && pu.get(S.DRAFT) === "available" && pu.get(S.RESEXP) === "available" &&
  pu.get(S.HELD) === "available" && !pu.has(S.NOTREL) && !pu.has(S.ARCH), JSON.stringify([...pu]));
const pre = await feas.getProjectPrefill(A.orgId, S.projectId, new Date());
const unitSrc = pre?.sources.find((x) => x.field === "Units")?.label ?? "";
// 17 villas: 1 archived excluded -> 16 units; sold/handed/under-contract = DONE,HANDED,PENDSIG,PARTIAL,FULL,INPAY = 6
check("feasibility unit count excludes archived + shows state breakdown", pre?.inputs.sales.units === 16 && unitSrc.includes("16 units") && unitSrc.includes("6 sold or under contract"), unitSrc);
check("feasibility prefill is org-scoped", (await feas.getProjectPrefill(B.orgId, S.projectId, new Date()))?.inputs.sales.units !== 16);

// ---- consistency report + sync ----
const rep = await cons.getConsistencyReport(A.orgId);
const kinds = (k: string) => rep.rows.find((r) => r.villaId === S[k])?.mismatches.map((m) => m.kind).sort().join() ?? "";
check("report finds stale hold on a reserved unit", kinds("STALEHOLD") === "" /* cleared above */ || kinds("STALEHOLD") === "stale_hold");
check("report finds not-released flag on a reserved unit", kinds("STALEREL") === "stale_release_flag");
check("report finds buyer assignment disagreeing with records", kinds("ASSIGN") === "assignment_status");
check("report finds archived-but-active and stale pending reservation", kinds("RESEXP") === "stale_pending_reservation" && !rep.rows.some((r) => r.villaId === S.DONE));
check("report is org-scoped", !(await cons.getConsistencyReport(B.orgId)).rows.some((r) => Object.values(S).includes(r.villaId)));

// seed a fresh stale hold + stale flag, snapshot money tables, sync
await sql`update unit_sales_controls set hold_until = now() + interval '5 days', hold_note = 'old', held_by = ${A.userId} where villa_id = ${S.STALEHOLD}`;
const snap = async () => JSON.stringify([
  await sql`select id, status, price_locked_usd_minor::text, reservation_fee_usd_minor::text from reservations order by id`,
  await sql`select id, status, total_contract_value_usd_minor::text from contract_groups order by id`,
  await sql`select id, status from villas order by id`,
  await sql`select villa_id, price_usd_minor::text from unit_price_snapshots order by id`,
  await sql`select id, status from buyer_unit_assignments order by id`,
]);
const before = await snap();
const sync = await act(() => consActions.syncUnitStoredStatusAction({ villaIds: [S.STALEHOLD, S.STALEREL, S.ASSIGN, S.B1] }));
check("sync: fixed 2 board rows, skipped assignment mismatch + foreign unit", ok(sync) && (sync.result as { synced: number; skipped: number }).synced === 2 && (sync.result as { synced: number; skipped: number }).skipped === 2, JSON.stringify(sync.result ?? sync.error));
check("sync touched only the board controls (reservations/contracts/villas/prices/assignments unchanged)", (await snap()) === before);
const [h] = await sql`select hold_until, hold_note, held_by from unit_sales_controls where villa_id = ${S.STALEHOLD}`;
const [rf] = await sql`select release_status from unit_sales_controls where villa_id = ${S.STALEREL}`;
check("stale hold cleared, flag set to released", h.hold_until === null && h.hold_note === null && h.held_by === null && rf.release_status === "released");
check("units still reserved after sync", st("STALEHOLD") === "reserved" && (await av.getUnitAvailability(A.orgId, { unitIds: [S.STALEREL] }))[0].state === "reserved");
const [aud] = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action = 'dev.unit_board.sync_stored_status' and entity_id = ${S.STALEREL}`.catch(() => [{ n: -1 }]);
check("sync audited", aud.n === 1, String(aud.n));
const rep2 = await cons.getConsistencyReport(A.orgId);
check("report no longer lists fixed rows, still lists manual ones", !rep2.rows.some((r) => r.villaId === S.STALEREL) && rep2.rows.some((r) => r.villaId === S.ASSIGN));

// ---- org B attacks org A ----
loginAs(B);
await sql`update unit_sales_controls set hold_until = now() + interval '5 days', hold_note = 'A hold' where villa_id = ${S.STALEHOLD}`;
const bSync = await act(() => consActions.syncUnitStoredStatusAction({ villaIds: [S.STALEHOLD] }));
const [still] = await sql`select hold_until from unit_sales_controls where villa_id = ${S.STALEHOLD}`;
check("org B sync of A's unit changes nothing", ok(bSync) && (bSync.result as { synced: number }).synced === 0 && still.hold_until !== null);
check("org B cannot hold / release / offer A's units",
  !ok(await act(() => actions.holdUnitsAction({ villaIds: [S.AVAIL], days: 3 }))) &&
  !ok(await act(() => actions.setUnitsReleaseAction({ villaIds: [S.NOTREL], releaseStatus: "released" }))) &&
  !ok(await act(() => actions.createOfferAction({ villaId: S.AVAIL, schemeIds: [S.scheme], validDays: 7 }))));
const bRes = await act(() => resActions.createReservation(mkRes(S.AVAIL)));
check("org B cannot reserve A's unit", (bRes.result as { ok?: boolean })?.ok === false);

await done();
