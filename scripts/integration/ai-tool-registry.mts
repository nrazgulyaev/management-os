// Shared read-only AI tool registry (src/lib/ai/tools) on a THROWAWAY local Postgres:
// MCP list parity, org isolation for EVERY tool (org A context never returns org B
// rows, even when the input smuggles B's org id), per-principal permission denials,
// digest tools scoped by ctx org, oversized results truncated, audit hook fired.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w7e \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/ai-tool-registry.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, tag } from "./_harness/world.mts";

// No network: any outbound fetch (LLM / webhook) would be a bug in a read-only registry.
globalThis.fetch = (async () => {
  throw new Error("network disabled in integration test");
}) as typeof fetch;

const A = await makeOrg("RegA", "management");
const B = await makeOrg("RegB", "developer");

const { listTools, callTool, getToolDefinition } = await import("../../src/lib/ai/tools/registry");
const { runToolDefinition } = await import("../../src/lib/ai/tools/core");
const { getToolsForAgent } = await import("../../src/lib/agents/tools/registry");
const route = await import("../../src/app/api/mcp/route");
const { generateApiKey } = await import("../../src/lib/development/server/api/api-key-helpers");

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const plus = (d: number) => new Date(Date.parse(today) + d * 86400e3).toISOString().slice(0, 10);
async function seed(orgId: string, mark: string, extraBookings = 0) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${orgId}, ${"p-" + mark + tag}, ${"Project " + mark}, 'Bali') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms)
                          values (${p.id}, ${"v-" + mark + tag}, ${"U-" + mark}, ${"Villa " + mark}, ${randomUUID()}, 'ready', 3) returning id`;
    const [g] = await tx`insert into guests (full_name, email, phone, organization_id) values (${"Guest " + mark}, ${"g-" + mark + "@x.test"}, '+62000', ${orgId}) returning id`;
    // Overlapping bookings predate the database ban; it is lifted on this throwaway database to seed them.
    await tx`alter table bookings drop constraint if exists bookings_no_overlap`;
    await tx`insert into bookings (villa_id, organization_id, guest_id, booking_code, status, check_in, check_out, nights, currency, gross_amount)
             values (${v.id}, ${orgId}, ${g.id}, ${"BK-" + mark + "-1-" + tag}, 'confirmed', ${today}, ${plus(3)}, 3, 'USD', 900)`;
    for (let i = 0; i < extraBookings; i++) {
      await tx`insert into bookings (villa_id, organization_id, guest_id, booking_code, status, check_in, check_out, nights, currency, gross_amount)
               values (${v.id}, ${orgId}, ${g.id}, ${"BK-" + mark + "-x" + i + "-" + tag}, 'confirmed', ${today}, ${plus(1)}, 1, 'USD', 100)`;
    }
    await tx`insert into turnovers (villa_id, turnover_date, status) values (${v.id}, ${today}, 'todo')`;
    await tx`insert into maintenance_tickets (ticket_code, villa_id, title, description, issue_category, severity, status)
             values (${"MT-" + mark + "-" + tag}, ${v.id}, ${"Pool pump " + mark}, 'x', 'pool', 'p0', 'open')`;
    await tx`insert into operation_tasks (task_code, villa_id, organization_id, title, category, status, due_at)
             values (${"T-" + mark + "-" + tag}, ${v.id}, null, ${"Fix gate " + mark}, 'maintenance', 'open', now() - interval '1 day')`;
    const [o] = await tx`insert into owners (organization_id, display_name) values (${orgId}, ${"Owner " + mark}) returning id`;
    await tx`insert into owner_statements (statement_code, owner_id, villa_id, period_id, management_model, currency, gross_revenue_minor, net_payout_minor, organization_id, period_month, owner_state, status)
             values (${"ST-" + mark + "-" + tag}, ${o.id}, ${v.id}, ${randomUUID()}, 'individual', 'USD', 150000, 100000, null, ${today.slice(0, 7) + "-01"}, 'disputed', 'issued')`;
    await tx`insert into payout_lines (owner_id, amount_minor, currency, status, organization_id) values (${o.id}, 100000, 'USD', 'pending', ${orgId})`;
    await tx`insert into capital_calls (project_id, organization_id, ref, kind, issued_at, due_at, total_usd, status)
             values (${p.id}, ${orgId}, ${"CC-" + mark + "-" + tag}, 'construction', now(), now() + interval '14 days', 50000, 'issued')`;
  });
}
await seed(A.orgId, "A");
await seed(B.orgId, "SECRETB", 3);

const mcpCtx = (orgId: string, scopes = ["mcp:read"]) => ({ organizationId: orgId, principal: { kind: "mcp" as const, scopes } });
const userCtx = (orgId: string, perms: string[]) => ({
  organizationId: orgId,
  principal: { kind: "user" as const, userId: "u-" + tag, hasPermission: (p: string) => perms.includes(p) },
});
const ALL_READ = ["villas.read", "bookings.read", "operations.read", "maintenance.read", "owner_statement.read", "finance.read", "projects.read", "crm_tasks.read"];

// ---- MCP list parity (route goes through the registry) ----
const key = generateApiKey("test");
await sql`insert into api_keys (organization_id, key_label, key_type, key_prefix, key_hash, key_last_4, scopes, created_by)
          values (${A.orgId}, 'reg test', 'test', ${key.prefix}, ${key.hash}, ${key.last4}, ${["mcp:read"]}, ${A.userId})`;
const res = await route.POST(new Request("http://localhost/api/mcp", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key.fullKey}` },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
}));
const wire = ((await res.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name).sort();
const LEGACY = ["who_am_i", "get_playbook", "list_villas", "search_bookings", "get_day_movements", "find_booking_conflicts", "list_turnovers",
  "list_maintenance_tickets", "list_tasks", "list_owner_statements", "list_payouts", "get_attention_list", "list_units", "list_leads",
  "list_payment_schedule", "list_capital_calls"].sort();
check("MCP tools/list names == legacy 16", JSON.stringify(wire) === JSON.stringify(LEGACY), wire.join(","));
check("registry listTools(mcp) == wire list", JSON.stringify(listTools(mcpCtx(A.orgId)).map((d) => d.name).sort()) === JSON.stringify(wire));

// ---- org isolation: every MCP-exposed tool, A ctx, input smuggling B's org ----
const names = listTools(mcpCtx(A.orgId)).map((d) => d.name);
let leaks = 0;
let errors = 0;
for (const n of names) {
  const r = await callTool(n, { organizationId: B.orgId, org: B.orgId }, mcpCtx(A.orgId));
  if (!r.ok) errors++;
  if (r.text.includes("SECRETB") || r.text.includes(B.orgId)) leaks++;
}
check("no tool returns org B rows for org A ctx (16 tools)", leaks === 0 && errors === 0, `leaks=${leaks} errors=${errors}`);
const aVillas = await callTool("list_villas", {}, mcpCtx(A.orgId));
const bVillas = await callTool("list_villas", {}, mcpCtx(B.orgId));
check("A sees Villa A only", aVillas.text.includes("Villa A") && !aVillas.text.includes("SECRETB"));
check("B sees Villa SECRETB only", bVillas.text.includes("SECRETB") && !bVillas.text.includes("Villa A"));
const bAtt = await callTool("get_attention_list", {}, mcpCtx(B.orgId));
check("B attention has no A rows", !bAtt.text.includes("MT-A") && !bAtt.text.includes("ST-A"));

// ---- in-app user principal: permissions ----
const full = userCtx(A.orgId, ALL_READ);
const fullNames = listTools(full).map((d) => d.name);
check("user with all read perms sees the 16 + 6 digest tools", fullNames.length === 22, String(fullNames.length));
const noFin = await callTool("list_payouts", {}, userCtx(A.orgId, ["bookings.read"]));
check("user without finance.read denied list_payouts", !noFin.ok && noFin.code === "forbidden", noFin.text);
const okFin = await callTool("list_payouts", {}, userCtx(A.orgId, ["finance.read"]));
check("user with finance.read gets A payouts", okFin.ok && okFin.text.includes("Owner A") && !okFin.text.includes("SECRETB"));
const none = userCtx(A.orgId, []);
check("user with no perms only sees who_am_i/get_playbook", JSON.stringify(listTools(none).map((d) => d.name).sort()) === JSON.stringify(["get_playbook", "who_am_i"]));
const who = await callTool("who_am_i", {}, none);
check("who_am_i for user: org A, no scopes leaked", who.ok && who.text.includes("RegA") && !who.text.includes("mcp:read"), who.text.slice(0, 120));
// MCP key without scope
const noScope = await callTool("list_villas", {}, mcpCtx(A.orgId, ["projects:read"]));
check("MCP principal without mcp:read denied", !noScope.ok && noScope.code === "forbidden");
// product scoping
const mgmtOnly = listTools({ ...mcpCtx(A.orgId), products: ["mgmt"] }).map((d) => d.name);
check("products=[mgmt] hides dev tools", !mgmtOnly.includes("list_units") && mgmtOnly.includes("list_payouts"));
const hiddenCall = await callTool("list_units", {}, { ...mcpCtx(A.orgId), products: ["mgmt"] });
check("calling a hidden-product tool is forbidden", hiddenCall.code === "forbidden");

// ---- digest tools: org from ctx (agent principal + AI SDK adapter) ----
const digestA = await callTool("get_bookings_for_date", { date: today, orgId: B.orgId }, { organizationId: A.orgId, principal: { kind: "agent", agentCode: "daily_digest_mgmt", userId: A.userId } });
check("digest tool ok for agent principal", digestA.ok, digestA.text.slice(0, 160));
check("digest tool scoped to org A (1 arrival, no B rows)", !digestA.text.includes("SECRETB") && !digestA.text.includes(B.orgId) && digestA.text.includes('"checkInsCount":1'), digestA.text.slice(0, 200));
const digestB = await callTool("get_bookings_for_date", { date: today }, { organizationId: B.orgId, principal: { kind: "agent", agentCode: "daily_digest_mgmt", userId: B.userId } });
check("digest differs per org (B has 4 arrivals)", digestA.text !== digestB.text, `${digestA.text.slice(0, 80)} | ${digestB.text.slice(0, 80)}`);
const digestOverMcp = await callTool("get_bookings_for_date", { date: today }, mcpCtx(A.orgId, ["*"]));
check("digest tool not callable over MCP", digestOverMcp.code === "forbidden");
const aiTools = getToolsForAgent("daily_digest_mgmt", { orgId: A.orgId, userId: A.userId, date: today });
const exec = (aiTools.get_bookings_for_date as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute;
const viaSdk = JSON.stringify(await exec({ date: today }, { toolCallId: "t", messages: [] }));
check("AI SDK adapter executes registry tool for org A", viaSdk.length > 2 && !viaSdk.includes("SECRETB"), viaSdk.slice(0, 160));
const sdkBad = JSON.stringify(await exec({ date: "nope" }, { toolCallId: "t", messages: [] }));
check("AI SDK adapter returns {error} for invalid input (no throw)", sdkBad.includes("error"), sdkBad);

// ---- oversized result is truncated; audit hook fires ----
const events: Array<{ tool: string; truncated: boolean; ok: boolean; organizationId: string }> = [];
const big = await runToolDefinition(
  {
    name: "big_probe", title: "big", description: "big", inputShape: {}, product: "both", readOnly: true,
    execute: async () => ({ rows: await sql`select g as i, repeat('z', 80) as pad from generate_series(1, 5000) g` }),
  },
  { ...mcpCtx(A.orgId), onCall: (e) => events.push(e) },
  {},
);
check("oversized DB result truncated + valid JSON", big.truncated && big.text.length <= 60_000 && !!JSON.parse(big.text).truncated, String(big.text.length));
await callTool("list_villas", {}, { ...mcpCtx(A.orgId), onCall: (e) => events.push(e) });
check("audit hook fired with org + tool", events.length === 2 && events[1].tool === "list_villas" && events[1].organizationId === A.orgId && events[1].ok);
check("only registered tools resolve", getToolDefinition("list_villas") !== undefined && (await callTool("no_such_tool", {}, mcpCtx(A.orgId))).code === "unknown_tool");

// ---- read-only: no rows were written by any of the above ----
const [counts] = await sql`select (select count(*) from bookings where organization_id = ${A.orgId})::int as b, (select count(*) from payout_lines where organization_id = ${A.orgId})::int as p`;
check("registry calls wrote nothing (bookings=1, payouts=1)", counts.b === 1 && counts.p === 1);

done();
