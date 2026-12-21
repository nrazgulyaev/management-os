/**
 * Single unit-availability model — pure logic (no DB / Next imports; unit-tested
 * in tests/unit-availability-pure.test.ts).
 *
 * One fixed precedence turns the authoritative records of a sellable unit into
 * ONE canonical state. Every surface (unit board, offer links, sales cabinet,
 * reservation guard, consistency report) reads the result of this function.
 *
 * Precedence, strongest first:
 *   handed_over     buyer handover recorded / developer handover accepted / residual transferred
 *   sold            contract completed, or residual unit sold later
 *   under_contract  contract group pending_signature | partial_signed | fully_signed | in_payment
 *   reserved        reservation active, or pending_payment and not past expires_at
 *   not_for_sale    board release flag = not_released, or villa archived
 *   held            board hold_until in the future
 *   available       none of the above
 *
 * `draft`, `cancelled` and `breached` contract groups do NOT take a unit off the
 * market. Expired/cancelled/refunded/converted reservations do not either.
 */

export const CANONICAL_UNIT_STATES = [
  "available",
  "held",
  "reserved",
  "under_contract",
  "sold",
  "handed_over",
  "not_for_sale",
] as const;
export type CanonicalUnitState = (typeof CANONICAL_UNIT_STATES)[number];

export const CANONICAL_STATE_LABEL: Record<CanonicalUnitState, string> = {
  available: "Available",
  held: "On hold",
  reserved: "Reserved",
  under_contract: "Under contract",
  sold: "Sold",
  handed_over: "Handed over",
  not_for_sale: "Not for sale",
};

/** Contract-group statuses that take a unit off the market (not yet completed). */
export const CONTRACT_IN_FORCE = ["pending_signature", "partial_signed", "fully_signed", "in_payment"] as const;
/** Contract statuses that count as signed by both parties (portfolio "sold" KPI). */
export const CONTRACT_SIGNED = ["fully_signed", "in_payment", "completed"] as const;

export type StateSourceKind =
  | "handover"
  | "residual_inventory"
  | "contract"
  | "reservation"
  | "sales_controls"
  | "villa"
  | "none";

export interface UnitFacts {
  villaStatus: string | null;
  /** Latest contract group that is not draft/cancelled (breached is passed through and ignored). */
  contract: { id: string; status: string; buyerName?: string | null } | null;
  /** The (single) open reservation row: status pending_payment | active. */
  reservation: { id: string; status: string; expiresAt: Date | string | null; buyerName?: string | null } | null;
  releaseStatus: string | null;
  holdUntil: Date | string | null;
  holdBy: string | null;
  /** buyer_unit_assignments.status = handed_over for this unit. */
  assignmentHandedOver: boolean;
  /** unit_development_meta.construction_status = handed_over (developer → management handover). */
  constructionHandedOver: boolean;
  /** residual_inventory_units.status for this unit, if any. */
  residualStatus: string | null;
}

export interface UnitStateResolution {
  state: CanonicalUnitState;
  reason: string;
  source: { kind: StateSourceKind; id: string | null; status: string | null };
  heldUntil: string | null;
  heldBy: string | null;
  buyerName: string | null;
}

const iso = (d: Date | string | null): string | null => (d == null ? null : new Date(d).toISOString());

export function resolveUnitState(f: UnitFacts, now: Date = new Date()): UnitStateResolution {
  const buyer = f.contract?.buyerName ?? f.reservation?.buyerName ?? null;
  const out = (
    state: CanonicalUnitState,
    reason: string,
    kind: StateSourceKind,
    id: string | null,
    status: string | null,
  ): UnitStateResolution => ({
    state,
    reason,
    source: { kind, id, status },
    heldUntil: state === "held" ? iso(f.holdUntil) : null,
    heldBy: state === "held" ? f.holdBy : null,
    buyerName: state === "available" || state === "held" || state === "not_for_sale" ? null : buyer,
  });

  if (f.assignmentHandedOver) return out("handed_over", "Buyer handover recorded", "handover", null, "handed_over");
  if (f.constructionHandedOver) return out("handed_over", "Unit handed over", "handover", null, "handed_over");
  if (f.residualStatus === "transferred_to_management")
    return out("handed_over", "Residual unit transferred to management", "residual_inventory", null, f.residualStatus);

  const cs = f.contract?.status ?? null;
  if (cs === "completed") return out("sold", "Contract completed", "contract", f.contract!.id, cs);
  if (f.residualStatus === "sold_later") return out("sold", "Residual unit sold", "residual_inventory", null, f.residualStatus);
  if (cs && (CONTRACT_IN_FORCE as readonly string[]).includes(cs))
    return out("under_contract", `Contract ${cs.replace(/_/g, " ")}`, "contract", f.contract!.id, cs);

  const r = f.reservation;
  if (r) {
    if (r.status === "active") return out("reserved", "Reservation active", "reservation", r.id, r.status);
    if (r.status === "pending_payment") {
      const exp = r.expiresAt ? new Date(r.expiresAt) : null;
      if (!exp || exp > now) return out("reserved", "Reservation awaiting payment", "reservation", r.id, r.status);
    }
  }

  if (f.releaseStatus === "not_released")
    return out("not_for_sale", "Not released for sale", "sales_controls", null, "not_released");
  if (f.villaStatus === "archived") return out("not_for_sale", "Unit is archived", "villa", null, "archived");

  if (f.holdUntil && new Date(f.holdUntil) > now) return out("held", "Sales hold", "sales_controls", null, "hold");
  return out("available", "No blocking record", "none", null, null);
}

/** States stronger than the board's own controls: release/hold writes must not touch them. */
export const BOARD_LOCKED_STATES: readonly CanonicalUnitState[] = [
  "reserved",
  "under_contract",
  "sold",
  "handed_over",
];

/** States where creating a NEW reservation would contradict a stronger record. */
export const RESERVATION_BLOCKING_STATES: readonly CanonicalUnitState[] = [
  "under_contract",
  "sold",
  "handed_over",
  "not_for_sale",
];

export function isBoardLocked(state: CanonicalUnitState): boolean {
  return BOARD_LOCKED_STATES.includes(state);
}

/** Units a seller may share an offer for. */
export function isSellable(state: CanonicalUnitState): boolean {
  return state === "available" || state === "held";
}

export interface WriteRefusal {
  villaId: string;
  label: string;
  state: CanonicalUnitState;
  reason: string;
}

/**
 * Board write guard. `setHold`/`release` on a unit whose stronger record wins
 * is refused with a clear message. Clearing a hold (days = 0) is always allowed.
 */
export function checkBoardWrite(
  units: Array<{ villaId: string; label: string; state: CanonicalUnitState; reason: string }>,
  kind: "release" | "unrelease" | "hold" | "unhold",
): WriteRefusal[] {
  if (kind === "unhold") return [];
  return units.filter((u) => isBoardLocked(u.state)).map((u) => ({ villaId: u.villaId, label: u.label, state: u.state, reason: u.reason }));
}

export function refusalMessage(refusals: WriteRefusal[], action: string): string {
  const list = refusals
    .slice(0, 3)
    .map((r) => `${r.label} is ${CANONICAL_STATE_LABEL[r.state].toLowerCase()} (${r.reason.toLowerCase()})`)
    .join("; ");
  const more = refusals.length > 3 ? ` and ${refusals.length - 3} more` : "";
  return `Cannot ${action}: ${list}${more}. Cancel or complete that record first — the board cannot override it.`;
}

/** Message when a reservation would contradict a stronger state; null = allowed. */
export function reservationBlockReason(state: CanonicalUnitState, reason: string): string | null {
  if (!RESERVATION_BLOCKING_STATES.includes(state)) return null;
  return `This unit is ${CANONICAL_STATE_LABEL[state].toLowerCase()} (${reason.toLowerCase()}) and cannot be reserved.`;
}

// ── Consumers' vocabularies ────────────────────────────────────────────────

/** Unit board vocabulary (kept for the existing UI). handed_over shows as sold. */
export type BoardStatus = "available" | "on_hold" | "reserved" | "under_contract" | "sold" | "not_released";
export function toBoardStatus(s: CanonicalUnitState): BoardStatus {
  switch (s) {
    case "held":
      return "on_hold";
    case "not_for_sale":
      return "not_released";
    case "handed_over":
      return "sold";
    default:
      return s;
  }
}

/**
 * Sales-cabinet portfolio buckets. A contract signed by both parties
 * (fully_signed / in_payment / completed) counts as SOLD for the KPI even
 * though the board shows it as "under contract" until completion. Units that
 * are not for sale are excluded (null).
 */
export type PortfolioBucket = "sold" | "reserved" | "available";
export function toPortfolioBucket(state: CanonicalUnitState, contractStatus: string | null): PortfolioBucket | null {
  switch (state) {
    case "handed_over":
    case "sold":
      return "sold";
    case "under_contract":
      return contractStatus && (CONTRACT_SIGNED as readonly string[]).includes(contractStatus) ? "sold" : "reserved";
    case "reserved":
      return "reserved";
    case "held":
    case "available":
      return "available";
    case "not_for_sale":
      return null;
  }
}

// ── Consistency report ─────────────────────────────────────────────────────

export type MismatchKind =
  | "stale_hold"
  | "stale_release_flag"
  | "assignment_status"
  | "archived_but_active"
  | "stale_pending_reservation"
  | "open_offer_on_taken_unit";

export interface StoredFacts {
  /** unit_sales_controls hold_until is set and in the future. */
  holdActive: boolean;
  releaseStatus: string | null;
  /** buyer_unit_assignments.status (latest non-cancelled), if any. */
  assignmentStatus: string | null;
  villaStatus: string | null;
  /** Reservation row open (pending_payment|active) but pending_payment past expires_at. */
  reservationStaleExpired: boolean;
  activeOffers: number;
}

export interface Mismatch {
  kind: MismatchKind;
  message: string;
  /** true = "Sync stored status" can fix it (board controls only). */
  fixable: boolean;
}

const ASSIGNMENT_EXPECTED: Record<string, CanonicalUnitState[]> = {
  reserved: ["reserved", "under_contract", "sold", "handed_over"],
  contracted: ["under_contract", "sold", "handed_over"],
  paying: ["under_contract", "sold", "handed_over"],
  paid_in_full: ["sold", "handed_over", "under_contract"],
  handed_over: ["handed_over", "sold"],
};

export function findMismatches(state: CanonicalUnitState, s: StoredFacts): Mismatch[] {
  const out: Mismatch[] = [];
  const locked = isBoardLocked(state);
  if (s.holdActive && locked)
    out.push({
      kind: "stale_hold",
      message: `Board still shows a hold, but the unit is ${CANONICAL_STATE_LABEL[state].toLowerCase()}.`,
      fixable: true,
    });
  if (s.releaseStatus === "not_released" && locked)
    out.push({
      kind: "stale_release_flag",
      message: `Marked "not released" on the board, but the unit is ${CANONICAL_STATE_LABEL[state].toLowerCase()}.`,
      fixable: true,
    });
  if (s.assignmentStatus && ASSIGNMENT_EXPECTED[s.assignmentStatus] && !ASSIGNMENT_EXPECTED[s.assignmentStatus].includes(state))
    out.push({
      kind: "assignment_status",
      message: `Buyer assignment says "${s.assignmentStatus.replace(/_/g, " ")}", records say ${CANONICAL_STATE_LABEL[state].toLowerCase()}. Fix it on the buyer's page.`,
      fixable: false,
    });
  if (s.villaStatus === "archived" && (locked || state === "held"))
    out.push({
      kind: "archived_but_active",
      message: `Unit is archived but has a live ${CANONICAL_STATE_LABEL[state].toLowerCase()} record.`,
      fixable: false,
    });
  if (s.reservationStaleExpired)
    out.push({
      kind: "stale_pending_reservation",
      message: "A pending-payment reservation is past its expiry but still open — it blocks new reservations. Cancel or extend it on the reservation.",
      fixable: false,
    });
  if (s.activeOffers > 0 && !isSellable(state))
    out.push({
      kind: "open_offer_on_taken_unit",
      message: `${s.activeOffers} active offer link${s.activeOffers === 1 ? "" : "s"} on a unit that is ${CANONICAL_STATE_LABEL[state].toLowerCase()}. Buyers see "no longer available"; revoke the link.`,
      fixable: false,
    });
  return out;
}
