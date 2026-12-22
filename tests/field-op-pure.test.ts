import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOpError,
  coalesceTargets,
  drainFieldOps,
  effectiveStatus,
  isConflictError,
  nextSeq,
  overlayInspectionItems,
  resetFailedOps,
  sortOps,
  summarizeGroup,
  type FieldOp,
  type OpOutcome,
  type OpStore,
} from "../src/lib/development/client/field-op-pure";

function mk(over: Partial<FieldOp> & { id: string; seq: number }): FieldOp {
  return { kind: "inspection.item", group: "g1", owner: "u1", payload: {}, createdAt: "2026-12-21T00:00:00Z", ...over };
}
function store(initial: FieldOp[]) {
  const m = new Map(initial.map((o) => [o.id, { ...o }]));
  const s: OpStore = {
    list: async () => [...m.values()].map((o) => ({ ...o })),
    remove: async (id) => void m.delete(id),
    update: async (id, patch) => { const c = m.get(id); if (c) m.set(id, { ...c, ...patch }); },
  };
  return { s, m };
}
const ok: OpOutcome = { kind: "ok" };

test("ops run in seq order regardless of storage order", async () => {
  const { s } = store([mk({ id: "c", seq: 3 }), mk({ id: "a", seq: 1 }), mk({ id: "b", seq: 2 })]);
  const seen: string[] = [];
  await drainFieldOps({ store: s, handler: async (o) => (seen.push(o.id), ok) });
  assert.deepEqual(seen, ["a", "b", "c"]);
});

test("an op is removed only after the server confirmed it", async () => {
  const { s, m } = store([mk({ id: "a", seq: 1 }), mk({ id: "b", seq: 2 })]);
  const r = await drainFieldOps({ store: s, handler: async (o) => (o.id === "a" ? ok : { kind: "retry", reason: "boom" }) });
  assert.equal(r.synced, 1);
  assert.ok(!m.has("a") && m.has("b"));
  assert.equal(m.get("b")!.attempts, 1);
  assert.ok(m.get("b")!.nextAttemptAt);
});

test("replaying the same drain twice sends each op once (confirmed ops are gone)", async () => {
  const { s } = store([mk({ id: "a", seq: 1 }), mk({ id: "b", seq: 2 })]);
  let calls = 0;
  const h = async () => (calls++, ok);
  await drainFieldOps({ store: s, handler: h });
  await drainFieldOps({ store: s, handler: h });
  assert.equal(calls, 2);
});

test("complete waits for every earlier op of its group", async () => {
  const { s, m } = store([
    mk({ id: "i1", seq: 1 }),
    mk({ id: "i2", seq: 2 }),
    mk({ id: "done", seq: 3, kind: "inspection.complete", waitAll: true }),
    mk({ id: "other", seq: 4, group: "g2" }),
  ]);
  const seen: string[] = [];
  const r = await drainFieldOps({
    store: s,
    handler: async (o) => (seen.push(o.id), o.id === "i2" ? { kind: "retry", reason: "net" } : ok),
  });
  assert.deepEqual(seen, ["i1", "i2", "other"], "complete not attempted while i2 is unsynced");
  assert.ok(m.has("done") && m.has("i2"));
  assert.equal(r.skipped, 1);
});

test("complete waits for pending photos of its group, runs once they are gone", async () => {
  const { s } = store([mk({ id: "done", seq: 1, kind: "inspection.complete", waitAll: true })]);
  let calls = 0;
  await drainFieldOps({ store: s, handler: async () => (calls++, ok), pendingPhotoGroups: async () => ["g1"] });
  assert.equal(calls, 0);
  await drainFieldOps({ store: s, handler: async () => (calls++, ok), pendingPhotoGroups: async () => ["other"] });
  assert.equal(calls, 1);
});

test("a failed (permanent) op keeps blocking its completion until retried or discarded", async () => {
  const { s, m } = store([mk({ id: "i1", seq: 1 }), mk({ id: "done", seq: 2, kind: "inspection.complete", waitAll: true })]);
  await drainFieldOps({ store: s, handler: async (o) => (o.id === "i1" ? { kind: "permanent", reason: "This inspection is already closed.", conflict: true } : ok) });
  assert.equal(m.get("i1")!.failed, true);
  assert.equal(m.get("i1")!.conflict, true);
  assert.ok(m.has("done"));
  const seen: string[] = [];
  await drainFieldOps({ store: s, handler: async (o) => (seen.push(o.id), ok) });
  assert.equal(seen.length, 0, "failed op and its dependant are not retried automatically");
  assert.equal(await resetFailedOps(s), 1);
  await drainFieldOps({ store: s, handler: async (o) => (seen.push(o.id), ok), ignoreBackoff: true });
  assert.deepEqual(seen, ["i1", "done"]);
  assert.equal(m.size, 0);
});

test("a barrier (punch create) blocks later ops of its group only", async () => {
  const { s } = store([
    mk({ id: "create", seq: 1, kind: "punch.create", group: "s1", barrier: true }),
    mk({ id: "move", seq: 2, kind: "punch.transition", group: "s1" }),
    mk({ id: "create2", seq: 3, kind: "punch.create", group: "s2", barrier: true }),
  ]);
  const seen: string[] = [];
  await drainFieldOps({ store: s, handler: async (o) => (seen.push(o.id), o.id === "create" ? { kind: "retry", reason: "x" } : ok) });
  assert.deepEqual(seen, ["create", "create2"]);
});

test("network failure stops the pass; server retry does not", async () => {
  const a = store([mk({ id: "a", seq: 1 }), mk({ id: "b", seq: 2 })]);
  const seen: string[] = [];
  await drainFieldOps({ store: a.s, handler: async (o) => (seen.push(o.id), { kind: "retry", reason: "offline", network: true }) });
  assert.deepEqual(seen, ["a"]);
  const b = store([mk({ id: "a", seq: 1 }), mk({ id: "b", seq: 2 })]);
  const seen2: string[] = [];
  await drainFieldOps({ store: b.s, handler: async (o) => (seen2.push(o.id), { kind: "retry", reason: "busy" }) });
  assert.deepEqual(seen2, ["a", "b"]);
});

test("backoff skips until due; ignoreBackoff overrides; max attempts marks failed", async () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const { s, m } = store([mk({ id: "a", seq: 1, nextAttemptAt: "2026-12-21T10:05:00Z", attempts: 1 })]);
  let calls = 0;
  await drainFieldOps({ store: s, handler: async () => (calls++, ok), now: () => now });
  assert.equal(calls, 0);
  await drainFieldOps({ store: s, handler: async () => (calls++, { kind: "retry", reason: "x" }), now: () => now, ignoreBackoff: true, maxAttempts: 2 });
  assert.equal(calls, 1);
  assert.equal(m.get("a")!.failed, true);
});

test("skip outcome leaves the op untouched (wrong user)", async () => {
  const { s, m } = store([mk({ id: "a", seq: 1 })]);
  await drainFieldOps({ store: s, handler: async () => ({ kind: "skip" }) });
  assert.equal(m.get("a")!.attempts, undefined);
  assert.equal(m.get("a")!.failed, undefined);
});

test("coalescing: newer answer for the same item replaces the older unsent one", () => {
  const existing = [
    mk({ id: "old", seq: 1, coalesceKey: "item:1" }),
    mk({ id: "other", seq: 2, coalesceKey: "item:2" }),
    mk({ id: "otheruser", seq: 3, coalesceKey: "item:1", owner: "u2" }),
    mk({ id: "failed", seq: 4, coalesceKey: "item:1", failed: true }),
  ];
  assert.deepEqual(coalesceTargets(existing, { id: "new", owner: "u1", coalesceKey: "item:1" }), ["old"]);
  assert.deepEqual(coalesceTargets(existing, { id: "new", owner: "u1" }), []);
});

test("sortOps is stable on equal seq and nextSeq is strictly increasing", () => {
  assert.deepEqual(sortOps([mk({ id: "b", seq: 1 }), mk({ id: "a", seq: 1 })]).map((o) => o.id), ["a", "b"]);
  const a = nextSeq(0);
  const b = nextSeq(a);
  assert.ok(b > a);
  assert.ok(nextSeq(a + 10 ** 15) > a + 10 ** 15, "never goes behind the last seen seq (clock skew)");
});

test("overlay applies unsynced answers and photos over a stale server render", () => {
  const items = [
    { id: "i1", result: "pending", note: null, hasPhoto: false },
    { id: "i2", result: "pass", note: null, hasPhoto: false },
    { id: "i3", result: "pending", note: null, hasPhoto: false },
  ];
  const ops = [
    mk({ id: "o1", seq: 1, payload: { itemId: "i1", result: "fail", note: "leak" } }),
    mk({ id: "o2", seq: 2, payload: { itemId: "i1", result: "pass", note: null } }),
    mk({ id: "o3", seq: 3, owner: "u2", payload: { itemId: "i3", result: "fail" } }),
  ];
  const out = overlayInspectionItems(items, ops, [{ id: "p", metadata: { group: "g1", targetId: "i2" } }], "g1", "u1");
  assert.equal(out[0].result, "pass");
  assert.equal(out[1].hasPhoto, true);
  assert.equal(out[2].result, "pending", "another user's queued answer is not shown");
});

test("summarizeGroup counts waiting/failed, conflicts and per-item badges", () => {
  const ops = [
    mk({ id: "a", seq: 1, payload: { itemId: "i1" } }),
    mk({ id: "b", seq: 2, failed: true, conflict: true, lastError: "This inspection is already closed.", payload: { itemId: "i2" } }),
    mk({ id: "c", seq: 3, kind: "inspection.complete", waitAll: true }),
    mk({ id: "d", seq: 4, group: "g9" }),
  ];
  const photos = [{ id: "p", metadata: { group: "g1", targetId: "i3" } }];
  const s = summarizeGroup("g1", ops, photos, "u1");
  assert.equal(s.waiting, 3);
  assert.equal(s.failed, 1);
  assert.deepEqual(s.conflicts, ["This inspection is already closed."]);
  assert.ok(s.pendingItemIds.has("i1") && s.pendingItemIds.has("i3"));
  assert.equal(s.completionQueued, true);
});

test("summarizeGroup '*' scopes to one feature", () => {
  const ops = [mk({ id: "a", seq: 1, kind: "punch.create", group: "s1" }), mk({ id: "b", seq: 2, kind: "inspection.item", group: "g1" })];
  const photos = [{ id: "p", metadata: { group: "s1", target: "punch_item", targetClientId: "s1" } }, { id: "q", metadata: { group: "g1", target: "inspection_item" } }];
  const s = summarizeGroup("*", ops, photos, "u1", { kindPrefix: "punch.", photoTarget: "punch_item" });
  assert.equal(s.waiting, 2);
});

test("effectiveStatus follows queued transitions in order and ignores failed/other-group ones", () => {
  const ops = [
    mk({ id: "a", seq: 1, kind: "punch.transition", group: "s1", payload: { to: "in_progress" } }),
    mk({ id: "b", seq: 2, kind: "punch.transition", group: "s1", payload: { to: "ready_for_review" } }),
    mk({ id: "c", seq: 3, kind: "punch.transition", group: "s1", payload: { to: "closed" }, failed: true }),
    mk({ id: "d", seq: 4, kind: "punch.transition", group: "s2", payload: { to: "closed" } }),
  ];
  assert.equal(effectiveStatus("open", ops, "s1", "u1"), "ready_for_review");
  assert.equal(effectiveStatus("open", [], "s1"), "open");
});

test("error classification: conflicts and unknown-state errors", () => {
  assert.ok(isConflictError("This inspection is already closed."));
  assert.deepEqual(classifyOpError("This inspection is already closed.").kind, "permanent");
  assert.equal((classifyOpError("Snag is not synced yet, retrying.", { retry: true })).kind, "retry");
  assert.equal(classifyOpError("Item not found.").kind, "permanent");
  assert.equal(classifyOpError("weird transient thing").kind, "retry");
});

test("transport failures never turn into a permanent failure", async () => {
  const { s, m } = store([mk({ id: "a", seq: 1, attempts: 50 })]);
  await drainFieldOps({ store: s, handler: async () => { throw new Error("session ended"); } });
  assert.ok(!m.get("a")!.failed);
  assert.ok(m.get("a")!.nextAttemptAt);
});

test("a later status move of a snag waits for an earlier one that will be retried", async () => {
  const move = (id: string, seq: number, group = "s1") => mk({ id, seq, group, kind: "punch.transition" });
  const { s } = store([move("m1", 1), move("m2", 2), move("other", 3, "s2")]);
  const seen: string[] = [];
  await drainFieldOps({ store: s, handler: async (o) => (seen.push(o.id), o.id === "m1" ? { kind: "retry", reason: "busy" } : ok) });
  assert.deepEqual(seen, ["m1", "other"]);
});

test("a rejected status move does not hold the next one", async () => {
  const move = (id: string, seq: number) => mk({ id, seq, group: "s1", kind: "punch.transition" });
  const { s } = store([move("m1", 1), move("m2", 2)]);
  const seen: string[] = [];
  const handler = async (o: FieldOp): Promise<OpOutcome> => (seen.push(o.id), o.id === "m1" ? { kind: "permanent", reason: "no" } : ok);
  await drainFieldOps({ store: s, handler });
  assert.deepEqual(seen, ["m1", "m2"]);
});
