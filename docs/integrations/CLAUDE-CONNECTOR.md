# Arconique OS connector for Claude (MCP)

Remote MCP server at `POST /api/mcp` (Streamable HTTP, stateless, JSON responses). Read-only.

## How a customer connects
1. Management OS: **Settings → Claude connector**. Development OS: **Settings → API keys → Claude connector**.
   Needs the `integrations.write` permission (super_admin, director, operations_manager).
2. **Create connector key**: an org API key with the single scope `mcp:read`, 120 req/min. Shown once.
3. Paste the generated config:
   - Claude Code: `claude mcp add --transport http arconique-os https://<host>/api/mcp --header "Authorization: Bearer <key>"`
   - Claude Desktop: `claude_desktop_config.json` entry using `npx mcp-remote <url> --header Authorization:${AUTH_HEADER}`.
   - claude.ai web/mobile custom connectors need OAuth: **not built yet** (next step).

## Security model
- `Authorization: Bearer <org API key>` → `authenticateApiRequest` (hash lookup, active/expiry, scope `mcp:read`
  or `mcp:write`/`*`, per-key rate limits). 401 carries `WWW-Authenticate`.
- The key's `organization_id` is the only tenant the tools can see. No tool accepts an org id.
  Queries anchor through villa → project → organization (same anchors as `lib/tenancy/ownership.ts`);
  nullable stamped `organization_id` columns fall back to their villa/project.
- Every tool is annotated `readOnlyHint: true`; there are no INSERT/UPDATE statements in `lib/mcp/`.
- Guest/lead contact details (email, phone) are never returned — names only.
- Free text is returned as data; server instructions tell the model not to follow it.
- Each request is logged in `api_request_log` with `endpoint = mcp:<method>[:<tool>]`.
- API-key create/rotate/revoke now require `integrations.write` (was: any internal user).

## Tools (v1)
`who_am_i`, `get_playbook`, `get_attention_list`, `list_villas`, `search_bookings`, `get_day_movements`,
`find_booking_conflicts`, `list_turnovers`, `list_maintenance_tickets`, `list_tasks`,
`list_owner_statements`, `list_payouts`, `list_units`, `list_leads`, `list_payment_schedule`,
`list_capital_calls`.

## Tests
`scripts/integration/mcp-connector.mts` (local throwaway Postgres only): auth gate, handshake, every
tool, org A vs org B isolation, ignored `organizationId` argument, invalid input, request logging.

## Next
- OAuth 2.1 (authorization server + `/.well-known/oauth-protected-resource`) so claude.ai custom connectors work.
- Write tools only under the two-step `confirm` + `idempotency_key` contract in `docs/AI-WRITE-SAFETY.md`.
