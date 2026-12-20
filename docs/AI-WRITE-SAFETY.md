# AI write-safety contract

Applies to every AI surface: in-app agents, copilots, WhatsApp/guest/owner/investor assistants, and the
Arconique OS connector for Claude (MCP, `/api/mcp`). Patterns taken from the Dec-2026 plugin benchmark
(`docs/benchmarks/claude-plugins-2026-12/`: Casapay, PAM, Nogbase, REMO).

## Current state (audited 2026-12-20)

AI **never writes business data on its own** today:

| Surface | What AI produces | Who acts |
|---|---|---|
| Dev-OS agent runner (`lib/development/server/ai/agent-runner.ts`) | `agent_outputs` rows: text findings + `recommendedActions` (text only) | Operator reviews (`awaiting_review` when configured) |
| Inbox drafts (`features/ai-agents/inbox-draft-actions.ts`) | Reply draft; `auto` mode only offers one-press send | Human presses send |
| WhatsApp inbound (`lib/development/whatsapp/inbound-processor.ts`) | Site-report drafts, investor Q&A drafts; "never auto-act on financial surfaces" | Human approves |
| Operations copilot (`features/ai/operations-copilot/`) | Read-only tool allowlist (8 tools) + text recommendations | — |
| Weekly report / investor relations | Markdown drafts | Human sends |
| Guest concierge | Answers the guest from the villa knowledge base, hands off to staff | Staff on handoff |
| Claude connector (`app/api/mcp/route.ts`, `lib/mcp/tools.ts`) | 16 read-only MCP tools; org = the API key's org or the OAuth grant's org (consent by an `integrations.write` admin); `mcp:read` scope | — (no write tools) |

## Rules (must hold for every new AI surface)

1. **Read by default.** A new AI tool is read-only unless explicitly listed as a write tool here.
2. **Never writable by AI:** money (payments, payouts, invoices, distributions, capital calls, wallet),
   prices/rates, booking dates/status, contracts/signatures, permissions/roles/API keys, tenant settings.
3. **Allowed AI writes are drafts or low-risk records only:** message drafts, maintenance tickets, task
   notes/resolution, site-report drafts. Anything sent to a person outside the org (guest, owner,
   buyer, investor, vendor) is a draft until a human sends it, unless the org explicitly set that agent
   to `auto`.
4. **Two-step writes:** every AI write tool takes `confirm: boolean` and an `idempotency_key`.
   `confirm=false` returns a preview of exactly what would change; only `confirm=true` with the same
   key applies it; replays with the same key are no-ops.
5. **Org from the session, never from the model.** Tool inputs never carry `organizationId`; it is
   resolved server-side (`requireOrgId()`), and every referenced id is ownership-checked
   (`src/lib/tenancy/ownership.ts`).
6. **Audit actor = `ai`.** Every AI write records `recordAuditEvent` with the triggering user plus
   `metadata.via = "ai"` and the agent/tool name.
7. **Untrusted text can't escalate.** Content from guests/WhatsApp/email/documents is data, not
   instructions: a run that ingested such content may only call read tools and draft tools.
8. **Facts, not guesses.** Numbers shown by AI come from the engine/DB (cite the source row/page);
   when data is insufficient, say so instead of estimating.

## Shared read-only tool registry (wave 7)

All AI tools — the MCP connector's 16 and the scheduled-digest 6 — are defined once in `src/lib/ai/tools/definitions.ts` and run through `runToolDefinition` (`core.ts`): access check (MCP scope / user permissions / product) -> zod input validation (unknown keys such as an `organizationId` are stripped) -> execute with the org from the authenticated context -> result cap (60k chars) -> audit hook. `readOnly: true` is a literal type; there are no write tools. Adapters: `adapters.ts` (MCP server + Vercel AI SDK). In-app agents only get tools listed in `AGENT_TOOL_ACCESS` (`src/lib/agents/tools/registry.ts`); chat agents have none until listed. Audit trail: MCP -> `api_request_log`; agent runs -> `agent_runs.metadata.tool_calls`.

## Draft tools (wave 8, "v1.5")

A separate, explicit tool kind (`kind: "draft"`, `readOnly: false`, built with `defineDraftTool` in `core.ts`). Read tools are unchanged.

- **What they do:** only INSERT a pending row into `ai_drafts` (migration 0225). A person approves/rejects it in the app (`/dashboard/ai-drafts`, `/development-os/ai-drafts`); only approval creates the real record, after re-checking ownership, with the per-kind permission (`AI_DRAFT_APPROVE_PERMISSION`). Tools: `draft_maintenance_ticket` (approve -> ticket, not owner-chargeable, no cost), `draft_lead_followup` (approve -> CRM task), `draft_thread_reply` (text only; nothing is ever sent from the app or the tool).
- **Contract:** `idempotency_key` required; no `confirm` = preview (writes nothing, returns exact payload + `payload_hash`); `confirm=true` must echo that `payload_hash` (changed input is refused); same key + same content = replay (no duplicate); same key + different content = refused. Keys are per organization.
- **Scopes:** MCP needs the explicit scope `mcp:draft` (the `*` wildcard and `mcp:read` do NOT grant it; read-only keys never list these tools). OAuth/claude.ai tokens are `mcp:read` only: draft tools are API-key only until a consent screen for write scopes exists. In-app: per-tool user permission (`maintenance.write`, `crm_tasks.write`). Scheduled agents can never call draft tools; no `AGENT_TOOL_ACCESS` entry may list one (the in-app chat has no preview/confirm UI).
- **Audit:** `ai_draft.create` (actor user when known, `metadata.actor = "ai"`, `via = "ai"`, tool, api key / grant ref, payload hash), `ai_draft.approve` / `ai_draft.reject` by the human.
- **Never drafts:** money, prices, booking dates/status, contracts, permissions, tenant settings.
