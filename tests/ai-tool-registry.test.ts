/**
 * Shared AI tool registry — pure/static guarantees (no DB, no network):
 * schema validation, scope + permission filtering, read-only, org never in
 * input, result capping, MCP tool-name stability.
 * Run: npx tsx --test tests/ai-tool-registry.test.ts
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import type { AnyToolDefinition, ToolContext } from "../src/lib/ai/tools/core";

// `server-only` throws outside the Next react-server condition; neutralise it
// for this test, then load the modules (dynamic import so it runs after).
const M = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const origLoad = M._load;
M._load = function (request: string, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return origLoad.call(this, request, ...rest);
};
type Core = typeof import("../src/lib/ai/tools/core");
type Reg = typeof import("../src/lib/ai/tools/registry");
let accessDenied: Core["accessDenied"], capResult: Core["capResult"], runToolDefinition: Core["runToolDefinition"], validateInput: Core["validateInput"];
let MAX_RESULT_CHARS: number;
let allToolDefinitions: Reg["allToolDefinitions"], callTool: Reg["callTool"], getToolDefinition: Reg["getToolDefinition"], listTools: Reg["listTools"];
before(async () => {
  const core = await import("../src/lib/ai/tools/core");
  const reg = await import("../src/lib/ai/tools/registry");
  ({ accessDenied, capResult, runToolDefinition, validateInput, MAX_RESULT_CHARS } = core);
  ({ allToolDefinitions, callTool, getToolDefinition, listTools } = reg);
});

const ORG = "00000000-0000-0000-0000-00000000000a";
const mcp = (scopes: string[], products?: Array<"mgmt" | "dev">): ToolContext => ({
  organizationId: ORG,
  principal: { kind: "mcp", scopes },
  products,
});
const user = (perms: string[]): ToolContext => ({
  organizationId: ORG,
  principal: { kind: "user", userId: "u1", hasPermission: (p) => perms.includes(p) },
});

// The 16 names the connector exposed before the registry existed.
const LEGACY_MCP_TOOLS = [
  "who_am_i", "get_playbook", "list_villas", "search_bookings", "get_day_movements",
  "find_booking_conflicts", "list_turnovers", "list_maintenance_tickets", "list_tasks",
  "list_owner_statements", "list_payouts", "get_attention_list", "list_units", "list_leads",
  "list_payment_schedule", "list_capital_calls",
];

test("MCP exposes exactly the legacy tool names", () => {
  const names = listTools(mcp(["mcp:read"])).map((d) => d.name).sort();
  assert.deepEqual(names, [...LEGACY_MCP_TOOLS].sort());
});

test("digest tools are app-only, not exposed over MCP", () => {
  assert.ok(allToolDefinitions().some((d) => d.name === "get_bookings_for_date"));
  assert.equal(listTools(mcp(["*"])).some((d) => d.name.endsWith("_for_date")), false);
});

test("names are unique", () => {
  const names = allToolDefinitions().map((d) => d.name);
  assert.equal(new Set(names).size, names.length);
});

test("all READ tools are read-only and take no org/tenant input (draft tools: tests/ai-draft-tools.test.ts)", () => {
  for (const d of allToolDefinitions()) {
    if (d.kind === "draft") {
      assert.match(d.name, /^draft_/, d.name);
      assert.equal(d.mcpScope, "mcp:draft", d.name);
      for (const key of Object.keys(d.inputShape)) assert.doesNotMatch(key, /org|tenant|account/i, `${d.name}.${key}`);
      continue;
    }
    assert.equal(d.readOnly, true, d.name);
    for (const key of Object.keys(d.inputShape)) {
      assert.doesNotMatch(key, /org|tenant|account/i, `${d.name}.${key}`);
    }
    assert.doesNotMatch(d.name, /^(create|update|delete|set|send|mark|approve|cancel|issue|write|insert|remove)/, d.name);
  }
});

test("definitions contain no write SQL", () => {
  const src = readFileSync(new URL("../src/lib/ai/tools/definitions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|ALTER\s+TABLE)\b/i);
});

test("every query-backed tool anchors on ctx.organizationId", () => {
  const src = readFileSync(new URL("../src/lib/ai/tools/definitions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /input\.org|args\.org|organizationId\s*:\s*input/);
});

test("MCP scope: missing scope is denied, * and mcp:read allowed", () => {
  const d = getToolDefinition("list_villas")!;
  assert.match(accessDenied(d, mcp(["projects:read"]))!, /Missing scope/);
  assert.equal(accessDenied(d, mcp(["mcp:read"])), null);
  assert.equal(accessDenied(d, mcp(["*"])), null);
  assert.equal(listTools(mcp(["projects:read"])).length, 0);
});

test("product scope filters tools by enabled products", () => {
  const mgmtOnly = listTools(mcp(["mcp:read"], ["mgmt"])).map((d) => d.name);
  assert.ok(mgmtOnly.includes("search_bookings"));
  assert.ok(!mgmtOnly.includes("list_units"));
  assert.ok(mgmtOnly.includes("who_am_i"));
  const devOnly = listTools(mcp(["mcp:read"], ["dev"])).map((d) => d.name);
  assert.ok(devOnly.includes("list_leads") && !devOnly.includes("list_payouts"));
});

test("in-app user needs the tool's permissions (all of them)", () => {
  const d = getToolDefinition("list_payouts")!;
  assert.match(accessDenied(d, user(["bookings.read"]))!, /Missing permission: finance.read/);
  assert.equal(accessDenied(d, user(["finance.read"])), null);
  const att = getToolDefinition("get_attention_list")!;
  assert.ok(accessDenied(att, user(["operations.read"])));
  assert.equal(accessDenied(att, user(["operations.read", "maintenance.read", "owner_statement.read", "finance.read"])), null);
  // A user with no read permissions only sees the permission-free tools.
  assert.deepEqual(listTools(user([])).map((d) => d.name).sort(), ["get_playbook", "who_am_i"]);
});

test("input validation: bad values rejected, unknown keys (incl. organizationId) stripped", () => {
  const d = getToolDefinition("list_villas")!;
  assert.throws(() => validateInput(d, { limit: 1000 }), /limit/);
  assert.throws(() => validateInput(d, { limit: "5" }), /limit/);
  assert.throws(() => validateInput(d, { search: "x".repeat(200) }), /search/);
  const clean = validateInput(d, { search: "a", organizationId: "evil", org: "evil" });
  assert.deepEqual(clean, { search: "a" });
  const dd = getToolDefinition("search_bookings")!;
  assert.throws(() => validateInput(dd, { from: "tomorrow" }), /YYYY-MM-DD/);
});

test("runToolDefinition takes org from ctx, ignores input org, caps and audits", async () => {
  let seenOrg = "";
  const events: unknown[] = [];
  const fake: AnyToolDefinition = {
    name: "fake",
    title: "fake",
    description: "fake",
    inputShape: {},
    product: "both",
    readOnly: true,
    execute: async (ctx) => {
      seenOrg = ctx.organizationId;
      return { rows: Array.from({ length: 5000 }, (_, i) => ({ i, pad: "x".repeat(50) })) };
    },
  };
  const ctx = { ...mcp(["mcp:read"]), onCall: (e: unknown) => events.push(e) } as ToolContext;
  const r = await runToolDefinition(fake, ctx, { organizationId: "other-org" });
  assert.equal(seenOrg, ORG);
  assert.equal(r.ok, true);
  assert.equal(r.truncated, true);
  assert.ok(r.text.length <= MAX_RESULT_CHARS);
  assert.doesNotThrow(() => JSON.parse(r.text));
  assert.equal((events[0] as { truncated: boolean }).truncated, true);
});

test("execution errors become a generic tool error (no internals leaked); audit hook failure is swallowed", async () => {
  const boom: AnyToolDefinition = {
    name: "boom", title: "b", description: "b", inputShape: {}, product: "both", readOnly: true,
    execute: async () => { throw new Error("relation \"secret_table\" does not exist"); },
  };
  const ctx = { ...mcp(["*"]), onCall: () => { throw new Error("hook"); } } as ToolContext;
  const origErr = console.error;
  console.error = () => undefined;
  const r = await runToolDefinition(boom, ctx, {});
  console.error = origErr;
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.text, /secret_table/);
});

test("capResult: small passes through, non-array giant gets a valid truncated JSON", () => {
  assert.deepEqual(capResult({ a: 1 }), { text: '{"a":1}', truncated: false });
  const big = capResult({ s: "y".repeat(MAX_RESULT_CHARS * 2) });
  assert.equal(big.truncated, true);
  assert.ok(big.text.length <= MAX_RESULT_CHARS);
  JSON.parse(big.text);
  assert.equal(capResult({ n: 10n }).text, '{"n":"10"}');
});

test("callTool: unknown tool and forbidden surfaces never execute", async () => {
  const unknown = await callTool("drop_everything", {}, mcp(["*"]));
  assert.equal(unknown.code, "unknown_tool");
  const digestOverMcp = await callTool("get_bookings_for_date", { date: "2026-01-01" }, mcp(["*"]));
  assert.equal(digestOverMcp.code, "forbidden");
  const noScope = await callTool("list_villas", {}, mcp(["x"]));
  assert.equal(noScope.code, "forbidden");
});

test("chat agents get no tools unless allowlisted; allowlist names exist in the registry", async () => {
  const { AGENT_TOOL_ACCESS, getToolsForAgent } = await import("../src/lib/agents/tools/registry");
  assert.deepEqual(Object.keys(getToolsForAgent("some_chat_agent", { orgId: ORG, userId: "u" })), []);
  for (const names of Object.values(AGENT_TOOL_ACCESS)) {
    for (const n of names) assert.ok(getToolDefinition(n), n);
  }
  const digest = getToolsForAgent("daily_digest_mgmt", { orgId: ORG, userId: "u" });
  assert.deepEqual(Object.keys(digest).sort(), [...AGENT_TOOL_ACCESS.daily_digest_mgmt].sort());
  // A user without finance.read does not get the financial tool in chat.
  const chat = getToolsForAgent("daily_digest_mgmt", { orgId: ORG, userId: "u", hasPermission: (p) => p === "bookings.read" });
  assert.deepEqual(Object.keys(chat), ["get_bookings_for_date"]);
});
