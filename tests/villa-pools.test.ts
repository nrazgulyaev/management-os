import { test } from "node:test";
import assert from "node:assert/strict";
import { bearerColumns, bearerOf } from "../src/features/expenses/expense-types";
import { guessSettings, planSheet } from "../src/features/expenses/sheet-pure";
import { NO_TERMS, missingTerms } from "../src/features/owner-taxes/pure";
import { equalPart, feeBaseMinor, includedCleanings, isOwningCost, lastDay, membersOn, poolNorm, poolOn, suggestPools, type Membership } from "../src/features/villa-pools/pure";

const six: Membership[] = ["a", "b", "c", "d", "e", "f"].map((villaId) => ({ poolId: "p", villaId, from: "2026-01-01", to: null }));

test("equal parts add up to the amount, to the last minor unit", () => {
  const members = membersOn(six, "p", "2026-12-10");
  for (const amount of [100n, 1n, 1_234_567_89n, -500n]) {
    const parts = members.map((v) => equalPart(amount, members, v));
    assert.equal(parts.reduce((s, x) => s + x, 0n), amount);
  }
  assert.equal(equalPart(600n, members, "a"), 100n);
  assert.equal(equalPart(600n, members, "stranger"), 0n);
  assert.equal(equalPart(600n, ["alone"], "alone"), 600n);
});

test("only the villas in the pool on that day share", () => {
  const all: Membership[] = [...six.slice(0, 2), { poolId: "p", villaId: "c", from: "2026-12-16", to: null }, { poolId: "p", villaId: "d", from: "2026-01-01", to: "2026-12-15" }];
  assert.deepEqual(membersOn(all, "p", "2026-12-15"), ["a", "b", "d"]);
  assert.deepEqual(membersOn(all, "p", "2026-12-16"), ["a", "b", "c"]);
  assert.equal(poolOn(all, "c", "2026-12-15"), null);
  assert.equal(poolOn(all, "d", "2026-12-15"), "p");
});

test("the cleaning norm follows the days of the month and of each villa", () => {
  assert.equal(includedCleanings(2, 7), 2);
  assert.equal(includedCleanings(2, 31), 9);
  assert.equal(includedCleanings(2, 28), 8);
  assert.equal(poolNorm(six, "p", 2, "2026-02"), 48);
  assert.equal(poolNorm(six, "p", 2, "2026-12"), 54);
  assert.equal(poolNorm([{ poolId: "p", villaId: "a", from: "2026-12-18", to: null }], "p", 2, "2026-12"), 4);
  assert.equal(poolNorm([{ poolId: "p", villaId: "a", from: "2026-01-01", to: "2026-11-30" }], "p", 2, "2026-12"), 0);
  assert.equal(lastDay("2028-02"), "2028-02-29");
});

test("our fee is taken from what is left after platforms, tax and guest costs, never from a loss", () => {
  // 100 income, 15 platforms, 10 tax, 5 guest costs: 20% of 70.
  assert.equal(feeBaseMinor({ grossMinor: 100n, platformMinor: 15n, taxMinor: 10n, guestCostsMinor: 5n }), 70n);
  assert.equal(feeBaseMinor({ grossMinor: 0n, platformMinor: 0n, taxMinor: 0n, guestCostsMinor: 5n }), 0n);
  assert.ok(isOwningCost("equipment") && isOwningCost("repair") && isOwningCost("electricity") && isOwningCost("cleaning", true));
  assert.ok(!isOwningCost("cleaning") && !isOwningCost("toiletries") && !isOwningCost("laundry"));
});

test("pools are suggested by size and complex, two villas at least", () => {
  const v = (id: string, bedrooms: number, projectId = "x") => ({ id, code: id, bedrooms, projectId, projectName: projectId });
  const ideas = suggestPools([v("1", 2), v("2", 2), v("3", 3), v("4", 3, "y"), v("5", 0), v("6", 0)]);
  assert.deepEqual(ideas.map((i) => [i.name, i.villas.map((x) => x.id)]), [["2-bedroom villas", ["1", "2"]]]);
});

test("a cost of the pool reaches the pool, by hand and from a sheet", () => {
  assert.deepEqual(bearerColumns("pool"), { costBearer: "shared_pool", allocationScope: "rental_pool", ownerChargeable: true });
  assert.equal(bearerOf("shared_pool", true, true), "pool");
  assert.equal(bearerOf("shared_pool", true), "shared");
  const table = [["Date", "Villa", "What for", "Amount", "Who pays"], ["2026-12-02", "V1", "Shampoo", "100000", "pool"], ["2026-12-02", "V2", "Shampoo", "100000", "pool"], ["2026-12-03", "", "Ironing", "50000", ""]];
  const villas = [{ id: "v1", projectId: "x", code: "V1", name: null }, { id: "v2", projectId: "x", code: "V2", name: null }];
  const plan = planSheet(table, { ...guessSettings(table, null), noVilla: "pool:p1" }, villas, ["x"], { list: [{ id: "p1", projectId: "x" }], of: (villa) => (villa === "v1" ? "p1" : null) });
  assert.deepEqual(plan.lines.map((l) => [l.bearer, l.villaPoolId, l.villaId, l.projectId]), [["pool", "p1", null, "x"], ["pool", "p1", null, "x"]]);
  assert.match(plan.problems[0]!.reason, /V2 was not in a rental pool/);
});

test("an owner who pays the tax themselves has to have said so in writing", () => {
  const t = { ...NO_TERMS, origin: "local" as const, holding: "personal" as const, hasNpwp: false, taxPaidBy: "owner" as const };
  assert.equal(missingTerms(t).length, 1);
  assert.equal(missingTerms({ ...t, selfPayConfirmedOn: "2026-12-01", selfPayProof: "Contract, 7.2" }).length, 0);
  assert.equal(missingTerms({ ...t, taxPaidBy: "company" }).length, 0);
});
