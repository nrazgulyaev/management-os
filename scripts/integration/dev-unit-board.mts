// Dev OS unit board + offer links on a THROWAWAY local Postgres (after
// drizzle/0207_unit_board_offers.sql is applied): status derivation, bulk
// release/hold, offer creation guards, public offer page state + view count,
// revoke, and org B attacking org A's units/offers/schemes.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/dev-unit-board.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const A = await makeOrg("BoardA", "developer");
const B = await makeOrg("BoardB", "developer");

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"ub" + tag}, 'Board Project', 'Uluwatu') returning id`;
  const [pb] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"ubb" + tag}, 'Other Project', 'Canggu') returning id`;
  const mk = async (projectId: string, code: string, price: number | null) => {
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms) values (${projectId}, ${code.toLowerCase() + tag}, ${code}, ${"Villa " + code}, ${randomUUID()}, 'ready', 3) returning id`;
    await tx`insert into unit_development_meta (villa_id, construction_progress_percent) values (${v.id}, 40)`;
    if (price) await tx`insert into unit_price_snapshots (villa_id, price_usd_minor, price_idr_minor, fx_rate_usd_to_idr, price_basis, triggered_by) values (${v.id}, ${price}, ${price * 16000}, 16000, 'manual_override', 'manual')`;
    return v.id as string;
  };
  const v1 = await mk(p.id, "U1", 35_000_000);
  const v2 = await mk(p.id, "U2", 36_000_000);
  const v3 = await mk(p.id, "U3", 37_000_000);
  const v4 = await mk(p.id, "U4", null); // unpriced
  const vb = await mk(pb.id, "B1", 20_000_000);
  const [s] = await tx`insert into sales_schemes (organization_id, project_id, name) values (${A.orgId}, ${p.id}, 'Standard 30/40/30') returning id`;
  await tx`insert into sales_scheme_milestones (sales_scheme_id, sequence, name, trigger_type, trigger_value, collection_percent) values
           (${s.id}, 1, 'Deposit', 'on_signing', null, 30), (${s.id}, 2, 'Structure', 'construction_progress_pct', 50, 40), (${s.id}, 3, 'Handover', 'on_handover', null, 30)`;
  const [s2] = await tx`insert into sales_schemes (organization_id, project_id, name) values (${A.orgId}, null, 'Cash 100%') returning id`;
  await tx`insert into sales_scheme_milestones (sales_scheme_id, sequence, name, trigger_type, collection_percent) values (${s2.id}, 1, 'Full payment', 'on_signing', 100)`;
  const [sb] = await tx`insert into sales_schemes (organization_id, project_id, name) values (${B.orgId}, null, 'B plan') returning id`;
  const [c] = await tx`insert into contacts (full_name, organization_id) values ('Buyer Reserve', ${A.orgId}) returning id`;
  return { projectId: p.id as string, v1, v2, v3, v4, vb, s: s.id as string, s2: s2.id as string, sb: sb.id as string, contact: c.id as string };
});

const board = await import("../../src/lib/development/server/sales/unit-board");
const actions = await import("../../src/lib/development/server/sales/unit-board-actions");
const statusOf = async (id: string) => (await board.getUnitBoard(A.orgId, seeded.projectId)).find((u) => u.id === id)?.status;
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;

// ---- board basics ----
const units = await board.getUnitBoard(A.orgId, seeded.projectId);
check("board lists only A's 4 units", units.length === 4 && !units.some((u) => u.id === seeded.vb));
check("all start available, priced from latest snapshot", units.every((u) => u.status === "available") && units.find((u) => u.id === seeded.v1)?.priceUsdMinor === 35_000_000);

// ---- reservation drives status ----
await sql`insert into reservations (contact_id, villa_id, project_id, reservation_fee_usd_minor, reservation_fee_idr_minor, fx_rate_at_reservation, payment_method, price_locked_usd_minor, status)
          values (${seeded.contact}, ${seeded.v3}, ${seeded.projectId}, 500000, 8000000000, 16000, 'bank_transfer', 37000000, 'active')`;
check("active reservation → reserved + buyer shown", (await statusOf(seeded.v3)) === "reserved" && (await board.getUnitBoard(A.orgId, seeded.projectId)).find((u) => u.id === seeded.v3)?.buyerName === "Buyer Reserve");

// ---- bulk controls ----
loginAs(A);
const hold = await act(() => actions.holdUnitsAction({ villaIds: [seeded.v2], days: 7, note: "Mr. Lee visiting" }));
check("hold → on_hold", ok(hold) && (await statusOf(seeded.v2)) === "on_hold", JSON.stringify(hold.result ?? hold.error));
const holdReserved = await act(() => actions.holdUnitsAction({ villaIds: [seeded.v3], days: 7 }));
check("hold on a reserved unit is refused (single availability model) and it stays reserved", !ok(holdReserved) && (await statusOf(seeded.v3)) === "reserved", JSON.stringify(holdReserved.result));
const unrel = await act(() => actions.setUnitsReleaseAction({ villaIds: [seeded.v4], releaseStatus: "not_released" }));
check("not released", ok(unrel) && (await statusOf(seeded.v4)) === "not_released");
const clear = await act(() => actions.holdUnitsAction({ villaIds: [seeded.v2], days: 0 }));
check("clear hold → available", ok(clear) && (await statusOf(seeded.v2)) === "available");
const mixed = await act(() => actions.setUnitsReleaseAction({ villaIds: [seeded.v1, seeded.vb], releaseStatus: "not_released" }));
check("batch containing another org's unit is refused entirely", !ok(mixed) && (await statusOf(seeded.v1)) === "available");

loginAs(B);
const bHold = await act(() => actions.holdUnitsAction({ villaIds: [seeded.v1], days: 7 }));
check("org B cannot hold org A's unit", !ok(bHold) && (await statusOf(seeded.v1)) === "available");

// ---- offers ----
loginAs(A);
const offer = await act(() => actions.createOfferAction({ villaId: seeded.v1, schemeIds: [seeded.s, seeded.s2], buyerName: "Anna", note: "Sunset view", validDays: 7 }));
const token = (offer.result as { token?: string })?.token;
check("create offer for available unit", ok(offer) && !!token, JSON.stringify(offer.result ?? offer.error));
check("offer on reserved unit refused", !ok(await act(() => actions.createOfferAction({ villaId: seeded.v3, schemeIds: [seeded.s], validDays: 7 }))));
check("offer on not-released unit refused", !ok(await act(() => actions.createOfferAction({ villaId: seeded.v4, schemeIds: [seeded.s], validDays: 7 }))));
await act(() => actions.setUnitsReleaseAction({ villaIds: [seeded.v4], releaseStatus: "released" }));
const unpriced = await act(() => actions.createOfferAction({ villaId: seeded.v4, schemeIds: [seeded.s], validDays: 7 }));
check("offer on unpriced unit refused with a clear message", !ok(unpriced) && JSON.stringify(unpriced.result).includes("price"));
check("another org's scheme refused", !ok(await act(() => actions.createOfferAction({ villaId: seeded.v2, schemeIds: [seeded.sb], validDays: 7 }))));
check("odd validity refused", !ok(await act(() => actions.createOfferAction({ villaId: seeded.v2, schemeIds: [seeded.s], validDays: 5 }))));

// ---- public page ----
const pub = await board.getPublicOffer(token!);
check("public offer active with locked price", pub?.state === "active" && pub.priceUsdMinor === 35_000_000 && pub.buyerName === "Anna");
check("public offer carries both plans in chosen order with milestones", pub?.schemes.map((s) => s.name).join("|") === "Standard 30/40/30|Cash 100%" && pub.schemes[0].milestones.length === 3);
await new Promise((r) => setTimeout(r, 100));
const [views] = await sql`select view_count from sales_offers where token = ${token!}`;
check("view counted", views.view_count === 1, String(views.view_count));
check("bad token → null", (await board.getPublicOffer("not-a-real-token-xxxxxxxxxxxx")) === null);
const listed = await board.listOffers(A.orgId);
check("A's offer list shows it; B's list doesn't", listed.some((o) => o.token === token) && !(await board.listOffers(B.orgId)).some((o) => o.token === token));

// ---- unit gets reserved after the offer was sent ----
await sql`insert into reservations (contact_id, villa_id, project_id, reservation_fee_usd_minor, reservation_fee_idr_minor, fx_rate_at_reservation, payment_method, price_locked_usd_minor, status, expires_at)
          values (${seeded.contact}, ${seeded.v1}, ${seeded.projectId}, 500000, 8000000000, 16000, 'bank_transfer', 35000000, 'pending_payment', now() + interval '3 days')`;
check("offer page says unavailable once reserved", (await board.getPublicOffer(token!))?.state === "unavailable");

// ---- revoke ----
const offerId = (offer.result as { offerId: string }).offerId;
loginAs(B);
check("org B cannot revoke A's offer", !ok(await act(() => actions.revokeOfferAction({ offerId }))));
loginAs(A);
check("A revokes", ok(await act(() => actions.revokeOfferAction({ offerId }))));
check("revoked offer page", (await board.getPublicOffer(token!))?.state === "revoked");

await done();
