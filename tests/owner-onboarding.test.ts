import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, barIn, freeLeft, horizon, nightOf, stayProblem, type CalendarRange } from "../src/features/owner-portal/stay-pure";
import { agreementState, canonical, fileKind, lastDay, missingForAgreement, pathSteps, periodsOverlap, readPercent, type AgreementTerms } from "../src/features/owner-agreements/pure";
import { acText, acTotal, readAc, readArea } from "../src/features/villas/ac-pure";

const today = "2026-12-30";
const guest: CalendarRange = { from: "2027-01-04", to: "2027-01-08", kind: "guest", label: "Guest AB" };
const villa = { ranges: [guest], canMoveGuests: false };

test("an owner may arrive the day a guest leaves and leave the day a guest arrives", () => {
  assert.equal(stayProblem(villa, "2027-01-08", "2027-01-10", today), null);
  assert.equal(stayProblem(villa, "2027-01-01", "2027-01-04", today), null);
});

test("nights of a guest, past dates, a reversed range and dates too far ahead are refused", () => {
  assert.match(stayProblem(villa, "2027-01-07", "2027-01-09", today)!, /guest/);
  assert.match(stayProblem(villa, "2027-01-01", "2027-01-20", today)!, /guest/);
  assert.match(stayProblem(villa, "2026-12-29", "2027-01-02", today)!, /passed/);
  assert.ok(stayProblem(villa, "2027-01-10", "2027-01-10", today));
  assert.ok(stayProblem(villa, "2027-02-01", "2029-01-01", today));
  assert.equal(horizon(today), "2028-06-01");
});

test("a guest's nights open only when the company may move guests, a closed villa never", () => {
  assert.equal(stayProblem({ ...villa, canMoveGuests: true }, "2027-01-05", "2027-01-07", today), null);
  const closed = { ranges: [{ ...guest, kind: "closed" as const }], canMoveGuests: true };
  assert.match(stayProblem(closed, "2027-01-05", "2027-01-07", today)!, /closed/);
});

test("a night belongs to who sleeps there, the day of leaving to nobody", () => {
  assert.equal(nightOf([guest], "2027-01-07")?.kind, "guest");
  assert.equal(nightOf([guest], "2027-01-08"), null);
  assert.equal(nightOf([{ ...guest, kind: "asked" }, guest], "2027-01-05")?.kind, "guest");
});

test("a bar starts and ends at noon and is cut at the month", () => {
  assert.deepEqual(barIn("2027-01", guest), { start: 7, end: 15 });
  assert.deepEqual(barIn("2027-01", { from: "2026-12-28", to: "2027-01-02" }), { start: 0, end: 3 });
  assert.deepEqual(barIn("2027-01", { from: "2027-01-30", to: "2027-02-05" }), { start: 59, end: 62 });
  assert.equal(barIn("2027-03", guest), null);
  assert.equal(addMonths("2026-12", 1), "2027-01");
});

test("free nights: not agreed is not the same as none left", () => {
  assert.equal(freeLeft({ freeNights: null, used: {} }, "2027"), null);
  assert.equal(freeLeft({ freeNights: 14, used: { "2027": 4 } }, "2027"), 10);
  assert.equal(freeLeft({ freeNights: 14, used: { "2027": 20 } }, "2027"), 0);
  assert.equal(freeLeft({ freeNights: 14, used: { "2027": 4 } }, "2028"), 14);
});

const dates = { status: "confirmed" as const, startsOn: "2027-01-01", endsOn: null, terminatedOn: null };
test("the state of an agreement follows its dates", () => {
  assert.equal(agreementState({ ...dates, status: "sent" }, "2027-02-01"), "sent");
  assert.equal(agreementState(dates, today), "upcoming");
  assert.equal(agreementState(dates, "2027-01-01"), "active");
  assert.equal(agreementState({ ...dates, endsOn: "2027-06-30" }, "2027-06-30"), "active");
  assert.equal(agreementState({ ...dates, endsOn: "2027-06-30" }, "2027-07-01"), "ended");
  assert.equal(lastDay({ endsOn: "2027-12-31", terminatedOn: "2027-05-31" }), "2027-05-31");
});

test("two agreements clash only on common days", () => {
  const first = { startsOn: "2027-01-01", endsOn: "2027-06-30", terminatedOn: null };
  assert.equal(periodsOverlap(first, { startsOn: "2027-07-01", endsOn: null, terminatedOn: null }), false);
  assert.equal(periodsOverlap(first, { startsOn: "2027-06-30", endsOn: null, terminatedOn: null }), true);
});

const terms: AgreementTerms = {
  number: "MA-2027-001", startsOn: "2027-01-01", endsOn: null, noticeDays: 90, feePct: 20, freeNights: 14, included: null, special: null,
  company: { legalName: "PT Contoh", registrationNumber: null, taxId: null, address: null, signatoryName: "A Person", signatoryTitle: null },
  owner: { name: "An Owner", company: null },
  villas: [{ id: "1", code: "A1", name: null, complex: "Eternal", bedrooms: 2, areaSqm: 120, ac: [{ kind: "split", units: 3 }] }],
  file: null,
};
test("an agreement is not sent without our company, a signatory and the area of every villa", () => {
  assert.deepEqual(missingForAgreement(terms), []);
  assert.equal(missingForAgreement({ ...terms, company: { ...terms.company, legalName: null, signatoryName: null }, villas: [{ ...terms.villas[0], areaSqm: null }] }).length, 3);
  assert.equal(missingForAgreement({ ...terms, villas: [] }).length, 1);
});

test("the same terms give the same text in any key order, other terms do not", () => {
  const turned = JSON.parse(JSON.stringify(terms, Object.keys(terms).reverse().concat("legalName", "signatoryName", "registrationNumber", "taxId", "address", "signatoryTitle", "name", "company", "id", "code", "complex", "bedrooms", "areaSqm", "ac", "kind", "units")));
  assert.equal(canonical(turned), canonical(terms));
  assert.notEqual(canonical({ ...terms, feePct: 21 }), canonical(terms));
});

test("a fee is read with a dot or a comma and never above 100", () => {
  assert.equal(readPercent("17,5"), 17.5);
  assert.equal(readPercent("20"), 20);
  for (const bad of ["101", "-1", "abc", ""]) assert.equal(readPercent(bad), null);
});

test("a contract is known by its bytes, not by its name", () => {
  assert.equal(fileKind(new TextEncoder().encode("%PDF-1.7")), "application/pdf");
  assert.equal(fileKind(new TextEncoder().encode("<html>")), null);
});

test("the path of an owner says what is next", () => {
  const steps = pathSteps({ villas: 1, incomplete: ["A1"], agreement: "sent", access: "invited" });
  assert.deepEqual(steps.map((s) => s.done), [false, true, false, false]);
  assert.deepEqual(pathSteps({ villas: 1, incomplete: [], agreement: "active", access: "open" }).map((s) => s.done), [true, true, true, true]);
});

test("air conditioners are counted by kind", () => {
  const read = readAc({ split: "3", cassette: "1", ducted: "" });
  assert.ok(read.ok);
  const list = read.ok ? read.units : [];
  assert.equal(acTotal(list), 4);
  assert.match(acText(list)!, /3 wall split.*1 ceiling cassette/);
  assert.equal(readAc({ split: "-2" }).ok, false);
  assert.equal(readAc({ split: "2.5" }).ok, false);
  assert.ok(readArea("120,5"));
});
