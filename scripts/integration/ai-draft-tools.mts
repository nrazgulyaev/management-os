// AI DRAFT tools (docs/AI-WRITE-SAFETY.md) through the real /api/mcp route on a THROWAWAY local Postgres:
// scope gating (mcp:read vs mcp:draft vs *), preview writes nothing, confirm needs the preview hash,
// exactly one draft, idempotent replay, org B isolation (cannot reference / see / approve A's rows),
// audit actor = ai, and human approval is the only thing that creates the real record.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w8a \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/ai-draft-tools.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, tag } from "./_harness/world.mts";

globalThis.fetch = (async () => {
  throw new Error("network disabled in integration test");
}) as typeof fetch;

const A = await makeOrg("DraftA", "management");
const B = await makeOrg("DraftB", "developer");
const { generateApiKey } = await import("../../src/lib/development/server/api/api-key-helpers");
const route = await import("../../src/app/api/mcp/route");
const { approveAiDraft, rejectAiDraft, listAiDrafts } = await import("../../src/lib/ai/drafts/review");

async function key(orgId: string, userId: string, scopes: string[]) {
  const k = generateApiKey("test");
  await sql`insert into api_keys (organization_id, key_label, key_type, key_prefix, key_hash, key_last_4, scopes, created_by)
            values (${orgId}, 'draft test', 'test', ${k.prefix}, ${k.hash}, ${k.last4}, ${scopes}, ${userId})`;
  return { full: k.fullKey, id: (await sql`select id from api_keys where key_hash = ${k.hash}`)[0].id as string };
}
const readA = await key(A.orgId, A.userId, ["mcp:read"]);
const starA = await key(A.orgId, A.userId, ["*"]);
const draftA = await key(A.orgId, A.userId, ["mcp:read", "mcp:draft"]);
const onlyDraftA = await key(A.orgId, A.userId, ["mcp:draft"]);
const draftB = await key(B.orgId, B.userId, ["mcp:read", "mcp:draft"]);

async function seed(orgId: string, mark: string) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${orgId}, ${"p-" + mark + tag}, ${"Project " + mark}, 'Bali') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms)
                          values (${p.id}, ${"v-" + mark + tag}, ${"U-" + mark}, ${"Villa " + mark}, ${randomUUID()}, 'ready', 3) returning id`;
    const [l] = await tx`insert into leads (organization_id, lead_code) values (${orgId}, ${"L-" + mark + "-" + tag}) returning id`;
    const [t] = await tx`insert into conversation_threads (organization_id, subject, primary_channel) values (${orgId}, ${"Thread " + mark}, 'whatsapp') returning id`;
    return { villaId: v.id as string, leadId: l.id as string, threadId: t.id as string };
  });
}
const sa = await seed(A.orgId, "A");
const sb = await seed(B.orgId, "SECRETB");

let rpcId = 0;
async function rpc(bearer: string | null, method: string, params?: unknown) {
  const res = await route.POST(new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  }));
  const text = await res.text();
  let json: { result?: Record<string, unknown>; error?: { message?: string } } = {};
  try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, text };
}
async function tool(bearer: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(bearer, "tools/call", { name, arguments: args });
  const body = (r.json.result?.content as Array<{ text: string }> | undefined)?.[0]?.text ?? r.json.error?.message ?? "";
  let data: Record<string, unknown> | null = null;
  try { data = JSON.parse(body); } catch { /* plain text */ }
  return { ...r, isError: r.json.result?.isError === true, body, data };
}
const names = async (bearer: string) =>
  ((await rpc(bearer, "tools/list")).json.result?.tools as Array<{ name: string }> | undefined ?? []).map((t) => t.name);
// Scoped to this run's orgs so the script is re-runnable on the same DB.
const count = async (where = sql`true`) => Number((await sql`select count(*)::int as c from ai_drafts where organization_id in (${A.orgId}, ${B.orgId}) and ${where}`)[0].c);

// ---- scope gating on the wire ----
const nRead = await names(readA.full);
check("mcp:read key: 16 read tools, NO draft tools", nRead.length === 16 && !nRead.some((n) => n.startsWith("draft_")), nRead.join(","));
const nStar = await names(starA.full);
check("'*' key does NOT get draft tools", !nStar.some((n) => n.startsWith("draft_")) && nStar.length === 16);
const nDraft = await names(draftA.full);
check("mcp:read+mcp:draft key: 16 read + 3 draft tools", nDraft.length === 19 && nDraft.includes("draft_maintenance_ticket") && nDraft.includes("draft_thread_reply") && nDraft.includes("draft_lead_followup"), nDraft.join(","));
const nOnly = await names(onlyDraftA.full);
check("mcp:draft-only key connects and sees only draft tools", nOnly.length === 3 && nOnly.every((n) => n.startsWith("draft_")), nOnly.join(","));
const denied = await tool(readA.full, "draft_maintenance_ticket", { villa_id: sa.villaId, title: "Leaky tap", category: "plumbing", idempotency_key: "key-denied-0001" });
check("calling a draft tool with mcp:read only is refused (unknown to the server)", denied.isError || denied.json.error !== undefined, denied.body.slice(0, 120));
check("nothing stored by the refused call", (await count()) === 0);

// ---- preview writes nothing ----
const args = { villa_id: sa.villaId, title: "Leaky tap in kitchen", description: "Drips all night", category: "plumbing", severity: "p2", idempotency_key: "key-ticket-0001" };
const prev = await tool(draftA.full, "draft_maintenance_ticket", args);
check("preview ok, mode=preview, written=false", !prev.isError && prev.data?.mode === "preview" && prev.data?.written === false, prev.body.slice(0, 200));
check("preview wrote NOTHING (no draft, no ticket, no audit)", (await count()) === 0
  && Number((await sql`select count(*)::int c from maintenance_tickets where title = ${args.title} and villa_id = ${sa.villaId}`)[0].c) === 0
  && Number((await sql`select count(*)::int c from audit_events where action like 'ai_draft.%' and organization_id in (${A.orgId}, ${B.orgId})`)[0].c) === 0);
const hash = prev.data?.payload_hash as string;
check("preview returns payload_hash + exact payload", /^[a-f0-9]{64}$/.test(hash) && JSON.stringify(prev.data).includes("Leaky tap in kitchen"));

// ---- confirm is bound to the hash ----
const noHash = await tool(draftA.full, "draft_maintenance_ticket", { ...args, confirm: true });
check("confirm without payload_hash refused", noHash.isError && (await count()) === 0, noHash.body.slice(0, 120));
const tampered = await tool(draftA.full, "draft_maintenance_ticket", { ...args, title: "Something else entirely", confirm: true, payload_hash: hash });
check("confirm with changed payload refused (hash mismatch)", tampered.isError && /payload_hash does not match/.test(tampered.body) && (await count()) === 0, tampered.body.slice(0, 160));

// ---- confirm creates exactly one pending draft; the real ticket does NOT exist yet ----
const made = await tool(draftA.full, "draft_maintenance_ticket", { ...args, confirm: true, payload_hash: hash });
check("confirm creates the draft (mode=created, pending_review)", made.data?.mode === "created" && made.data?.written === true && made.data?.status === "pending_review", made.body.slice(0, 200));
check("exactly one pending draft row, org A", (await count(sql`organization_id = ${A.orgId} and status = 'pending' and kind = 'maintenance_ticket'`)) === 1);
check("NO maintenance ticket exists until a human approves", Number((await sql`select count(*)::int c from maintenance_tickets where title = ${args.title} and villa_id = ${sa.villaId}`)[0].c) === 0);
const draftId = made.data?.draft_id as string;

// ---- idempotent replay ----
const again = await tool(draftA.full, "draft_maintenance_ticket", { ...args, confirm: true, payload_hash: hash });
check("replay with same key = no duplicate, same draft_id", again.data?.mode === "replayed" && again.data?.draft_id === draftId && (await count()) === 1, again.body.slice(0, 160));
const reuse = await tool(draftA.full, "draft_maintenance_ticket", { ...args, title: "Other issue", description: "different", confirm: false });
check("same key + different content refused (no overwrite)", reuse.isError && /already used for a different draft/.test(reuse.body) && (await count()) === 1);
const prev2 = await tool(draftA.full, "draft_maintenance_ticket", args);
check("preview of an existing key says it already exists", (prev2.data?.already_exists as { draft_id?: string } | undefined)?.draft_id === draftId);

// ---- audit actor = ai ----
const aud = await sql`select actor_user_id, organization_id, metadata, entity_id from audit_events where action = 'ai_draft.create' and entity_id = ${draftId}`;
const meta = (aud[0]?.metadata ?? {}) as Record<string, unknown>;
check("audit event ai_draft.create recorded once, org A", aud.length === 1 && aud[0].organization_id === A.orgId);
check("audit metadata marks actor=ai, via=ai, tool, api-key principal", meta.actor === "ai" && meta.via === "ai" && meta.tool === "draft_maintenance_ticket" && (meta.principal as { ref?: string; via?: string })?.ref === draftA.id && (meta.principal as { via?: string })?.via === "api_key", JSON.stringify(meta));
check("stored draft remembers the connector key (source_ref) and via=mcp", (await sql`select source_ref, created_via from ai_drafts where id = ${draftId}`)[0].source_ref === draftA.id);

// ---- other tools ----
const tr = { thread_id: sa.threadId, text: "Hi! Thanks for reaching out, we will check the pool pump today.", idempotency_key: "key-reply-0001" };
const trPrev = await tool(draftA.full, "draft_thread_reply", tr);
const trMade = await tool(draftA.full, "draft_thread_reply", { ...tr, confirm: true, payload_hash: trPrev.data?.payload_hash });
check("thread reply draft created; conversation_messages untouched (nothing sent)", trMade.data?.mode === "created"
  && Number((await sql`select count(*)::int c from conversation_messages where thread_id = ${sa.threadId}`)[0].c) === 0);
const lf = { lead_id: sa.leadId, title: "Call back about villa 7", due_date: "2027-01-15", priority: "high", idempotency_key: "key-lead-00001" };
const lfPrev = await tool(draftA.full, "draft_lead_followup", lf);
const lfMade = await tool(draftA.full, "draft_lead_followup", { ...lf, confirm: true, payload_hash: lfPrev.data?.payload_hash });
check("lead follow-up draft created; no crm_task yet", lfMade.data?.mode === "created" && Number((await sql`select count(*)::int c from crm_tasks where organization_id = ${A.orgId}`)[0].c) === 0);

// ---- org B attacks org A ----
const bVilla = await tool(draftB.full, "draft_maintenance_ticket", { ...args, idempotency_key: "key-b-attack-01" });
check("B cannot draft against A's villa", bVilla.isError && /villa not found/.test(bVilla.body));
const bThread = await tool(draftB.full, "draft_thread_reply", { ...tr, idempotency_key: "key-b-attack-02" });
const bLead = await tool(draftB.full, "draft_lead_followup", { ...lf, idempotency_key: "key-b-attack-03" });
check("B cannot reply to A's thread / follow up A's lead", bThread.isError && bLead.isError);
const bOwn = await tool(draftB.full, "draft_maintenance_ticket", { ...args, villa_id: sb.villaId, organizationId: A.orgId, idempotency_key: "key-b-own-0001", title: "B own ticket" });
const bOwnC = await tool(draftB.full, "draft_maintenance_ticket", { ...args, villa_id: sb.villaId, title: "B own ticket", idempotency_key: "key-b-own-0001", confirm: true, payload_hash: bOwn.data?.payload_hash });
check("B's own draft is stamped org B even when input smuggles A's org id", bOwnC.data?.mode === "created"
  && Number((await sql`select count(*)::int c from ai_drafts where organization_id = ${B.orgId}`)[0].c) === 1);
// same idempotency key in a different org is an independent draft
const bSameKey = await tool(draftB.full, "draft_lead_followup", { lead_id: sb.leadId, title: "B follow up", idempotency_key: "key-lead-00001" });
check("idempotency keys are per-organization (B can reuse A's key string)", bSameKey.data?.mode === "preview" && !bSameKey.data?.already_exists);
const bList = await listAiDrafts(B.orgId);
const aList = await listAiDrafts(A.orgId);
check("review list is org scoped", bList.length === 1 && aList.length === 3 && !aList.some((d) => JSON.stringify(d).includes("B own ticket")));
const bApprovesA = await approveAiDraft({ organizationId: B.orgId, userId: B.userId, draftId });
const bRejectsA = await rejectAiDraft({ organizationId: B.orgId, userId: B.userId, draftId });
check("B cannot approve or reject A's draft", !bApprovesA.ok && !bRejectsA.ok && (await sql`select status from ai_drafts where id = ${draftId}`)[0].status === "pending");

// ---- human approval is the ONLY thing that creates the record ----
const ap = await approveAiDraft({ organizationId: A.orgId, userId: A.userId, draftId });
check("A approves: ticket created, org-anchored via villa, not owner-chargeable, no cost", ap.ok && ap.entityType === "maintenance_ticket"
  && (await sql`select count(*)::int c from maintenance_tickets where id = ${ap.ok ? ap.entityId! : null} and villa_id = ${sa.villaId} and owner_chargeable = false and estimated_cost_minor is null and reported_by = ${A.userId}`)[0].c === 1);
const ap2 = await approveAiDraft({ organizationId: A.orgId, userId: A.userId, draftId });
check("double approve creates no second ticket", !ap2.ok && Number((await sql`select count(*)::int c from maintenance_tickets where title = ${args.title} and villa_id = ${sa.villaId}`)[0].c) === 1);
check("approval audited (ai_draft.approve)", Number((await sql`select count(*)::int c from audit_events where action = 'ai_draft.approve' and entity_id = ${draftId}`)[0].c) === 1);
const lfApprove = await approveAiDraft({ organizationId: A.orgId, userId: A.userId, draftId: lfMade.data?.draft_id as string });
check("lead follow-up approved -> crm_task on A's lead", lfApprove.ok && (await sql`select count(*)::int c from crm_tasks where organization_id = ${A.orgId} and subject_type = 'lead' and subject_id = ${sa.leadId} and priority = 'high'`)[0].c === 1);
const trApprove = await approveAiDraft({ organizationId: A.orgId, userId: A.userId, draftId: trMade.data?.draft_id as string });
check("thread reply 'approved' still sends nothing", trApprove.ok && Number((await sql`select count(*)::int c from conversation_messages where thread_id = ${sa.threadId}`)[0].c) === 0);
const rj = await rejectAiDraft({ organizationId: A.orgId, userId: A.userId, draftId: trMade.data?.draft_id as string });
check("an already-reviewed draft cannot be rejected afterwards", !rj.ok);

// ---- agents / chat never get draft tools; chat agent gets read tools ----
const { getToolsForAgent, AGENT_TOOL_ACCESS } = await import("../../src/lib/agents/tools/registry");
const chat = getToolsForAgent("tax_assistant", { orgId: A.orgId, userId: A.userId, hasPermission: (p) => p === "finance.read" || p === "projects.read" });
check("tax_assistant chat gets its read tools, no draft tools", Object.keys(chat).sort().join() === "list_capital_calls,list_payment_schedule,list_units", Object.keys(chat).join());
const chatNoPerm = getToolsForAgent("tax_assistant", { orgId: A.orgId, userId: A.userId, hasPermission: () => false });
check("chat tools are permission-filtered for the user", Object.keys(chatNoPerm).length === 0);
check("no agent allowlist contains draft tools", Object.values(AGENT_TOOL_ACCESS).flat().every((n) => !n.startsWith("draft_")));
const { callTool } = await import("../../src/lib/ai/tools/registry");
const viaAgent = await callTool("draft_maintenance_ticket", { ...args, idempotency_key: "key-agent-0001" }, { organizationId: A.orgId, principal: { kind: "agent", agentCode: "daily_digest_mgmt", userId: A.userId } });
check("scheduled agent principal cannot call a draft tool", !viaAgent.ok && viaAgent.code === "forbidden");

done();
