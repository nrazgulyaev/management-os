import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { oauthClients } from "@/lib/db/schema/oauth";
import {
  ACCESS_PREFIX,
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  OAUTH_SCOPE,
  REFRESH_PREFIX,
  REFRESH_TOKEN_TTL_SECONDS,
  isAllowedRedirectUri,
  isValidCodeChallenge,
  newSecret,
  sha256Hex,
  verifyPkceS256,
} from "./oauth-pure";

/**
 * OAuth 2.1 authorization server for the MCP connector (migration 0206).
 *
 * - Public clients only (PKCE S256 required, no client secrets).
 * - Codes are single-use, 10 min; a replayed code revokes the whole grant.
 * - Refresh tokens rotate: each use revokes the presented one.
 * - The org and user come from the signed-in consent session only; the
 *   client never supplies them.
 * - A token stays valid only while the grant is unrevoked AND the user is
 *   still active in the same org.
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

// ── Clients (RFC 7591 dynamic registration) ────────────────────────────────

export async function registerClient(args: {
  clientName: string;
  redirectUris: string[];
  ip: string | null;
}): Promise<{ clientId: string } | { error: string }> {
  const name = args.clientName.trim().slice(0, 100) || "MCP client";
  const uris = [...new Set(args.redirectUris)];
  if (uris.length === 0 || uris.length > 5 || !uris.every(isAllowedRedirectUri)) {
    return { error: "redirect_uris must be 1-5 https URLs (http only for localhost)" };
  }
  // Global brake against registration spam (public endpoint).
  const [recent] = rowsOf<{ n: number }>(
    await db().execute(
      sql`SELECT count(*)::int AS n FROM oauth_clients WHERE created_at > now() - interval '1 hour'`,
    ),
  );
  if ((recent?.n ?? 0) >= 300) return { error: "Too many registrations, try later" };

  const clientId = `arq_client_${newSecret().slice(0, 24)}`;
  await db().insert(oauthClients).values({
    clientId,
    clientName: name,
    redirectUris: uris,
    createdIp: args.ip,
  });
  return { clientId };
}

export async function getClient(clientId: string) {
  if (!clientId || clientId.length > 100) return null;
  const [c] = rowsOf<{ client_id: string; client_name: string; redirect_uris: string[] }>(
    await db().execute(
      sql`SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ${clientId}`,
    ),
  );
  return c ?? null;
}

// ── Authorization request validation (shared by page + server action) ──────

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

export type AuthorizeCheck =
  | {
      ok: true;
      clientId: string;
      clientName: string;
      redirectUri: string;
      codeChallenge: string;
      state: string | null;
    }
  // `redirectable` = safe to send the error back to redirect_uri.
  | { ok: false; error: string; redirectable: boolean; redirectUri?: string; state?: string | null };

export async function checkAuthorizeParams(p: AuthorizeParams): Promise<AuthorizeCheck> {
  const client = p.client_id ? await getClient(p.client_id) : null;
  if (!client) return { ok: false, error: "Unknown client", redirectable: false };
  const redirectUri =
    p.redirect_uri ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : undefined);
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) {
    return { ok: false, error: "Redirect URI is not registered for this client", redirectable: false };
  }
  const state = p.state ? p.state.slice(0, 1000) : null;
  const back = (error: string) => ({ ok: false as const, error, redirectable: true, redirectUri, state });
  if (p.response_type !== "code") return back("unsupported_response_type");
  if (p.code_challenge_method !== "S256" || !isValidCodeChallenge(p.code_challenge)) {
    return back("invalid_request");
  }
  if (p.scope && !p.scope.split(" ").every((s) => s === OAUTH_SCOPE || s === "")) {
    return back("invalid_scope");
  }
  return {
    ok: true,
    clientId: client.client_id,
    clientName: client.client_name,
    redirectUri,
    codeChallenge: p.code_challenge!,
    state,
  };
}

/** User approved: create the grant + a single-use code. */
export async function issueAuthorizationCode(args: {
  organizationId: string;
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const code = newSecret("arq_code_");
  await db().transaction(async (tx) => {
    const [g] = rowsOf<{ id: string }>(
      await tx.execute(sql`
        INSERT INTO oauth_grants (organization_id, user_id, client_id, scope)
        VALUES (${args.organizationId}, ${args.userId}, ${args.clientId}, ${OAUTH_SCOPE})
        RETURNING id`),
    );
    await tx.execute(sql`
      INSERT INTO oauth_auth_codes (code_hash, grant_id, client_id, redirect_uri, code_challenge, expires_at)
      VALUES (${sha256Hex(code)}, ${g.id}, ${args.clientId}, ${args.redirectUri}, ${args.codeChallenge},
              now() + make_interval(secs => ${AUTH_CODE_TTL_SECONDS}))`);
  });
  return code;
}

// ── Token endpoint ─────────────────────────────────────────────────────────

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

type TokenResult = { ok: true; body: TokenResponse } | { ok: false; error: string; description: string };

async function mintTokens(grantId: string): Promise<TokenResponse> {
  const access = newSecret(ACCESS_PREFIX);
  const refresh = newSecret(REFRESH_PREFIX);
  await db().execute(sql`
    INSERT INTO oauth_tokens (token_hash, kind, grant_id, expires_at) VALUES
      (${sha256Hex(access)}, 'access', ${grantId}, now() + make_interval(secs => ${ACCESS_TOKEN_TTL_SECONDS})),
      (${sha256Hex(refresh)}, 'refresh', ${grantId}, now() + make_interval(secs => ${REFRESH_TOKEN_TTL_SECONDS}))`);
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refresh,
    scope: OAUTH_SCOPE,
  };
}

async function revokeGrant(grantId: string, by: string | null = null) {
  await db().execute(sql`
    UPDATE oauth_grants SET revoked_at = now(), revoked_by = ${by}
     WHERE id = ${grantId} AND revoked_at IS NULL`);
  await db().execute(sql`
    UPDATE oauth_tokens SET revoked_at = now() WHERE grant_id = ${grantId} AND revoked_at IS NULL`);
}

/** Grant must be live and its user still active in the grant's org. */
const LIVE_GRANT = sql`
  g.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM app_users u
               WHERE u.id = g.user_id AND u.status = 'active'
                 AND u.organization_id = g.organization_id)`;

export async function exchangeAuthorizationCode(args: {
  code: string;
  clientId: string;
  redirectUri: string | null;
  codeVerifier: string;
}): Promise<TokenResult> {
  const bad = (description: string): TokenResult => ({ ok: false, error: "invalid_grant", description });
  // Atomically claim the code (single use).
  const claimed = rowsOf<{
    grant_id: string;
    client_id: string;
    redirect_uri: string;
    code_challenge: string;
    expired: boolean;
  }>(
    await db().execute(sql`
      UPDATE oauth_auth_codes SET used_at = now()
       WHERE code_hash = ${sha256Hex(args.code)} AND used_at IS NULL
      RETURNING grant_id, client_id, redirect_uri, code_challenge, (expires_at < now()) AS expired`),
  );
  const c = claimed[0];
  if (!c) {
    // Unknown or replayed. On replay, kill the grant (RFC 9700 §4.5).
    const [used] = rowsOf<{ grant_id: string }>(
      await db().execute(
        sql`SELECT grant_id FROM oauth_auth_codes WHERE code_hash = ${sha256Hex(args.code)}`,
      ),
    );
    if (used) await revokeGrant(used.grant_id);
    return bad("Code is invalid or already used");
  }
  if (c.expired) return bad("Code expired");
  if (c.client_id !== args.clientId) return bad("Code was issued to another client");
  if (args.redirectUri !== null && args.redirectUri !== c.redirect_uri) return bad("redirect_uri mismatch");
  if (!verifyPkceS256(args.codeVerifier, c.code_challenge)) return bad("PKCE verification failed");
  const [g] = rowsOf<{ id: string }>(
    await db().execute(sql`SELECT g.id FROM oauth_grants g WHERE g.id = ${c.grant_id} AND ${LIVE_GRANT}`),
  );
  if (!g) return bad("Authorization was revoked");
  return { ok: true, body: await mintTokens(g.id) };
}

export async function refreshAccessToken(args: { refreshToken: string; clientId: string }): Promise<TokenResult> {
  const bad = (description: string): TokenResult => ({ ok: false, error: "invalid_grant", description });
  const rotated = rowsOf<{ grant_id: string }>(
    await db().execute(sql`
      UPDATE oauth_tokens t SET revoked_at = now()
        FROM oauth_grants g
       WHERE t.token_hash = ${sha256Hex(args.refreshToken)} AND t.kind = 'refresh'
         AND t.revoked_at IS NULL AND t.expires_at > now()
         AND g.id = t.grant_id AND g.client_id = ${args.clientId} AND ${LIVE_GRANT}
      RETURNING t.grant_id`),
  );
  if (!rotated[0]) return bad("Refresh token is invalid, expired or revoked");
  return { ok: true, body: await mintTokens(rotated[0].grant_id) };
}

/** RFC 7009: revoke a token (and its whole grant). Always "succeeds". */
export async function revokeByToken(token: string): Promise<void> {
  const [t] = rowsOf<{ grant_id: string }>(
    await db().execute(sql`SELECT grant_id FROM oauth_tokens WHERE token_hash = ${sha256Hex(token)}`),
  );
  if (t) await revokeGrant(t.grant_id);
}

// ── Resource server: /api/mcp bearer check ─────────────────────────────────

export interface OAuthPrincipal {
  grantId: string;
  organizationId: string;
  userId: string;
  scopes: string[];
}

export async function verifyAccessToken(token: string): Promise<OAuthPrincipal | null> {
  if (!token.startsWith(ACCESS_PREFIX)) return null;
  const [r] = rowsOf<{ grant_id: string; organization_id: string; user_id: string; scope: string }>(
    await db().execute(sql`
      SELECT g.id AS grant_id, g.organization_id, g.user_id, g.scope
        FROM oauth_tokens t
        JOIN oauth_grants g ON g.id = t.grant_id
       WHERE t.token_hash = ${sha256Hex(token)} AND t.kind = 'access'
         AND t.revoked_at IS NULL AND t.expires_at > now()
         AND ${LIVE_GRANT}`),
  );
  if (!r) return null;
  void db()
    .execute(sql`UPDATE oauth_grants SET last_used_at = now() WHERE id = ${r.grant_id}`)
    .catch(() => undefined);
  return {
    grantId: r.grant_id,
    organizationId: r.organization_id,
    userId: r.user_id,
    scopes: r.scope.split(" ").filter(Boolean),
  };
}

// ── Settings page: list + revoke this org's connections ─────────────────────

export interface OAuthConnectionRow {
  id: string;
  clientName: string;
  userName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function listOrgConnections(organizationId: string): Promise<OAuthConnectionRow[]> {
  const rows = rowsOf<{
    id: string;
    client_name: string;
    user_name: string | null;
    created_at: string;
    last_used_at: string | null;
  }>(
    await db().execute(sql`
      SELECT g.id, c.client_name, u.full_name AS user_name,
             g.created_at::text AS created_at, g.last_used_at::text AS last_used_at
        FROM oauth_grants g
        JOIN oauth_clients c ON c.client_id = g.client_id
        LEFT JOIN app_users u ON u.id = g.user_id
       WHERE g.organization_id = ${organizationId} AND g.revoked_at IS NULL
       ORDER BY g.created_at DESC
       LIMIT 50`),
  );
  return rows.map((r) => ({
    id: r.id,
    clientName: r.client_name,
    userName: r.user_name,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }));
}

/** Revoke one of THIS org's grants. Returns false when not found in the org. */
export async function revokeOrgConnection(args: {
  organizationId: string;
  grantId: string;
  by: string | null;
}): Promise<boolean> {
  const [g] = rowsOf<{ id: string }>(
    await db().execute(sql`
      SELECT id FROM oauth_grants
       WHERE id = ${args.grantId} AND organization_id = ${args.organizationId} AND revoked_at IS NULL`),
  );
  if (!g) return false;
  await revokeGrant(g.id, args.by);
  return true;
}
