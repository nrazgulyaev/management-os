/**
 * AI DRAFT tool contract (docs/AI-WRITE-SAFETY.md) — pure, no DB:
 * preview writes nothing, confirm needs the preview's payload hash, idempotent
 * replay, key reuse with other content is refused, scope/permission filtering,
 * scheduled agents never get draft tools.
 * Run: npx tsx --test tests/ai-draft-tools.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  accessDenied, defineDraftTool, draftPayloadHash, runToolDefinition, stableStringify,
  type AnyDraftToolDefinition, type ToolContext,
} from "../src/lib/ai/tools/core";

const ORG = "00000000-0000-0000-0000-00000000000a";
const store = new Map<string, { id: string; payloadHash: string; status: string }>();
let commits = 0;
let prepares = 0;

const fake: AnyDraftToolDefinition = defineDraftTool({
  name: "draft_fake",
  title: "Fake",
  description: "fake",
  product: "mgmt",
  permissions: ["maintenance.write"],
  draftKind: "maintenance_ticket",
  inputShape: { title: z.string().min(3) },
  prepare: async (_ctx, input) => {
    prepares++;
    return { payload: { title: String(input.title).trim() }, summary: `fake: ${input.title}` };
  },
  lookup: async (_ctx, key) => store.get(key) ?? null,
  commit: async (_ctx, a) => {
    commits++;
    const ex = store.get(a.key);
    if (ex) return { id: ex.id, created: false, payloadHash: ex.payloadHash };
    const rec = { id: `d-${commits}`, payloadHash: a.hash, status: "pending" };
    store.set(a.key, rec);
    return { id: rec.id, created: true };
  },
});

const mcp = (scopes: string[]): ToolContext => ({ organizationId: ORG, principal: { kind: "mcp", scopes } });
const user = (perms: string[]): ToolContext => ({
  organizationId: ORG,
  principal: { kind: "user", userId: "u1", hasPermission: (p) => perms.includes(p) },
});
const run = async (ctx: ToolContext, input: unknown) => {
  const r = await runToolDefinition(fake, ctx, input);
  return { ...r, json: r.ok ? JSON.parse(r.text) : null };
};
const hashOf = (title: string) => draftPayloadHash("draft_fake", { title });
const ctx = mcp(["mcp:draft"]);

test("hash is stable across key order and bound to the tool name", () => {
  assert.equal(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), stableStringify({ a: [2, { c: 2, d: 1 }], b: 1 }));
  assert.notEqual(draftPayloadHash("a", { x: 1 }), draftPayloadHash("b", { x: 1 }));
  assert.match(draftPayloadHash("a", { x: 1 }), /^[a-f0-9]{64}$/);
});

test("no confirm -> preview only, nothing written", async () => {
  const r = await run(ctx, { title: "Leaky tap", idempotency_key: "key-preview-1" });
  assert.equal(r.ok, true);
  assert.equal(r.json.mode, "preview");
  assert.equal(r.json.written, false);
  assert.equal(r.json.payload_hash, hashOf("Leaky tap"));
  assert.equal(commits, 0);
  assert.equal(store.size, 0);
});

test("confirm without / with wrong payload_hash is refused and writes nothing", async () => {
  const noHash = await run(ctx, { title: "Leaky tap", idempotency_key: "key-refuse-1", confirm: true });
  assert.equal(noHash.ok, false);
  const wrong = await run(ctx, { title: "Leaky tap", idempotency_key: "key-refuse-1", confirm: true, payload_hash: hashOf("Other text") });
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /payload_hash does not match/);
  assert.equal(commits, 0);
});

test("confirm with the preview hash creates exactly one draft; replay is a no-op", async () => {
  const a = await run(ctx, { title: "Broken gate", idempotency_key: "key-create-1", confirm: true, payload_hash: hashOf("Broken gate") });
  assert.equal(a.json.mode, "created");
  assert.equal(a.json.written, true);
  const b = await run(ctx, { title: "Broken gate", idempotency_key: "key-create-1", confirm: true, payload_hash: hashOf("Broken gate") });
  assert.equal(b.json.mode, "replayed");
  assert.equal(b.json.written, false);
  assert.equal(b.json.draft_id, a.json.draft_id);
  assert.equal(commits, 1);
});

test("same key with different content is refused (no overwrite)", async () => {
  const r = await run(ctx, { title: "Totally different", idempotency_key: "key-create-1", confirm: true, payload_hash: hashOf("Totally different") });
  assert.equal(r.ok, false);
  assert.match(r.text, /already used for a different draft/);
  assert.equal(commits, 1);
});

test("input smuggling an organizationId is stripped (never reaches prepare)", async () => {
  const seen: unknown[] = [];
  const spy = { ...fake, prepare: async (c: ToolContext, i: Record<string, unknown>) => { seen.push(i); return fake.prepare(c, i); } };
  const r = await runToolDefinition(spy, ctx, { title: "x y z", idempotency_key: "key-smuggle-1", organizationId: "evil", organization_id: "evil" });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(seen[0] as object), ["title"]);
});

test("scope filtering: mcp:read and * never see/call draft tools; mcp:draft does", () => {
  assert.match(accessDenied(fake, mcp(["mcp:read"]))!, /Missing scope: mcp:draft/);
  assert.match(accessDenied(fake, mcp(["*"]))!, /Missing scope: mcp:draft/);
  assert.equal(accessDenied(fake, mcp(["mcp:read", "mcp:draft"])), null);
});

test("app user needs the tool's permission; scheduled agents are always denied", () => {
  assert.match(accessDenied(fake, user([]))!, /Missing permission: maintenance.write/);
  assert.equal(accessDenied(fake, user(["maintenance.write"])), null);
  assert.match(accessDenied({ ...fake }, { organizationId: ORG, principal: { kind: "agent", agentCode: "x", userId: "u" } })!, /scheduled agents/);
});

test("denied call returns forbidden without running prepare", async () => {
  const before = prepares;
  const r = await run(mcp(["mcp:read"]), { title: "Nope nope", idempotency_key: "key-denied-1" });
  assert.equal(r.ok, false);
  assert.equal(r.code, "forbidden");
  assert.equal(prepares, before);
});

test("idempotency_key is required and shape-checked", async () => {
  assert.equal((await run(ctx, { title: "No key here" })).ok, false);
  assert.equal((await run(ctx, { title: "Bad key", idempotency_key: "short" })).ok, false);
  assert.equal((await run(ctx, { title: "Bad key", idempotency_key: "has spaces in key!" })).ok, false);
});

test("a draft tool without permissions cannot be declared", () => {
  assert.throws(() => defineDraftTool({ ...fake, permissions: [], inputShape: {} } as never));
});

test("registry: draft tools are separate kind, read tools unchanged", async () => {
  const Module = (await import("node:module")).default as unknown as { _load: (r: string, ...a: unknown[]) => unknown };
  const orig = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    return request === "server-only" ? {} : orig.call(this, request, ...rest);
  };
  const reg = await import("../src/lib/ai/tools/registry");
  const readOnlyScopes = reg.listTools(mcp(["mcp:read"])).map((d) => d.name);
  assert.equal(readOnlyScopes.length, 16);
  assert.ok(!readOnlyScopes.some((n) => n.startsWith("draft_")));
  const all = reg.listTools(mcp(["mcp:read", "mcp:draft"])).map((d) => d.name);
  assert.deepEqual(all.filter((n) => n.startsWith("draft_")).sort(), ["draft_lead_followup", "draft_maintenance_ticket", "draft_thread_reply"]);
  assert.ok(reg.allToolDefinitions().filter((d) => d.kind === "draft").every((d) => d.readOnly === false && d.permissions.length > 0));
  // chat agents get no draft tools
  const { AGENT_TOOL_ACCESS } = await import("../src/lib/agents/tools/registry");
  assert.ok(Object.values(AGENT_TOOL_ACCESS).flat().every((n) => !n.startsWith("draft_")));
});
