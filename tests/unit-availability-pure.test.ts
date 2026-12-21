/**
 * Single unit-availability model — precedence table, write guards, consumer
 * mappings and consistency-report rules.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkBoardWrite,
  type CanonicalUnitState,
  type StoredFacts,
  findMismatches,
  refusalMessage,
  reservationBlockReason,
  resolveUnitState,
  toBoardStatus,
  toPortfolioBucket,
  type UnitFacts,
} from "../src/lib/development/sales/unit-availability-pure";

const now = new Date("2026-12-20T00:00:00Z");
const base: UnitFacts = {
  villaStatus: "ready",
  contract: null,
  reservation: null,
  releaseStatus: null,
  holdUntil: null,
  holdBy: null,
  assignmentHandedOver: false,
  constructionHandedOver: false,
  residualStatus: null,
};
const st = (o: Partial<UnitFacts>) => resolveUnitState({ ...base, ...o }, now).state;
const future = "2027-01-01T00:00:00Z";
const past = "2026-12-01T00:00:00Z";

test("each state from its source record", () => {
  assert.equal(st({}), "available");
  assert.equal(st({ holdUntil: future }), "held");
  assert.equal(st({ reservation: { id: "r", status: "active", expiresAt: null } }), "reserved");
  assert.equal(st({ reservation: { id: "r", status: "pending_payment", expiresAt: future } }), "reserved");
  for (const c of ["pending_signature", "partial_signed", "fully_signed", "in_payment"])
    assert.equal(st({ contract: { id: "c", status: c } }), "under_contract", c);
  assert.equal(st({ contract: { id: "c", status: "completed" } }), "sold");
  assert.equal(st({ residualStatus: "sold_later" }), "sold");
  assert.equal(st({ assignmentHandedOver: true }), "handed_over");
  assert.equal(st({ constructionHandedOver: true }), "handed_over");
  assert.equal(st({ residualStatus: "transferred_to_management" }), "handed_over");
  assert.equal(st({ releaseStatus: "not_released" }), "not_for_sale");
  assert.equal(st({ villaStatus: "archived" }), "not_for_sale");
});

test("records that do not take a unit off the market", () => {
  assert.equal(st({ contract: { id: "c", status: "draft" } }), "available");
  assert.equal(st({ contract: { id: "c", status: "cancelled" } }), "available");
  assert.equal(st({ contract: { id: "c", status: "breached" } }), "available");
  assert.equal(st({ reservation: { id: "r", status: "pending_payment", expiresAt: past } }), "available");
  assert.equal(st({ reservation: { id: "r", status: "expired", expiresAt: past } }), "available");
  assert.equal(st({ holdUntil: past }), "available");
  assert.equal(st({ residualStatus: "unsold" }), "available");
});

test("precedence: handed_over > sold > under_contract > reserved > not_for_sale > held > available", () => {
  const contractIn = { id: "c", status: "in_payment" };
  const res = { id: "r", status: "active", expiresAt: null };
  assert.equal(st({ assignmentHandedOver: true, contract: { id: "c", status: "completed" }, reservation: res }), "handed_over");
  assert.equal(st({ contract: { id: "c", status: "completed" }, reservation: res, releaseStatus: "not_released" }), "sold");
  assert.equal(st({ contract: contractIn, reservation: res, releaseStatus: "not_released", holdUntil: future }), "under_contract");
  assert.equal(st({ reservation: res, releaseStatus: "not_released", holdUntil: future }), "reserved");
  assert.equal(st({ releaseStatus: "not_released", holdUntil: future }), "not_for_sale");
  assert.equal(st({ villaStatus: "archived", holdUntil: future }), "not_for_sale");
  assert.equal(st({ holdUntil: future }), "held");
});

test("resolution carries reason, source, hold and buyer", () => {
  const r = resolveUnitState({ ...base, holdUntil: future, holdBy: "u1" }, now);
  assert.equal(r.reason, "Sales hold");
  assert.equal(r.heldUntil, new Date(future).toISOString());
  assert.equal(r.heldBy, "u1");
  const c = resolveUnitState({ ...base, contract: { id: "cg1", status: "fully_signed", buyerName: "Ann" } }, now);
  assert.deepEqual(c.source, { kind: "contract", id: "cg1", status: "fully_signed" });
  assert.equal(c.buyerName, "Ann");
  assert.equal(c.heldUntil, null);
});

test("board write guard refuses stronger states, allows clearing a hold", () => {
  const u = (state: CanonicalUnitState) => ({ villaId: "v", label: "U1", state, reason: "Reservation active" });
  for (const s of ["reserved", "under_contract", "sold", "handed_over"] as const)
    assert.equal(checkBoardWrite([u(s)], "release").length, 1, s);
  for (const s of ["available", "held", "not_for_sale"] as const) assert.equal(checkBoardWrite([u(s)], "hold").length, 0, s);
  assert.equal(checkBoardWrite([u("reserved")], "unhold").length, 0);
  const msg = refusalMessage(checkBoardWrite([u("reserved")], "release"), "mark as released");
  assert.match(msg, /U1 is reserved/);
});

test("reservation guard blocks contradicting states only", () => {
  assert.equal(reservationBlockReason("available", "x"), null);
  assert.equal(reservationBlockReason("held", "x"), null);
  assert.equal(reservationBlockReason("reserved", "x"), null); // unique index reports this one
  for (const s of ["under_contract", "sold", "handed_over", "not_for_sale"] as const)
    assert.ok(reservationBlockReason(s, "Contract in payment"), s);
});

test("consumer mappings", () => {
  assert.equal(toBoardStatus("held"), "on_hold");
  assert.equal(toBoardStatus("not_for_sale"), "not_released");
  assert.equal(toBoardStatus("handed_over"), "sold");
  assert.equal(toBoardStatus("under_contract"), "under_contract");
  assert.equal(toPortfolioBucket("under_contract", "fully_signed"), "sold");
  assert.equal(toPortfolioBucket("under_contract", "in_payment"), "sold");
  assert.equal(toPortfolioBucket("under_contract", "pending_signature"), "reserved");
  assert.equal(toPortfolioBucket("sold", "completed"), "sold");
  assert.equal(toPortfolioBucket("held", null), "available");
  assert.equal(toPortfolioBucket("not_for_sale", null), null);
});

test("consistency rules", () => {
  const clean = { holdActive: false, releaseStatus: "released", assignmentStatus: null, villaStatus: "ready", reservationStaleExpired: false, activeOffers: 0 };
  assert.deepEqual(findMismatches("available", clean), []);
  const kinds = (s: CanonicalUnitState, o: Partial<StoredFacts>) => findMismatches(s, { ...clean, ...o }).map((m) => m.kind);
  assert.deepEqual(kinds("reserved", { holdActive: true }), ["stale_hold"]);
  assert.deepEqual(kinds("sold", { releaseStatus: "not_released" }), ["stale_release_flag"]);
  assert.deepEqual(kinds("available", { holdActive: true }), []);
  assert.deepEqual(kinds("available", { assignmentStatus: "contracted" }), ["assignment_status"]);
  assert.deepEqual(kinds("sold", { assignmentStatus: "contracted" }), []);
  assert.deepEqual(kinds("under_contract", { villaStatus: "archived" }), ["archived_but_active"]);
  assert.deepEqual(kinds("available", { reservationStaleExpired: true }), ["stale_pending_reservation"]);
  assert.deepEqual(kinds("reserved", { activeOffers: 2 }), ["open_offer_on_taken_unit"]);
  const m = findMismatches("reserved", { ...clean, holdActive: true, assignmentStatus: "handed_over" });
  assert.equal(m.find((x) => x.kind === "stale_hold")!.fixable, true);
  assert.equal(m.find((x) => x.kind === "assignment_status")!.fixable, false);
});
