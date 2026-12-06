/**
 * PLAT-5 — requests hung to Vercel's 300s limit (37 in a week, clustered per
 * instance) while the DB answered in ms with a 30s statement_timeout: the
 * wait was client-side (stalled pooled connection). Every top-level query is
 * now bounded by a watchdog that cancels it, fails the request fast and
 * recycles the pool.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createWatchedClient,
  DbQueryStallError,
  guardPendingQuery,
} from "../src/lib/db/query-watchdog";

class FakeQuery {
  cancelled = false;
  valuesCalled = false;
  constructor(private readonly outcome: "hang" | { value: unknown } | { error: Error }) {}
  then(onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
    const o = this.outcome;
    const p =
      o === "hang"
        ? new Promise(() => {})
        : "value" in o
          ? Promise.resolve(o.value)
          : Promise.reject(o.error);
    return p.then(onF, onR);
  }
  cancel() {
    this.cancelled = true;
  }
  values() {
    this.valuesCalled = true;
    return this;
  }
}

test("a hung query is cancelled and rejected with DbQueryStallError; onStall fires once", async () => {
  const q = new FakeQuery("hang");
  const stalls: string[] = [];
  guardPendingQuery(q, "select  *\n from bookings", { timeoutMs: 30, onStall: (i) => stalls.push(i.queryHead) });
  await assert.rejects(Promise.resolve(q), (e: unknown) => e instanceof DbQueryStallError && /select \* from bookings/.test((e as Error).message));
  assert.equal(q.cancelled, true);
  assert.deepEqual(stalls, ["select * from bookings"]);
});

test("normal results and server errors pass through untouched", async () => {
  const ok = guardPendingQuery(new FakeQuery({ value: [{ a: 1 }] }), "q", { timeoutMs: 1000, onStall: () => assert.fail("no stall") });
  assert.deepEqual(await ok, [{ a: 1 }]);
  const boom = new Error("canceling statement due to statement timeout");
  const bad = guardPendingQuery(new FakeQuery({ error: boom }), "q", { timeoutMs: 1000, onStall: () => assert.fail("no stall") });
  await assert.rejects(Promise.resolve(bad), (e) => e === boom);
});

test("proxy guards unsafe(), keeps .values() identity, forwards options, follows pool swaps", async () => {
  const makeClient = (tag: string) => {
    const fn = (() => tag) as unknown as Record<string, unknown> & (() => string);
    fn.options = { parsers: {}, serializers: {}, tag };
    fn.unsafe = () => new FakeQuery({ value: tag });
    fn.begin = function (this: { options: { tag: string } }) {
      return this.options.tag;
    };
    return fn;
  };
  let current = makeClient("A");
  const watched = createWatchedClient(() => current, { timeoutMs: 1000, onStall: () => {} }) as unknown as {
    unsafe: (q: string) => FakeQuery;
    options: { tag: string };
    begin: () => string;
  };
  const pending = watched.unsafe("select 1");
  assert.equal(pending.values(), pending, "drizzle calls .values() and awaits the same object");
  assert.equal(await pending, "A");
  assert.equal(watched.options.tag, "A");
  current = makeClient("B");
  assert.equal(await watched.unsafe("select 1"), "B");
  assert.equal(watched.begin(), "B", "methods are bound to the current pool");
});

test("db client: drizzle runs through the watchdog above the 30s server timeout and recycles the pool", () => {
  const c = readFileSync("src/lib/db/client.ts", "utf8");
  assert.match(c, /drizzle\(watched, \{ schema \}\)/);
  assert.match(c, /createWatchedClient\(\(\) => global\.__arconique_pg__!/);
  const ms = Number(/const QUERY_WATCHDOG_MS = ([\d_]+);/.exec(c)?.[1]?.replace(/_/g, ""));
  assert.ok(ms > 30_000 && ms < 300_000, `watchdog ${ms}ms must sit between statement_timeout and the function limit`);
  assert.match(c, /Object\.assign\(next\.options\.parsers, old\.options\.parsers\)/);
  assert.match(c, /Object\.assign\(next\.options\.serializers, old\.options\.serializers\)/);
  assert.match(c, /old\.end\(\{ timeout: 5 \}\)/);
});
