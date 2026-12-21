import { test } from "node:test";
import assert from "node:assert/strict";
import { splitReceiptAcrossCommitments } from "../src/lib/development/capital-call-split";

const sum = (s: { cents: bigint }[]) => s.reduce((n, x) => n + x.cents, 0n);

test("single commitment gets everything", () => {
  const r = splitReceiptAcrossCommitments(12345n, [{ id: "a", committedUsdMinor: 100n }]);
  assert.deepEqual(r, [{ commitmentId: "a", cents: 12345n }]);
});

test("pro-rata 7:3, exact", () => {
  const r = splitReceiptAcrossCommitments(400000n, [
    { id: "b", committedUsdMinor: 3_000_000n },
    { id: "a", committedUsdMinor: 7_000_000n },
  ]);
  assert.equal(sum(r), 400000n);
  assert.equal(r.find((x) => x.commitmentId === "a")!.cents, 280000n);
  assert.equal(r.find((x) => x.commitmentId === "b")!.cents, 120000n);
});

test("remainder cents go to the largest commitment and the total is always exact", () => {
  for (const total of [1n, 2n, 3n, 10n, 10001n, 999_999_999_999n]) {
    const r = splitReceiptAcrossCommitments(total, [
      { id: "x", committedUsdMinor: 3n },
      { id: "y", committedUsdMinor: 3n },
      { id: "z", committedUsdMinor: 7n },
    ]);
    assert.equal(sum(r), total, `total ${total}`);
    assert.ok(r.every((s) => s.cents > 0n));
  }
  const r = splitReceiptAcrossCommitments(10n, [
    { id: "x", committedUsdMinor: 3n },
    { id: "z", committedUsdMinor: 7n },
  ]);
  assert.equal(r[0]!.commitmentId, "z"); // largest first, absorbs the remainder
});

test("deterministic on ties (id order)", () => {
  const a = splitReceiptAcrossCommitments(5n, [
    { id: "b", committedUsdMinor: 1n },
    { id: "a", committedUsdMinor: 1n },
  ]);
  const b = splitReceiptAcrossCommitments(5n, [
    { id: "a", committedUsdMinor: 1n },
    { id: "b", committedUsdMinor: 1n },
  ]);
  assert.deepEqual(a, b);
  assert.equal(sum(a), 5n);
});

test("degenerate: zero committed USD -> first commitment takes all", () => {
  const r = splitReceiptAcrossCommitments(77n, [
    { id: "a", committedUsdMinor: 0n },
    { id: "b", committedUsdMinor: 0n },
  ]);
  assert.equal(sum(r), 77n);
  assert.equal(r.length, 1);
});

test("nothing to split", () => {
  assert.deepEqual(splitReceiptAcrossCommitments(0n, [{ id: "a", committedUsdMinor: 1n }]), []);
  assert.deepEqual(splitReceiptAcrossCommitments(5n, []), []);
});
