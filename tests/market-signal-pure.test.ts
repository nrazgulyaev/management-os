import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BALI_AREAS, mapLocationToArea } from "../src/lib/market-signal/areas-pure";
import {
  MAX_METRICS_PER_AREA,
  extractJsonRpcMessages,
  flattenNumericMetrics,
  parseToolText,
  pickResult,
  toolResultText,
} from "../src/lib/market-signal/mcp-pure";
import { fetchAreaSignals, marketSignalUrl } from "../src/lib/market-signal/mcp-client";

test("14 areas", () => assert.equal(BALI_AREAS.length, 14));

test("area mapping", () => {
  assert.equal(mapLocationToArea("Jl. Pantai Berawa, Canggu"), "Berawa");
  assert.equal(mapLocationToArea("Uluwatu, Bali"), "Uluwatu");
  assert.equal(mapLocationToArea("Pecatu"), "Uluwatu");
  assert.equal(mapLocationToArea("NUSA-DUA"), "Nusa Dua");
  assert.equal(mapLocationToArea(null, "Ubud center"), "Ubud");
  assert.equal(mapLocationToArea("Canggu", "Ubud"), "Canggu");
  assert.equal(mapLocationToArea("Jakarta"), null);
  assert.equal(mapLocationToArea("Cangguan"), null); // whole-word only
  assert.equal(mapLocationToArea("", undefined, null), null);
});

test("SSE and JSON bodies parse", () => {
  const msg = { jsonrpc: "2.0", id: 1, result: { ok: true } };
  assert.deepEqual(pickResult(extractJsonRpcMessages(JSON.stringify(msg)), 1), { ok: true });
  assert.deepEqual(pickResult(extractJsonRpcMessages(`event: message\ndata: ${JSON.stringify(msg)}\n\n`), 1), { ok: true });
  assert.equal(pickResult(extractJsonRpcMessages("garbage <html>")), null);
  assert.equal(pickResult(extractJsonRpcMessages(JSON.stringify({ id: 1, error: { code: 1 } })), 1), null);
});

test("flatten metrics defensively", () => {
  const m = flattenNumericMetrics({ a: { seekers: 5, budget: { median: 1000 } }, s: "x", n: null, inf: 1e99, list: [1, 2] });
  assert.deepEqual(m.map((x) => x.metric).sort(), ["a.budget.median", "a.seekers", "list.0", "list.1"]);
  const big: Record<string, number> = {};
  for (let i = 0; i < 200; i++) big["k" + i] = i;
  assert.equal(flattenNumericMetrics(big).length, MAX_METRICS_PER_AREA);
  assert.deepEqual(parseToolText("not json").metrics, []);
  assert.equal(parseToolText("x".repeat(20000)).raw.length, 8000);
  assert.equal(toolResultText({ content: [{ type: "text", text: "a" }, { type: "image" }] }), "a");
});

test("url env gating", () => {
  assert.equal(marketSignalUrl({} as unknown as NodeJS.ProcessEnv), null);
  assert.equal(marketSignalUrl({ MARKET_MAP_MCP_URL: "  " } as unknown as NodeJS.ProcessEnv), null);
  assert.equal(marketSignalUrl({ MARKET_MAP_MCP_URL: "ftp://x" } as unknown as NodeJS.ProcessEnv), null);
  assert.equal(marketSignalUrl({ MARKET_MAP_MCP_URL: "not a url" } as unknown as NodeJS.ProcessEnv), null);
  assert.ok(marketSignalUrl({ MARKET_MAP_MCP_URL: "https://x.test/mcp" } as unknown as NodeJS.ProcessEnv));
});

const realFetch = globalThis.fetch;
function stub(handler: (body: any) => Response | Promise<Response>) {
  globalThis.fetch = (async (_u: any, init: any) => handler(JSON.parse(init.body))) as typeof fetch;
}
const json = (o: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status: 200, headers });

test("client: happy path, per-area soft failures", async () => {
  stub((b) => {
    if (b.method === "initialize") return json({ jsonrpc: "2.0", id: b.id, result: {} }, { "mcp-session-id": "s1" });
    if (b.method === "notifications/initialized") return new Response("", { status: 202 });
    const area = b.params.arguments.area;
    if (area === "Ubud") return new Response("boom", { status: 500 });
    if (area === "Sanur") return json({ jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text: "no numbers here" }] } });
    return json({ jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text: JSON.stringify({ seekers_30d: 12, asking: { median_idr: 25000000 } }) }] } });
  });
  try {
    const r = await fetchAreaSignals("https://x.test/mcp", ["Canggu", "Ubud", "Sanur"]);
    assert.equal(r.ok, true);
    assert.equal(r.areas.length, 1);
    assert.equal(r.areas[0].area, "Canggu");
    assert.equal(r.errors.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("client: garbage, oversize, timeout, http error never throw", async () => {
  try {
    stub(() => new Response("<html>nope</html>", { status: 200 }));
    assert.equal((await fetchAreaSignals("https://x.test/mcp", ["Canggu"])).ok, false);

    stub(() => new Response("x", { status: 200, headers: { "content-length": String(10_000_000) } }));
    assert.equal((await fetchAreaSignals("https://x.test/mcp", ["Canggu"])).ok, false);

    stub(() => new Response("y".repeat(400 * 1024), { status: 200 }));
    assert.equal((await fetchAreaSignals("https://x.test/mcp", ["Canggu"])).ok, false);

    stub(() => new Response("", { status: 503 }));
    assert.equal((await fetchAreaSignals("https://x.test/mcp", ["Canggu"])).ok, false);

    globalThis.fetch = ((_u: any, init: any) =>
      new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))))) as typeof fetch;
    const t = await fetchAreaSignals("https://x.test/mcp", ["Canggu"], { timeoutMs: 30 });
    assert.equal(t.ok, false);
    assert.match(t.errors[0], /timeout/);

    globalThis.fetch = (async () => {
      throw new Error("network disabled");
    }) as typeof fetch;
    assert.equal((await fetchAreaSignals("https://x.test/mcp", ["Canggu"])).ok, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("migration is idempotent-style SQL", () => {
  const sql = readFileSync("drizzle/0229_market_signal.sql", "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS market_signal_snapshots/);
  assert.doesNotMatch(sql, /organization_id/);
});
