import { test } from "node:test";
import assert from "node:assert/strict";
import { bearerColumns, bearerOf } from "../src/features/expenses/expense-types";
import { guessSettings, planSheet } from "../src/features/expenses/sheet-pure";
import { NO_TERMS, missingTerms } from "../src/features/owner-taxes/pure";
import { equalPart, feeBaseMinor, isOwningCost, lastDay, membersOn, nightShares, partOfCost, partOfStay, poolOn, suggestPools, type Membership } from "../src/features/villa-pools/pure";
import { splitCleanings, type VillaMonth } from "../src/features/service-charge/who-pays-pure";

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

const split = (more: Partial<VillaMonth>) => splitCleanings({ villaId: "a", month: "2026-12", perWeek: 2, memberships: six, stays: [], from: null, to: null, cleanings: [], ...more });
const days = (...n: number[]) => n.map((d) => `2026-12-${String(d).padStart(2, "0")}`);
const poolPart = (more: Partial<VillaMonth>) => split(more).pools.get("p");

test("the cleaning norm follows the days of the month and of each villa", () => {
  assert.equal(poolPart({})!.norm, 9);
  assert.equal(poolPart({ month: "2026-02" })!.norm, 8);
  assert.equal(poolPart({ memberships: [{ poolId: "p", villaId: "a", from: "2026-12-18", to: null }] })!.norm, 9);
  assert.equal(poolPart({ from: "2026-12-18", memberships: [{ poolId: "p", villaId: "a", from: "2026-12-18", to: null }] })!.norm, 4);
  assert.equal(poolPart({ memberships: [{ poolId: "p", villaId: "a", from: "2026-01-01", to: "2026-11-30" }] }), undefined);
  assert.equal(lastDay("2028-02"), "2028-02-29");
});

test("rented in the pool: the pool pays; outside a pool: the villa pays", () => {
  const cleanings = days(1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21);
  const pooled = split({ cleanings });
  assert.equal(pooled.own.extra, 0);
  assert.deepEqual(pooled.pools.get("p"), { done: 11, norm: 9 });
  const alone = split({ cleanings, memberships: [] });
  assert.deepEqual(alone.own, { done: 11, inStay: 0, extra: 2 });
  assert.equal(alone.pools.size, 0);
});

test("while the owner lives in a pooled villa, the villa pays for what is beyond its days", () => {
  const stays = [{ villaId: "a", from: "2026-12-10", to: "2026-12-17" }];
  // The 10th is the clean after a guest, the 17th the one after the owner.
  const s = split({ stays, cleanings: days(1, 3, 5, 7, 8, 10, 12, 14, 16, 17, 20, 24, 28) });
  assert.deepEqual(s.own, { done: 4, inStay: 4, extra: 2 });
  assert.deepEqual(s.pools.get("p"), { done: 9, norm: 7 });
  // 13 done, 9 included, 4 extra: 2 for the owner and 2 for the pool.
  assert.equal(s.own.extra + 9 - 7, 13 - 9);
});

test("nobody pays extra while the villa is within its month, and what the owner leaves unused goes to the pool", () => {
  const stays = [{ villaId: "a", from: "2026-12-10", to: "2026-12-17" }];
  const within = split({ stays, cleanings: days(2, 11, 13, 15, 17, 20) });
  assert.equal(within.own.extra, 0);
  assert.deepEqual(within.pools.get("p"), { done: 2, norm: 5 });
  assert.deepEqual(split({ stays, cleanings: days(2) }).pools.get("p"), { done: 1, norm: 9 });
});

test("every extra cleaning has exactly one payer, whatever the days", () => {
  const two: Membership[] = [{ poolId: "p", villaId: "a", from: "2026-12-05", to: "2026-12-14" }, { poolId: "q", villaId: "a", from: "2026-12-20", to: null }];
  for (let seed = 1; seed <= 400; seed++) {
    const cleanings = days(...Array.from({ length: 31 }, (_, i) => i + 1).filter((d) => (d * 7919 * seed) % 11 < seed % 12));
    const from = 1 + (seed % 25);
    const s = split({ memberships: seed % 3 ? two : six, cleanings, stays: [{ villaId: "a", from: days(from)[0]!, to: days(from + (seed % 7))[0]! }] });
    const pools = [...s.pools.values()];
    assert.equal(s.own.done + pools.reduce((n, p) => n + p.done, 0), cleanings.length);
    assert.equal(s.own.done - s.own.extra + pools.reduce((n, p) => n + p.norm, 0), 9);
    assert.ok(pools.every((p) => p.norm >= 0));
  }
});

const three: Membership[] = ["a", "b", "c"].map((villaId) => ({ poolId: "p", villaId, from: "2026-12-01", to: null }));
const home = [{ villaId: "a", from: "2026-12-12", to: "2026-12-15" }];

test("a villa gets no part of the nights its owner lives in it, and comes back after", () => {
  // Ten nights from the 10th: seven shared by three villas, three by two.
  const shares = nightShares(three, home, { villaId: "b", checkIn: "2026-12-10", checkOut: "2026-12-20" });
  assert.deepEqual(shares.map((s) => [s.nights, s.members]), [[7, ["a", "b", "c"]], [3, ["b", "c"]]]);
  const parts = ["a", "b", "c"].map((id) => partOfStay(3_000_000n, shares, id));
  assert.deepEqual(parts, [700_000n, 1_150_000n, 1_150_000n]);
  assert.equal(["a", "b", "c"].reduce((n, id) => n + partOfStay(1_000_001n, shares, id), 0n), 1_000_001n);
  // Without the owner's stay nothing changes.
  assert.deepEqual(nightShares(three, [], { villaId: "b", checkIn: "2026-12-10", checkOut: "2026-12-20" }), [{ poolId: "p", members: ["a", "b", "c"], nights: 10 }]);
  // The night of the departure day is shared again.
  assert.deepEqual(nightShares(three, home, { villaId: "b", checkIn: "2026-12-15", checkOut: "2026-12-16" })[0]!.members, ["a", "b", "c"]);
});

test("a pool cost follows its day, a cost of the whole month the nights in the pool", () => {
  const cost = { poolId: "p", amountMinor: 900n, month: "2026-12" };
  assert.deepEqual(partOfCost(three, home, { ...cost, day: "2026-12-13" }, "a"), { minor: 0n, of: "" });
  assert.deepEqual(partOfCost(three, home, { ...cost, day: "2026-12-13" }, "b"), { minor: 450n, of: "1/2" });
  assert.deepEqual(partOfCost(three, home, { ...cost, day: "2026-12-20" }, "a"), { minor: 300n, of: "1/3" });
  assert.deepEqual(partOfCost(three, home, { ...cost, amountMinor: 9000n, day: null }, "a"), { minor: 2800n, of: "28 of 90 villa nights" });
  assert.deepEqual(partOfCost(three, [], { ...cost, day: null }, "a"), { minor: 300n, of: "1/3" });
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
