// Dev OS inventory valuation (perpetual WAC) on a THROWAWAY local Postgres (after
// drizzle/0243_inventory_valuation.sql): recompute from legacy movements (idempotent, only the
// ledger changes), as-of-date report, project issued cost, negative stock flag, live movement +
// live PO receipt update the ledger, reconciliation, and org B attacking org A.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("ValA", "developer");
const B = await makeOrg("ValB", "developer");

const s = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [proj] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"val" + tag}, 'Val Villas', 'Uluwatu') returning id`;
  const [vend] = await tx`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${A.orgId}, ${"V" + tag}, 'Vendor', 'material_supplier') returning id`;
  const loc = async (code: string, type: string, project: string | null) =>
    (await tx`insert into dev_os_inventory_locations (organization_id, location_code, display_name, location_type, project_id) values (${A.orgId}, ${code + tag}, ${code}, ${type}, ${project}) returning id`)[0].id as string;
  const W = await loc("W", "warehouse", null);
  const W2 = await loc("W2", "warehouse", null);
  const S = await loc("S", "site", proj.id);
  const item = async (sku: string) =>
    (await tx`insert into dev_os_inventory_items (organization_id, sku, display_name, category, unit_of_measure) values (${A.orgId}, ${sku + tag}, ${sku}, 'cement', 'bag') returning id`)[0].id as string;
  const cem = await item("CEM");
  const sand = await item("SAND");
  const po = async (code: string, price: number, itemSku: string) => {
    const [p] = await tx`insert into material_purchase_orders (organization_id, po_code, project_id, vendor_id, order_date, total_amount_usd_minor, total_amount_currency, total_amount_original_minor, fx_rate_at_order, status)
      values (${A.orgId}, ${code + tag}, ${proj.id}, ${vend.id}, '2026-01-01', ${price * 100}, 'IDR', ${price * 100 * 16000}, 16000, 'ordered') returning id`;
    await tx`insert into material_po_lines (organization_id, po_id, line_number, material_name, unit_of_measure, quantity_ordered, unit_price_usd_minor, unit_price_original_minor)
      values (${A.orgId}, ${p.id}, 1, ${itemSku}, 'bag', 100, ${price}, ${price * 16000})`;
    return p.id as string;
  };
  const po1 = await po("PO1", 1000, "CEM" + tag);
  const po2 = await po("PO2", 1400, "CEM" + tag);
  const po3 = await po("PO3", 2000, "CEM" + tag);
  const u = A.userId;
  let n = 0;
  const mv = (itemId: string, type: string, qty: number, from: string | null, to: string | null, date: string, extra: { po?: string; proj?: string } = {}) =>
    tx`insert into dev_os_inventory_movements (organization_id, movement_code, item_id, quantity, movement_type, from_location_id, to_location_id, project_id, related_po_id, responsible_user_id, movement_date, reason, created_at)
       values (${A.orgId}, ${`LEG-${tag}-${++n}`}, ${itemId}, ${qty}, ${type}, ${from}, ${to}, ${extra.proj ?? null}, ${extra.po ?? null}, ${u}, ${date}, 'seed', now() - ${(100 - n) + " minutes"}::interval)`;
  await mv(cem, "received", 100, null, W, "2026-01-05", { po: po1 });
  await mv(cem, "received", 100, null, W, "2026-01-10", { po: po2 });
  await mv(cem, "issued_to_site", 50, W, S, "2026-01-15", { proj: proj.id });
  await mv(cem, "used", 10, S, null, "2026-01-20");
  await mv(cem, "transferred", 20, W, W2, "2026-01-22");
  await mv(cem, "adjusted", 5, W, null, "2026-01-25");
  // negative-stock item: used with nothing on hand
  await mv(sand, "used", 5, W, null, "2026-01-26");
  const bal = (itemId: string, l: string, q: number) =>
    tx`insert into dev_os_inventory_stock_balances (organization_id, item_id, location_id, quantity_on_hand) values (${A.orgId}, ${itemId}, ${l}, ${q})`;
  await bal(cem, W, 125); await bal(cem, S, 40); await bal(cem, W2, 20);
  return { proj: proj.id as string, W, W2, S, cem, sand, po3 };
});

const val = await import("../../src/lib/development/server/inventory/valuation");
const vact = await import("../../src/lib/development/server/inventory/valuation-actions");
const inv = await import("../../src/lib/development/server/inventory/inventory-actions");
const rcv = await import("../../src/lib/development/server/warehouse/warehouse-receipt-actions");

const counts = async () => ({
  mv: (await sql`select count(*)::int c from dev_os_inventory_movements where organization_id=${A.orgId}`)[0].c,
  bal: JSON.stringify(await sql`select item_id, location_id, quantity_on_hand::text from dev_os_inventory_stock_balances where organization_id=${A.orgId} order by item_id, location_id`),
  po: JSON.stringify(await sql`select id, status, total_amount_usd_minor::text from material_purchase_orders where organization_id=${A.orgId} order by id`),
  items: JSON.stringify(await sql`select id, average_cost_minor::text from dev_os_inventory_items where organization_id=${A.orgId} order by id`),
});
const ledgerSnap = async (org: string) =>
  JSON.stringify(await sql`select movement_id, leg, item_id, location_id, seq, qty_delta::text, cost_minor::text, qty_after::text, value_after_minor::text, cost_source, negative_stock, unpriced, project_id from dev_os_inventory_valuation_ledger where organization_id=${org} order by item_id, seq, leg`);

// ---- 1) recompute from legacy movements (as org A)
check("ledger empty before recompute", (await sql`select count(*)::int c from dev_os_inventory_valuation_ledger where organization_id=${A.orgId}`)[0].c === 0);
const before = await counts();
loginAs(A);
const r1 = await act(() => vact.recomputeInventoryValuationAction());
check("recompute ok", !!r1.result?.ok, r1.error ?? JSON.stringify(r1.result));
const snap1 = await ledgerSnap(A.orgId);
const r2 = await act(() => vact.recomputeInventoryValuationAction());
check("recompute twice ok", !!r2.result?.ok);
check("recompute idempotent (byte-identical ledger)", (await ledgerSnap(A.orgId)) === snap1);
const after = await counts();
check("existing tables untouched by recompute", JSON.stringify(before) === JSON.stringify(after));

// ---- 2) values
const today = new Date().toISOString().slice(0, 10);
const rep = await val.getValuationAsOf(A.orgId, "2026-12-31");
const find = (r: typeof rep, itemId: string, loc: string) => r.rows.find((x) => x.itemId === itemId && x.locationId === loc);
check("W qty/value", find(rep, s.cem, s.W)?.qty === "125.0000" && find(rep, s.cem, s.W)?.valueMinor === 150000n, JSON.stringify(find(rep, s.cem, s.W)));
check("S qty/value", find(rep, s.cem, s.S)?.valueMinor === 48000n);
check("W2 qty/value", find(rep, s.cem, s.W2)?.valueMinor === 24000n);
check("cement total 222000", rep.rows.filter((r) => r.itemId === s.cem).reduce((a, r) => a + r.valueMinor, 0n) === 222000n);
check("report total == sum of lines", rep.totalValueMinor === rep.rows.reduce((a, r) => a + r.valueMinor, 0n));
check("negative stock flagged not crashed", rep.negativeCount === 1 && !!find(rep, s.sand, s.W)?.negative && rep.unpricedCount >= 1);
const early = await val.getValuationAsOf(A.orgId, "2026-01-12");
check("as-of 2026-01-12: W 200 units / 240000", find(early, s.cem, s.W)?.qty === "200.0000" && find(early, s.cem, s.W)?.valueMinor === 240000n);
check("as-of before any movement is empty", (await val.getValuationAsOf(A.orgId, "2025-12-31")).rows.length === 0);
const proj = await val.getProjectIssuedCost(A.orgId);
check("project issued cost 60000, net 60000 (use from site not double counted)", proj.length === 1 && proj[0].issuedMinor === 60000n && proj[0].usedDirectMinor === 0n && proj[0].netMinor === 60000n, JSON.stringify(proj, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
const mc = await val.getMovementCostReport(A.orgId, { itemId: s.cem });
check("movement cost report has 8 legs for cement", mc.length === 8, String(mc.length));
const rec = await val.reconcileValuation(A.orgId);
check("reconcile ok (ledger Σ == Σ in − Σ out; total == lines)", rec.ok && rec.totalLedgerMinor === rec.totalLinesMinor, JSON.stringify(rec, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
check("ledger qty equals stock balances for cement", rec.qtyDrift.every((d) => d.itemId !== s.cem));

// ---- 3) live movement + live PO receipt
const live = await act(() => inv.recordInventoryMovement({ itemId: s.cem, movementType: "used", quantity: 5, fromLocationId: s.W2, reason: "live test" }));
check("live issue ok", !!live.result, live.error);
const l1 = await sql`select cost_minor::text c, cost_source from dev_os_inventory_valuation_ledger where organization_id=${A.orgId} and movement_id=${live.result?.id ?? randomUUID()}`;
check("live movement written to ledger at WAC (5 × 1200 = 6000)", l1.length === 1 && l1[0].c === "-6000" && l1[0].cost_source === "wac", JSON.stringify(l1));
const poLine = (await sql`select id from material_po_lines where po_id=${s.po3}`)[0].id as string;
const rc = await act(() => rcv.receivePurchaseOrder({ poId: s.po3, locationId: s.W, lines: [{ lineId: poLine, receivedQty: 10, qcStatus: "pass" }] }));
check("live PO receipt ok", !!rc.result && rc.result.movementsWritten === 1, rc.error);
const rep2 = await val.getValuationAsOf(A.orgId, "2099-01-01");
check("receipt valued at PO line USD price (10 × 2000 = 20000 added to W)", find(rep2, s.cem, s.W)?.valueMinor === 170000n && find(rep2, s.cem, s.W)?.qty === "135.0000", JSON.stringify(find(rep2, s.cem, s.W)));
const rec2 = await val.reconcileValuation(A.orgId);
check("reconcile ok after live writes", rec2.ok && rec2.qtyDrift.every((d) => d.itemId !== s.cem), JSON.stringify(rec2.qtyDrift));
const snapLive = await ledgerSnap(A.orgId);
await act(() => vact.recomputeInventoryValuationAction());
check("full recompute reproduces the live-maintained ledger", (await ledgerSnap(A.orgId)) === snapLive);

// ---- 4) org B attacks org A
loginAs(B);
const aSnap = await ledgerSnap(A.orgId);
const bRecompute = await act(() => vact.recomputeInventoryValuationAction());
check("org B recompute only touches B (0 items)", !!bRecompute.result?.ok && bRecompute.result.items === 0);
check("org A ledger unchanged after B recompute", (await ledgerSnap(A.orgId)) === aSnap);
const bRev = await val.revalueItem((await import("../../src/lib/db/client")).requireDb(), B.orgId, s.cem);
check("B revalue of A's item id is a no-op", bRev.rows === 0 && (await ledgerSnap(A.orgId)) === aSnap);
const bRep = await val.getValuationAsOf(B.orgId, "2099-01-01");
check("B valuation report empty (no A leakage)", bRep.rows.length === 0 && bRep.totalValueMinor === 0n);
check("B movement report cannot read A item", (await val.getMovementCostReport(B.orgId, { itemId: s.cem })).length === 0);
check("B project cost empty", (await val.getProjectIssuedCost(B.orgId)).length === 0);
const bMove = await act(() => inv.recordInventoryMovement({ itemId: s.cem, movementType: "used", quantity: 1, fromLocationId: s.W, reason: "attack" }));
const aAfterAttack = await ledgerSnap(A.orgId);
check("B cannot move A's stock (and A ledger unchanged)", !!bMove.error && aAfterAttack === aSnap, bMove.error ?? "");

await sql.end();
done();
