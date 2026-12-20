import test from "node:test";
import assert from "node:assert/strict";
import {
  drainPhotoQueue,
  resetFailedPhotos,
  summarizeQueue,
  backoffMs,
  newClientId,
  type PhotoStore,
  type QueuedPhotoState,
  type UploadOutcome,
} from "../src/lib/development/client/photo-drain";

function fakeStore(initial: QueuedPhotoState[]) {
  const m = new Map(initial.map((p) => [p.id, { ...p }]));
  const store: PhotoStore<QueuedPhotoState> = {
    list: async () => [...m.values()].map((p) => ({ ...p })),
    remove: async (id) => void m.delete(id),
    update: async (id, patch) => {
      const cur = m.get(id);
      if (cur) m.set(id, { ...cur, ...patch });
    },
  };
  return { store, m };
}

test("deletes only after confirmed success", async () => {
  const { store, m } = fakeStore([{ id: "a" }, { id: "b" }]);
  const r = await drainPhotoQueue({
    store,
    upload: async (p): Promise<UploadOutcome> =>
      p.id === "a" ? { kind: "ok" } : { kind: "retry", reason: "503" },
  });
  assert.deepEqual(r, { uploaded: 1, failed: 1, skipped: 0 });
  assert.equal(m.has("a"), false);
  assert.equal(m.get("b")?.attempts, 1);
  assert.ok(m.get("b")?.nextAttemptAt);
});

test("thrown uploader error is a retry, photo kept", async () => {
  const { store, m } = fakeStore([{ id: "a" }]);
  await drainPhotoQueue({
    store,
    upload: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(m.get("a")?.lastError, "network down");
  assert.equal(m.get("a")?.failed, undefined);
});

test("backoff skips until due, ignoreBackoff overrides", async () => {
  let t = 1_000_000;
  const { store } = fakeStore([{ id: "a" }]);
  const fail = async (): Promise<UploadOutcome> => ({ kind: "retry", reason: "x" });
  await drainPhotoQueue({ store, upload: fail, now: () => t });
  const r2 = await drainPhotoQueue({ store, upload: fail, now: () => t });
  assert.equal(r2.skipped, 1);
  t += backoffMs(1) + 1;
  const r3 = await drainPhotoQueue({ store, upload: fail, now: () => t });
  assert.equal(r3.failed, 1);
  const r4 = await drainPhotoQueue({
    store,
    upload: async () => ({ kind: "ok" }),
    now: () => t,
    ignoreBackoff: true,
  });
  assert.equal(r4.uploaded, 1);
});

test("permanent failure and max attempts mark failed, never delete", async () => {
  const { store, m } = fakeStore([{ id: "p" }, { id: "q", attempts: 7 }]);
  await drainPhotoQueue({
    store,
    upload: async (p) =>
      p.id === "p" ? { kind: "permanent", reason: "not found" } : { kind: "retry", reason: "x" },
  });
  assert.equal(m.get("p")?.failed, true);
  assert.equal(m.get("q")?.failed, true);
  const r = await drainPhotoQueue({ store, upload: async () => ({ kind: "ok" }) });
  assert.equal(r.skipped, 2);
  assert.equal(m.size, 2);
  assert.deepEqual(summarizeQueue([...m.values()]), { total: 2, waiting: 0, failed: 2 });
  assert.equal(await resetFailedPhotos(store), 2);
  const r2 = await drainPhotoQueue({ store, upload: async () => ({ kind: "ok" }) });
  assert.equal(r2.uploaded, 2);
  assert.equal(m.size, 0);
});

test("backoff is exponential and capped", () => {
  assert.equal(backoffMs(1), 5000);
  assert.equal(backoffMs(2), 10000);
  assert.equal(backoffMs(30), 15 * 60_000);
});

test("newClientId yields a v4 uuid", () => {
  assert.match(newClientId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
