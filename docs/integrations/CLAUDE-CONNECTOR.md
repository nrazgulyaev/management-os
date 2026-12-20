# Arconique OS connector for Claude (MCP)

Remote MCP server at `POST /api/mcp` (Streamable HTTP, stateless, JSON responses). Read-only.

## How a customer connects
1. Management OS: **Settings → Claude connector**. Development OS: **Settings → API keys → Claude connector**.
   Needs the `integrations.write` permission (super_admin, director, operations_manager).
2. **Create connector key**: an org API key with the single scope `mcp:read`, 120 req/min. Shown once.
3. Paste the generated config:
   - Claude Code: `claude mcp add --transport http arconique-os https://<host>/api/mcp --header "Authorization: Bearer <key>"`
   - Claude Desktop: `claude_desktop_config.json` entry using `npx mcp-remote <url> --header Authorization:${AUTH_HEADER}`.
   - claude.ai (web, desktop app, mobile): Settings → Connectors → Add custom connector → paste
     `https://<host>/api/mcp` → sign in → **Allow**. No key — OAuth 2.1 (below).

## OAuth 2.1 (claude.ai) — migration 0206
- Discovery: `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728) and
  `/.well-known/oauth-authorization-server` (RFC 8414); `/api/mcp` 401s carry
  `WWW-Authenticate: Bearer resource_metadata="…"`. Middleware passes `/.well-known/*` like `/api/*`.
- `POST /api/oauth/register` — dynamic client registration (public clients only; redirect URIs https,
  or http on loopback; per-IP + global hourly caps).
- `/auth/claude-connect` — authorization endpoint + consent screen (sign-in required; only
  `integrations.write` holders can allow). Org + user come from the session.
- `POST /api/oauth/token` — `authorization_code` (PKCE S256 required, code single-use 10 min; a replayed
  code revokes the grant) and `refresh_token` (rotating, 30 days). Access tokens `arq_oat_…`, 1 hour.
- `POST /api/oauth/revoke` (RFC 7009). Settings lists live connections with **Disconnect**.
- A token works only while its grant is unrevoked and the user is still active in the same org.
- Only SHA-256 hashes of codes/tokens are stored.

## Security model
- `Authorization: Bearer <org API key>` → `authenticateApiRequest` (hash lookup, active/expiry, scope `mcp:read`
  or `mcp:write`/`*`, per-key rate limits). 401 carries `WWW-Authenticate`.
- The key's `organization_id` is the only tenant the tools can see. No tool accepts an org id.
  Queries anchor through villa → project → organization (same anchors as `lib/tenancy/ownership.ts`);
  nullable stamped `organization_id` columns fall back to their villa/project.
- Every tool is annotated `readOnlyHint: true`; there are no INSERT/UPDATE statements in `lib/mcp/`.
- Guest/lead contact details (email, phone) are never returned — names only.
- Free text is returned as data; server instructions tell the model not to follow it.
- Key-based requests are logged in `api_request_log` (`endpoint = mcp:<method>[:<tool>]`); OAuth
  connections record consent/disconnect in `audit_events` and `last_used_at` on the grant.
- API-key create/rotate/revoke now require `integrations.write` (was: any internal user).

## Tools (v1)
`who_am_i`, `get_playbook`, `get_attention_list`, `list_villas`, `search_bookings`, `get_day_movements`,
`find_booking_conflicts`, `list_turnovers`, `list_maintenance_tickets`, `list_tasks`,
`list_owner_statements`, `list_payouts`, `list_units`, `list_leads`, `list_payment_schedule`,
`list_capital_calls`.

## Tests
`tests/mcp-oauth-pure.test.ts` (unit); `scripts/integration/mcp-oauth.mts` (24 checks: discovery,
registration, consent roles, PKCE, refresh rotation, code replay, cross-org disconnect, deactivated
user); `scripts/integration/mcp-connector.mts` (local throwaway Postgres only): auth gate, handshake, every
tool, org A vs org B isolation, ignored `organizationId` argument, invalid input, request logging.

## Next
- Write tools only under the two-step `confirm` + `idempotency_key` contract in `docs/AI-WRITE-SAFETY.md`.
