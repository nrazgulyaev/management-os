// Market signal (benchmark #14) on a THROWAWAY local Postgres (after
// drizzle/0229_market_signal.sql): job no-ops without env, stores snapshots
// from a STUBBED MCP idempotently per day, fails soft, and the org-scoped
// readers (project areas, villa area) never leak across orgs.
// Run: see docs in other integration scripts (env -i ... DATABASE_URL=...t_w8e).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, tag } from "./_harness/world.mts";

const realCalls: string[] = [];
globalThis.fetch = (async (url: string | URL) => {
  realCalls.push(String(url));
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const { runDevOsMarketSignalSnapshot } = await import("../../src/lib/development/server/cron/market-signal-job.ts");
const ms = await import("../../src/lib/market-signal/server/market-signal.ts");

const handle = { id: null, jobKey: "dev_os_market_signal_snapshot", event: async () => undefined } as never;
const A = await makeOrg("MsA", "developer");
const B = await makeOrg("MsB", "developer");
await sql`delete from market_signal_snapshots where source = 'market_map'`;
const count = async () => Number((await sql`select count(*)::int c from market_signal_snapshots`)[0].c);

// 1. disabled -> no-op, no network
delete process.env.MARKET_MAP_MCP_URL;
let out = await runDevOsMarketSignalSnapshot(handle);
check("disabled: skipped", out.status === "skipped");
check("disabled: nothing stored", (await count()) === 0);
check("disabled: no network", realCalls.length === 0);

// 2. stubbed MCP
process.env.MARKET_MAP_MCP_URL = "https://mcp.stub.test/mcp";
let failUbud = false;
let toolCalls = 0;
globalThis.fetch = (async (_u: string | URL, init: RequestInit) => {
  const b = JSON.parse(String(init.body));
  if (b.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: {} }), { status: 200 });
  if (b.method !== "tools/call") return new Response("", { status: 202 });
  toolCalls++;
  const area = b.params.arguments.area as string;
  if (failUbud && area === "Ubud") return new Response("x", { status: 500 });
  const text = JSON.stringify({ area, seekers_30d: area.length * 10, asking: { median_idr: 25_000_000 } });
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text }] } }), { status: 200 });
}) as typeof fetch;

out = await runDevOsMarketSignalSnapshot(handle);
check("job success", out.status === "success", out.summary);
const rows1 = await count();
check("14 areas x (2 metrics + raw) stored", rows1 === 14 * 3, String(rows1));
const raw = (await sql`select raw from market_signal_snapshots where metric='_raw' and area='Canggu'`)[0].raw;
check("raw stored capped jsonb", typeof raw?.text === "string" && raw.text.length <= 8000);

out = await runDevOsMarketSignalSnapshot(handle);
check("same-day rerun idempotent (no new rows)", (await count()) === rows1);

// 3. partial failure is soft; yesterday's data is kept
await sql`update market_signal_snapshots set fetched_on = fetched_on - 1`; // pretend yesterday
failUbud = true;
out = await runDevOsMarketSignalSnapshot(handle);
check("partial_success when one area fails", out.status === "partial_success", out.summary);
check("failed area gets no row today", Number((await sql`select count(*)::int c from market_signal_snapshots where area='Ubud' and fetched_on = (now() at time zone 'Asia/Makassar')::date`)[0].c) === 0);
const ubud = await ms.getLatestAreaSignal("Ubud");
check("reader falls back to Ubud's last good snapshot", !!ubud && ubud.metrics.length === 2);

// 4. total failure / garbage never throws
globalThis.fetch = (async () => new Response("<html>", { status: 200 })) as typeof fetch;
out = await runDevOsMarketSignalSnapshot(handle);
check("garbage -> failed, no throw", out.status === "failed");
globalThis.fetch = (async () => {
  throw new Error("down");
}) as typeof fetch;
out = await runDevOsMarketSignalSnapshot(handle);
check("network down -> failed, no throw", out.status === "failed");
delete process.env.MARKET_MAP_MCP_URL;

// 5. org-scoped readers
const { pA, pB, vA, vB } = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mk = async (org: string, name: string, loc: string) =>
    (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"ms" + name + tag + Math.floor(Math.random() * 1e6)}, ${name}, ${loc}) returning id`)[0].id as string;
  const mv = async (project: string) =>
    (await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${project}, ${"v" + tag + Math.floor(Math.random() * 1e6)}, ${"U" + Math.floor(Math.random() * 1e6)}, ${randomUUID()}) returning id`)[0].id as string;
  const pA = await mk(A.orgId, "AlphaVillas", "Jl. Berawa, Canggu");
  await mk(A.orgId, "Nowhere", "Jakarta");
  const pB = await mk(B.orgId, "BetaVillas", "Uluwatu");
  return { pA, pB, vA: await mv(pA), vB: await mv(pB) };
});
const areasA = await ms.listOrgProjectAreas(A.orgId);
check("org A sees only its mapped area", areasA.length === 1 && areasA[0].area === "Berawa" && areasA[0].projects[0] === "AlphaVillas" && !JSON.stringify(areasA).includes("BetaVillas"));
const areasB = await ms.listOrgProjectAreas(B.orgId);
check("org B sees only Uluwatu", areasB.length === 1 && areasB[0].area === "Uluwatu");
check("villa area: own villa maps", (await ms.getVillaArea(A.orgId, vA)) === "Berawa");
check("ATTACK: org B reads org A villa -> null", (await ms.getVillaArea(B.orgId, vA)) === null);
check("ATTACK: org A reads org B villa -> null", (await ms.getVillaArea(A.orgId, vB)) === null);
check("unknown villa id -> null", (await ms.getVillaArea(A.orgId, randomUUID())) === null);
void pA; void pB;

await sql`delete from market_signal_snapshots where source = 'market_map'`;
done();
