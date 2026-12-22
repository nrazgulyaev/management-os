/**
 * Perpetual weighted-average-cost (WAC) valuation — pure math, no I/O.
 *
 * Money is BIGINT minor units (USD, /100). Quantities are numeric(14,4) held as bigint scaled
 * by 1e4 so no float ever touches money. State is kept per (item, location). Rules:
 *  - receipt in: cost = round(qty × unit cost) when the PO line price is known; otherwise the
 *    location's current WAC (source "wac_fallback"), or 0 flagged `unpriced` if there is none.
 *  - any out leg (issue, use, damage, loss, write-off, transfer-out, return-out, adjust-down)
 *    is costed at the source location's current WAC: round(value × qty / onHand); an issue of
 *    the whole on-hand quantity takes the whole remaining value, so residue never lingers.
 *  - transfer / issue-to-site / return: the "in" leg carries exactly the "out" leg's cost, so
 *    the company-wide value of the item is unchanged by a move.
 *  - adjust-up is valued at the location's current WAC (stocktake gain does not move WAC).
 *  - stock going negative never throws: the row is flagged `negative` and still costed at WAC.
 * Rounding: half away from zero on each costing step; running value is an exact integer sum.
 */

export const QTY_SCALE = 10_000n;

export type ValuationMovementType =
  | "received"
  | "reserved"
  | "unreserved"
  | "issued_to_site"
  | "used"
  | "returned"
  | "damaged"
  | "lost"
  | "transferred"
  | "written_off"
  | "adjusted";

export type ValuationMovement = {
  id: string;
  type: string;
  /** Scaled by 1e4 (see parseQty). Always positive. */
  qty: bigint;
  fromLocationId: string | null;
  toLocationId: string | null;
  projectId: string | null;
  /** Unit cost in USD minor per whole unit, from the PO line (receipts only). */
  unitCostMinor: bigint | null;
};

export type CostSource = "po_price" | "wac" | "wac_fallback" | "unpriced";

export type LedgerEntry = {
  movementId: string;
  leg: "out" | "in";
  locationId: string;
  movementType: string;
  projectId: string | null;
  /** 1-based position within the item's replay. */
  seq: number;
  /** Signed, scaled by 1e4. */
  qtyDelta: bigint;
  /** Signed USD minor: positive adds value, negative removes it. */
  costMinor: bigint;
  qtyAfter: bigint;
  valueAfterMinor: bigint;
  costSource: CostSource;
  negativeStock: boolean;
  unpriced: boolean;
};

/** "12.5000" | "12.5" | number → bigint scaled by 1e4 (half away from zero beyond 4 dp). */
export function parseQty(v: string | number): bigint {
  const s = typeof v === "number" ? v.toFixed(4) : v.trim();
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new Error(`valuation: bad quantity "${s}"`);
  const frac = (m[3] ?? "").padEnd(5, "0");
  let n = BigInt(m[2]) * QTY_SCALE + BigInt(frac.slice(0, 4));
  if (Number(frac[4]) >= 5) n += 1n;
  return m[1] === "-" ? -n : n;
}

export function formatQty(q: bigint): string {
  const neg = q < 0n;
  const a = neg ? -q : q;
  const whole = a / QTY_SCALE;
  const frac = (a % QTY_SCALE).toString().padStart(4, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** num/den rounded half away from zero (den != 0). */
export function roundDiv(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error("valuation: division by zero");
  const neg = num < 0n !== den < 0n;
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = (n * 2n + d) / (2n * d);
  return neg ? -q : q;
}

/** Cost of `qty` (scaled) units at `unitCostMinor` per whole unit. */
export function lineCost(qty: bigint, unitCostMinor: bigint): bigint {
  return roundDiv(qty * unitCostMinor, QTY_SCALE);
}

/** Average cost per whole unit as a display number (not used in money math). */
export function wacPerUnit(qty: bigint, valueMinor: bigint): number | null {
  if (qty === 0n) return null;
  return (Number(valueMinor) / Number(qty)) * Number(QTY_SCALE);
}

type State = { qty: bigint; value: bigint };

function outCost(st: State, q: bigint): { cost: bigint; priced: boolean } {
  if (st.qty === 0n) return { cost: 0n, priced: false };
  if (q === st.qty) return { cost: st.value, priced: true };
  return { cost: roundDiv(st.value * q, st.qty), priced: true };
}

/**
 * Replays ONE item's movements (already sorted by date, createdAt, id) into ledger entries.
 * Deterministic: same input → byte-identical output.
 */
export function replayItem(movements: ValuationMovement[]): LedgerEntry[] {
  const states = new Map<string, State>();
  const st = (loc: string): State => {
    let s = states.get(loc);
    if (!s) {
      s = { qty: 0n, value: 0n };
      states.set(loc, s);
    }
    return s;
  };
  const out: LedgerEntry[] = [];
  let seq = 0;

  const emit = (
    m: ValuationMovement,
    leg: "out" | "in",
    loc: string,
    qtyDelta: bigint,
    costMinor: bigint,
    costSource: CostSource,
    unpriced: boolean,
  ) => {
    const s = st(loc);
    s.qty += qtyDelta;
    s.value += costMinor;
    seq += 1;
    out.push({
      movementId: m.id,
      leg,
      locationId: loc,
      movementType: m.type,
      projectId: m.projectId,
      seq,
      qtyDelta,
      costMinor,
      qtyAfter: s.qty,
      valueAfterMinor: s.value,
      costSource,
      negativeStock: s.qty < 0n,
      unpriced,
    });
  };

  for (const m of movements) {
    if (m.type === "reserved" || m.type === "unreserved") continue;
    if (m.qty <= 0n) continue;
    const debitsOnly = ["used", "damaged", "lost", "written_off"].includes(m.type);
    const moves = ["issued_to_site", "transferred", "returned"].includes(m.type);

    if (m.type === "received") {
      if (!m.toLocationId) continue;
      const s = st(m.toLocationId);
      if (m.unitCostMinor != null) {
        emit(m, "in", m.toLocationId, m.qty, lineCost(m.qty, m.unitCostMinor), "po_price", false);
      } else {
        const fb = s.qty > 0n ? outCost(s, m.qty) : { cost: 0n, priced: false };
        emit(
          m,
          "in",
          m.toLocationId,
          m.qty,
          fb.cost,
          fb.priced ? "wac_fallback" : "unpriced",
          !fb.priced,
        );
      }
    } else if (m.type === "adjusted" && m.toLocationId) {
      const s = st(m.toLocationId);
      const c = s.qty > 0n ? outCost(s, m.qty) : { cost: 0n, priced: false };
      emit(m, "in", m.toLocationId, m.qty, c.cost, c.priced ? "wac" : "unpriced", !c.priced);
    } else if ((debitsOnly || m.type === "adjusted") && m.fromLocationId) {
      const c = outCost(st(m.fromLocationId), m.qty);
      emit(m, "out", m.fromLocationId, -m.qty, -c.cost, c.priced ? "wac" : "unpriced", !c.priced);
    } else if (moves && m.fromLocationId && m.toLocationId) {
      const c = outCost(st(m.fromLocationId), m.qty);
      emit(m, "out", m.fromLocationId, -m.qty, -c.cost, c.priced ? "wac" : "unpriced", !c.priced);
      emit(m, "in", m.toLocationId, m.qty, c.cost, c.priced ? "wac" : "unpriced", !c.priced);
    }
  }
  return out;
}

export type ValuationPosition = {
  itemId: string;
  locationId: string;
  qty: bigint;
  valueMinor: bigint;
};

/** Folds ledger entries (any order) into end-of-period positions per (item, location). */
export function positionsFrom(
  entries: Array<Pick<LedgerEntry, "locationId" | "qtyDelta" | "costMinor"> & { itemId: string }>,
): ValuationPosition[] {
  const map = new Map<string, ValuationPosition>();
  for (const e of entries) {
    const k = `${e.itemId}:${e.locationId}`;
    const p = map.get(k) ?? { itemId: e.itemId, locationId: e.locationId, qty: 0n, valueMinor: 0n };
    p.qty += e.qtyDelta;
    p.valueMinor += e.costMinor;
    map.set(k, p);
  }
  return [...map.values()];
}
