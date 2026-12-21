import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import {
  replayItem,
  parseQty,
  formatQty,
  wacPerUnit,
  type ValuationMovement,
} from "@/lib/development/inventory/valuation-pure";

/**
 * Inventory valuation (perpetual WAC, USD minor). Derived ledger in
 * dev_os_inventory_valuation_ledger — rebuilt per item by replaying that item's movements.
 * Every function takes an explicit organizationId resolved by the caller (requireOrgId in
 * pages/actions); every SQL statement filters by it. NEVER posts to budgets or the GL.
 *
 * FX: receipts take the PO line's USD snapshot (unit_price_usd_minor, converted at the PO's
 * own fx_rate_at_order), so no re-conversion happens here and valuation does not drift with
 * later FX moves. Receipts without a PO price are valued at the current WAC or flagged unpriced.
 */

type Exec = { execute: (q: SQL) => PromiseLike<unknown> };

type MoveRow = {
  id: string;
  movement_type: string;
  quantity: string;
  from_location_id: string | null;
  to_location_id: string | null;
  project_id: string | null;
  unit_cost_minor: string | null;
};

const INSERT_CHUNK = 400;

/** Rebuilds the ledger rows of ONE item from its movements. Idempotent + deterministic. */
export async function revalueItem(
  x: Exec,
  organizationId: string,
  itemId: string,
): Promise<{ rows: number }> {
  const moves = rowsOf<MoveRow & { movement_date: string }>(
    await x.execute(sql`
      SELECT m.id, m.movement_type, m.quantity::text AS quantity,
             m.from_location_id, m.to_location_id, m.movement_date::text AS movement_date,
             CASE
               WHEN m.project_id IS NOT NULL THEN m.project_id
               WHEN m.movement_type = 'issued_to_site' THEN tl.project_id
               ELSE fl.project_id
             END AS project_id,
             CASE WHEN m.movement_type = 'received' THEN (
               SELECT l.unit_price_usd_minor::text FROM material_po_lines l
                WHERE l.po_id = m.related_po_id AND l.organization_id = m.organization_id
                  AND lower(l.material_name) = lower(i.sku)
                ORDER BY l.line_number LIMIT 1
             ) END AS unit_cost_minor
        FROM dev_os_inventory_movements m
        JOIN dev_os_inventory_items i ON i.id = m.item_id AND i.organization_id = m.organization_id
        LEFT JOIN dev_os_inventory_locations fl ON fl.id = m.from_location_id AND fl.organization_id = m.organization_id
        LEFT JOIN dev_os_inventory_locations tl ON tl.id = m.to_location_id AND tl.organization_id = m.organization_id
       WHERE m.organization_id = ${organizationId} AND m.item_id = ${itemId}
       ORDER BY m.movement_date, m.created_at, m.id`),
  );
  const dateById = new Map(moves.map((m) => [m.id, m.movement_date]));
  const input: ValuationMovement[] = moves.map((m) => ({
    id: m.id,
    type: m.movement_type,
    qty: parseQty(m.quantity),
    fromLocationId: m.from_location_id,
    toLocationId: m.to_location_id,
    projectId: m.project_id,
    unitCostMinor: m.unit_cost_minor == null ? null : BigInt(m.unit_cost_minor),
  }));
  const entries = replayItem(input);

  await x.execute(sql`DELETE FROM dev_os_inventory_valuation_ledger
                       WHERE organization_id = ${organizationId} AND item_id = ${itemId}`);
  for (let i = 0; i < entries.length; i += INSERT_CHUNK) {
    const chunk = entries.slice(i, i + INSERT_CHUNK);
    const values = chunk.map(
      (e) => sql`(${organizationId}, ${e.movementId}, ${e.leg}, ${itemId}, ${e.locationId},
        ${dateById.get(e.movementId)!}::date, ${e.movementType}, ${e.projectId}, ${e.seq},
        ${formatQty(e.qtyDelta)}::numeric, ${e.costMinor.toString()}::bigint,
        ${formatQty(e.qtyAfter)}::numeric, ${e.valueAfterMinor.toString()}::bigint,
        ${e.costSource}, ${e.negativeStock}, ${e.unpriced})`,
    );
    await x.execute(sql`INSERT INTO dev_os_inventory_valuation_ledger
      (organization_id, movement_id, leg, item_id, location_id, movement_date, movement_type,
       project_id, seq, qty_delta, cost_minor, qty_after, value_after_minor, cost_source,
       negative_stock, unpriced)
      VALUES ${sql.join(values, sql`, `)}`);
  }
  return { rows: entries.length };
}

/**
 * Live hook: call inside the stock-write transaction after movements are inserted.
 * Runs in a savepoint and swallows its own failure so valuation can never block stock ops
 * (a failed revalue is repaired by the next revalue or the org recompute).
 */
export async function revalueItemSafely(
  tx: Exec,
  organizationId: string,
  itemId: string,
): Promise<void> {
  try {
    const nested = (tx as { transaction?: (fn: (t: Exec) => Promise<void>) => Promise<void> })
      .transaction;
    if (typeof nested === "function") {
      await nested.call(tx, async (sp) => {
        await revalueItem(sp, organizationId, itemId);
      });
    } else {
      await revalueItem(tx, organizationId, itemId);
    }
  } catch (err) {
    console.error("[inventory-valuation] revalue failed (stock write kept):", err);
  }
}

/** One-off / repair: replays every item that has movements or ledger rows in the org. */
export async function recomputeOrgValuation(
  organizationId: string,
): Promise<{ items: number; rows: number }> {
  const db = requireDb();
  const items = rowsOf<{ item_id: string }>(
    await db.execute(sql`
      SELECT item_id FROM dev_os_inventory_movements WHERE organization_id = ${organizationId}
      UNION
      SELECT item_id FROM dev_os_inventory_valuation_ledger WHERE organization_id = ${organizationId}`),
  );
  let rows = 0;
  for (const it of items) {
    await db.transaction(async (tx) => {
      rows += (await revalueItem(tx, organizationId, it.item_id)).rows;
    });
  }
  return { items: items.length, rows };
}

export type ValuationRow = {
  itemId: string;
  sku: string;
  itemName: string;
  unit: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  locationType: string;
  qty: string;
  valueMinor: bigint;
  wacPerUnitMinor: number | null;
  negative: boolean;
  unpriced: boolean;
};

export type ValuationReport = {
  asOf: string;
  rows: ValuationRow[];
  totalValueMinor: bigint;
  negativeCount: number;
  unpricedCount: number;
};

/** Stock valuation as of a date (inclusive): last ledger row per item × location. */
export async function getValuationAsOf(
  organizationId: string,
  asOf: string,
): Promise<ValuationReport> {
  const db = requireDb();
  const rows = rowsOf<{
    item_id: string; sku: string; display_name: string; unit_of_measure: string;
    location_id: string; location_code: string; location_name: string; location_type: string;
    qty_after: string; value_after_minor: string; negative: boolean; unpriced: boolean;
  }>(
    await db.execute(sql`
      WITH last AS (
        SELECT DISTINCT ON (l.item_id, l.location_id) l.*
          FROM dev_os_inventory_valuation_ledger l
         WHERE l.organization_id = ${organizationId} AND l.movement_date <= ${asOf}::date
         ORDER BY l.item_id, l.location_id, l.seq DESC
      ), flags AS (
        SELECT item_id, location_id,
               bool_or(unpriced) AS unpriced
          FROM dev_os_inventory_valuation_ledger
         WHERE organization_id = ${organizationId} AND movement_date <= ${asOf}::date
         GROUP BY item_id, location_id
      )
      SELECT last.item_id, i.sku, i.display_name, i.unit_of_measure,
             last.location_id, loc.location_code, loc.display_name AS location_name,
             loc.location_type, last.qty_after::text AS qty_after,
             last.value_after_minor::text AS value_after_minor,
             (last.qty_after < 0) AS negative, flags.unpriced
        FROM last
        JOIN flags ON flags.item_id = last.item_id AND flags.location_id = last.location_id
        JOIN dev_os_inventory_items i ON i.id = last.item_id AND i.organization_id = ${organizationId}
        JOIN dev_os_inventory_locations loc ON loc.id = last.location_id AND loc.organization_id = ${organizationId}
       WHERE last.qty_after <> 0 OR last.value_after_minor <> 0
       ORDER BY i.sku, loc.location_code`),
  );
  const out: ValuationRow[] = rows.map((r) => {
    const qty = parseQty(r.qty_after);
    const value = BigInt(r.value_after_minor);
    return {
      itemId: r.item_id, sku: r.sku, itemName: r.display_name, unit: r.unit_of_measure,
      locationId: r.location_id, locationCode: r.location_code, locationName: r.location_name,
      locationType: r.location_type, qty: r.qty_after, valueMinor: value,
      wacPerUnitMinor: wacPerUnit(qty, value), negative: r.negative, unpriced: r.unpriced,
    };
  });
  return {
    asOf,
    rows: out,
    totalValueMinor: out.reduce((s, r) => s + r.valueMinor, 0n),
    negativeCount: out.filter((r) => r.negative).length,
    unpricedCount: out.filter((r) => r.unpriced).length,
  };
}

export type CostMovementRow = {
  movementId: string;
  code: string;
  date: string;
  type: string;
  sku: string;
  itemName: string;
  leg: string;
  locationCode: string;
  qtyDelta: string;
  costMinor: bigint;
  costSource: string;
  projectName: string | null;
  negative: boolean;
  unpriced: boolean;
};

/** Movement report with cost (one row per movement leg). */
export async function getMovementCostReport(
  organizationId: string,
  opts: { from?: string; to?: string; itemId?: string; limit?: number } = {},
): Promise<CostMovementRow[]> {
  const db = requireDb();
  const limit = Math.min(Math.max(opts.limit ?? 300, 1), 2000);
  const rows = rowsOf<{
    movement_id: string; movement_code: string; movement_date: string; movement_type: string;
    sku: string; display_name: string; leg: string; location_code: string; qty_delta: string;
    cost_minor: string; cost_source: string; project_name: string | null;
    negative_stock: boolean; unpriced: boolean;
  }>(
    await db.execute(sql`
      SELECT l.movement_id, m.movement_code, l.movement_date::text AS movement_date,
             l.movement_type, i.sku, i.display_name, l.leg, loc.location_code,
             l.qty_delta::text AS qty_delta, l.cost_minor::text AS cost_minor, l.cost_source,
             p.name AS project_name, l.negative_stock, l.unpriced
        FROM dev_os_inventory_valuation_ledger l
        JOIN dev_os_inventory_movements m ON m.id = l.movement_id AND m.organization_id = ${organizationId}
        JOIN dev_os_inventory_items i ON i.id = l.item_id AND i.organization_id = ${organizationId}
        JOIN dev_os_inventory_locations loc ON loc.id = l.location_id AND loc.organization_id = ${organizationId}
        LEFT JOIN projects p ON p.id = l.project_id AND p.organization_id = ${organizationId}
       WHERE l.organization_id = ${organizationId}
         AND (${opts.from ?? null}::date IS NULL OR l.movement_date >= ${opts.from ?? null}::date)
         AND (${opts.to ?? null}::date IS NULL OR l.movement_date <= ${opts.to ?? null}::date)
         AND (${opts.itemId ?? null}::uuid IS NULL OR l.item_id = ${opts.itemId ?? null}::uuid)
       ORDER BY l.movement_date DESC, l.seq DESC, l.leg
       LIMIT ${limit}`),
  );
  return rows.map((r) => ({
    movementId: r.movement_id, code: r.movement_code, date: r.movement_date,
    type: r.movement_type, sku: r.sku, itemName: r.display_name, leg: r.leg,
    locationCode: r.location_code, qtyDelta: r.qty_delta, costMinor: BigInt(r.cost_minor),
    costSource: r.cost_source, projectName: r.project_name,
    negative: r.negative_stock, unpriced: r.unpriced,
  }));
}

export type ProjectIssuedCostRow = {
  projectId: string;
  projectName: string;
  issuedMinor: bigint;
  usedDirectMinor: bigint;
  returnedMinor: bigint;
  netMinor: bigint;
};

/**
 * Cost of stock issued to each project (visibility only).
 * net = issued_to_site + used straight from a non-project location − returned from the project's
 * site. "used" out of a project's own site location is NOT added again (already counted at issue).
 */
export async function getProjectIssuedCost(
  organizationId: string,
  opts: { from?: string; to?: string } = {},
): Promise<ProjectIssuedCostRow[]> {
  const db = requireDb();
  const rows = rowsOf<{
    project_id: string; name: string; issued: string; used_direct: string; returned: string;
  }>(
    await db.execute(sql`
      SELECT l.project_id, p.name,
        COALESCE(SUM(-l.cost_minor) FILTER (WHERE l.movement_type = 'issued_to_site' AND l.leg = 'out'), 0)::text AS issued,
        COALESCE(SUM(-l.cost_minor) FILTER (WHERE l.movement_type = 'used' AND l.leg = 'out' AND loc.project_id IS NULL), 0)::text AS used_direct,
        COALESCE(SUM(-l.cost_minor) FILTER (WHERE l.movement_type = 'returned' AND l.leg = 'out'), 0)::text AS returned
        FROM dev_os_inventory_valuation_ledger l
        JOIN projects p ON p.id = l.project_id AND p.organization_id = ${organizationId}
        JOIN dev_os_inventory_locations loc ON loc.id = l.location_id AND loc.organization_id = ${organizationId}
       WHERE l.organization_id = ${organizationId} AND l.project_id IS NOT NULL
         AND (${opts.from ?? null}::date IS NULL OR l.movement_date >= ${opts.from ?? null}::date)
         AND (${opts.to ?? null}::date IS NULL OR l.movement_date <= ${opts.to ?? null}::date)
       GROUP BY l.project_id, p.name
       ORDER BY p.name`),
  );
  return rows
    .map((r) => {
      const issued = BigInt(r.issued), used = BigInt(r.used_direct), ret = BigInt(r.returned);
      return {
        projectId: r.project_id, projectName: r.name, issuedMinor: issued,
        usedDirectMinor: used, returnedMinor: ret, netMinor: issued + used - ret,
      };
    })
    .filter((r) => r.issuedMinor !== 0n || r.usedDirectMinor !== 0n || r.returnedMinor !== 0n);
}

export type ReconciliationReport = {
  ok: boolean;
  /** Per item: ledger value vs Σ(value entering the company) − Σ(value leaving it). */
  valueMismatches: Array<{ itemId: string; ledgerMinor: bigint; flowMinor: bigint }>;
  /** Per item × location: ledger qty vs stock-balance on-hand (informational drift). */
  qtyDrift: Array<{ itemId: string; locationId: string; ledgerQty: string; balanceQty: string }>;
  totalLedgerMinor: bigint;
  totalLinesMinor: bigint;
};

export async function reconcileValuation(organizationId: string): Promise<ReconciliationReport> {
  const db = requireDb();
  const val = rowsOf<{ item_id: string; ledger: string; flow: string }>(
    await db.execute(sql`
      SELECT item_id, SUM(cost_minor)::text AS ledger,
             (COALESCE(SUM(cost_minor) FILTER (WHERE movement_type IN ('received','adjusted') AND leg = 'in'), 0)
            + COALESCE(SUM(cost_minor) FILTER (WHERE movement_type IN ('used','damaged','lost','written_off','adjusted') AND leg = 'out'), 0))::text AS flow
        FROM dev_os_inventory_valuation_ledger
       WHERE organization_id = ${organizationId}
       GROUP BY item_id`),
  );
  const valueMismatches = val
    .filter((r) => r.ledger !== r.flow)
    .map((r) => ({ itemId: r.item_id, ledgerMinor: BigInt(r.ledger), flowMinor: BigInt(r.flow) }));
  const totalLedgerMinor = val.reduce((s, r) => s + BigInt(r.ledger), 0n);
  const lines = rowsOf<{ total: string }>(
    await db.execute(sql`
      SELECT COALESCE(SUM(value_after_minor), 0)::text AS total FROM (
        SELECT DISTINCT ON (item_id, location_id) value_after_minor
          FROM dev_os_inventory_valuation_ledger WHERE organization_id = ${organizationId}
         ORDER BY item_id, location_id, seq DESC) t`),
  );
  const totalLinesMinor = BigInt(lines[0]?.total ?? "0");
  const drift = rowsOf<{ item_id: string; location_id: string; lq: string; bq: string }>(
    await db.execute(sql`
      WITH last AS (
        SELECT DISTINCT ON (item_id, location_id) item_id, location_id, qty_after
          FROM dev_os_inventory_valuation_ledger WHERE organization_id = ${organizationId}
         ORDER BY item_id, location_id, seq DESC)
      SELECT COALESCE(last.item_id, b.item_id) AS item_id, COALESCE(last.location_id, b.location_id) AS location_id,
             COALESCE(last.qty_after, 0)::text AS lq, COALESCE(b.quantity_on_hand, 0)::text AS bq
        FROM last
        FULL JOIN (SELECT item_id, location_id, quantity_on_hand FROM dev_os_inventory_stock_balances
                    WHERE organization_id = ${organizationId}) b
          ON b.item_id = last.item_id AND b.location_id = last.location_id
       WHERE COALESCE(last.qty_after, 0) <> COALESCE(b.quantity_on_hand, 0)`),
  );
  const qtyDrift = drift.map((d) => ({
    itemId: d.item_id, locationId: d.location_id, ledgerQty: d.lq, balanceQty: d.bq,
  }));
  return {
    ok: valueMismatches.length === 0 && totalLedgerMinor === totalLinesMinor,
    valueMismatches,
    qtyDrift,
    totalLedgerMinor,
    totalLinesMinor,
  };
}
