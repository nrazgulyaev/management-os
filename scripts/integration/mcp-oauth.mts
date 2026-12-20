// Claude connector OAuth 2.1 end-to-end on a THROWAWAY local Postgres:
// discovery → dynamic registration → consent (real server action, session
// stubbed) → token exchange with PKCE → /api/mcp with the access token →
// refresh rotation → code replay kills the grant → disconnect from settings →
// deactivated user loses access. Org B must never see org A.
// Run (from repo root, after drizzle/0206_mcp_oauth.sql is applied locally):
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test NODE_OPTIONS="--require <bigint-json.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/mcp-oauth.mts
import { createHash, randomBytes } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const A = await makeOrg("OauthA", "management");
const Ahk = await makeOrg("OauthHk", "management", ["housekeeper"]);
// Put the housekeeper into org A (same org, low role).
await sql`update app_users set organization_id = ${A.orgId} where id = ${Ahk.userId}`;
const B = await makeOrg("OauthB", "management");
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"oa" + tag}, 'Project OA', 'Bali'), (${B.orgId}, ${"ob" + tag}, 'Project SECRETB', 'Bali')`;
});

const wkPR = await import("../../src/app/.well-known/oauth-protected-resource/[[...path]]/route");
const wkAS = await import("../../src/app/.well-known/oauth-authorization-server/[[...path]]/route");
const reg = await import("../../src/app/api/oauth/register/route");
const tok = await import("../../src/app/api/oauth/token/route");
const mcp = await import("../../src/app/api/mcp/route");
const { decideClaudeConnect } = await import("../../src/app/(auth)/auth/claude-connect/actions");
const { revokeClaudeConnection } = await import("../../src/lib/mcp/connection-actions");

const ORIGIN = "https://app.arconique.com";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const j = async (r: Response) => ({ status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown>, headers: r.headers });

// ---- discovery ----
const pr = await j(wkPR.GET(new Request(`${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`)));
check("protected-resource metadata", pr.status === 200 && pr.body.resource === `${ORIGIN}/api/mcp`);
const as = await j(wkAS.GET(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`)));
check("authorization-server metadata", as.body.token_endpoint === `${ORIGIN}/api/oauth/token` && (as.body.code_challenge_methods_supported as string[])[0] === "S256");

// ---- 401 challenge from /api/mcp ----
const unauth = await mcp.POST(new Request(`${ORIGIN}/api/mcp`, { method: "POST", body: "{}" }));
check("/api/mcp 401 advertises resource_metadata", unauth.status === 401 && (unauth.headers.get("www-authenticate") ?? "").includes(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`));

// ---- registration ----
const regReq = (body: unknown) =>
  new Request(`${ORIGIN}/api/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0." + tag.length }, body: JSON.stringify(body) });
const r1 = await j(await reg.POST(regReq({ client_name: "Claude", redirect_uris: [REDIRECT] })));
const clientId = r1.body.client_id as string;
check("register claude.ai client", r1.status === 201 && typeof clientId === "string");
const rBad = await j(await reg.POST(regReq({ client_name: "Evil", redirect_uris: ["http://evil.example/cb"] })));
check("register http non-loopback refused", rBad.status === 400);

// ---- consent ----
function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
const consent = (challenge: string, decision = "allow", redirect = REDIRECT) =>
  fd({ response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "st-" + tag, scope: "mcp:read", decision });
const codeFrom = (url?: string) => (url ? new URL(url).searchParams.get("code") : null);

loginAs(Ahk);
const p0 = pkce();
const hk = await act(() => decideClaudeConnect(consent(p0.challenge)));
check("housekeeper cannot authorize (access_denied back to client)", !!hk.redirect?.startsWith(REDIRECT) && hk.redirect.includes("error=access_denied") && !codeFrom(hk.redirect), hk.redirect ?? hk.error);

loginAs(A);
const evil = await act(() => decideClaudeConnect(consent(p0.challenge, "allow", "https://evil.example/cb")));
check("unregistered redirect never followed", evil.redirect === "/auth/claude-connect?invalid=1", evil.redirect ?? evil.error);
const deny = await act(() => decideClaudeConnect(consent(p0.challenge, "deny")));
check("deny → access_denied + state", !!deny.redirect?.includes("error=access_denied") && deny.redirect.includes("state=st-" + tag));

const p1 = pkce();
const ok1 = await act(() => decideClaudeConnect(consent(p1.challenge)));
const code1 = codeFrom(ok1.redirect);
check("admin allow → code + state back to claude.ai", !!code1 && ok1.redirect!.startsWith(REDIRECT) && ok1.redirect!.includes("state=st-" + tag), ok1.redirect ?? ok1.error);

// ---- token exchange ----
const token = (params: Record<string, string>) =>
  tok.POST(new Request(`${ORIGIN}/api/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() })).then(j);
const wrongPkce = await token({ grant_type: "authorization_code", code: code1!, client_id: clientId, redirect_uri: REDIRECT, code_verifier: pkce().verifier });
check("wrong PKCE verifier → invalid_grant", wrongPkce.status === 400 && wrongPkce.body.error === "invalid_grant");
// The wrong attempt consumed the code (single use) — start a fresh consent.
const p2 = pkce();
const code2 = codeFrom((await act(() => decideClaudeConnect(consent(p2.challenge)))).redirect);
const t2 = await token({ grant_type: "authorization_code", code: code2!, client_id: clientId, redirect_uri: REDIRECT, code_verifier: p2.verifier });
const access2 = t2.body.access_token as string;
const refresh2 = t2.body.refresh_token as string;
check("code + PKCE → access + refresh tokens", t2.status === 200 && access2?.startsWith("arq_oat_") && refresh2?.startsWith("arq_ort_") && t2.body.token_type === "Bearer");
const otherClient = await token({ grant_type: "refresh_token", refresh_token: refresh2, client_id: "arq_client_other" });
check("refresh with another client_id refused", otherClient.status === 400);

// ---- MCP with the access token ----
const call = (bearer: string, name: string, args: Record<string, unknown> = {}) =>
  mcp
    .POST(new Request(`${ORIGIN}/api/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }))
    .then(async (r) => ({ status: r.status, text: await r.text(), www: r.headers.get("www-authenticate") }));
const who = await call(access2, "who_am_i");
check("OAuth token reads own org", who.status === 200 && who.text.includes("OauthA") && !who.text.includes("OauthB"), who.text.slice(0, 160));
const villas = await call(access2, "list_villas");
check("OAuth token never sees org B", villas.status === 200 && !villas.text.includes("SECRETB"));

// ---- refresh rotation ----
const t3 = await token({ grant_type: "refresh_token", refresh_token: refresh2, client_id: clientId });
check("refresh → new tokens", t3.status === 200 && t3.body.access_token !== access2);
const reuse = await token({ grant_type: "refresh_token", refresh_token: refresh2, client_id: clientId });
check("used refresh token cannot be reused", reuse.status === 400);
check("new access token works", (await call(t3.body.access_token as string, "who_am_i")).status === 200);

// ---- code replay revokes the grant ----
const p4 = pkce();
const code4 = codeFrom((await act(() => decideClaudeConnect(consent(p4.challenge)))).redirect)!;
const t4 = await token({ grant_type: "authorization_code", code: code4, client_id: clientId, redirect_uri: REDIRECT, code_verifier: p4.verifier });
const replay = await token({ grant_type: "authorization_code", code: code4, client_id: clientId, redirect_uri: REDIRECT, code_verifier: p4.verifier });
check("code replay refused", replay.status === 400);
const afterReplay = await call(t4.body.access_token as string, "who_am_i");
check("code replay revoked tokens from that grant", afterReplay.status === 401);

// ---- disconnect from settings ----
const [grant] = await sql`select g.id from oauth_grants g join oauth_tokens t on t.grant_id = g.id where t.token_hash = ${createHash("sha256").update(t3.body.access_token as string).digest("hex")}`;
loginAs(B);
const crossOrg = await act(() => revokeClaudeConnection(grant.id));
check("org B admin cannot disconnect org A's connection", (crossOrg.result as { ok?: boolean })?.ok === false);
check("…and A's token still works", (await call(t3.body.access_token as string, "who_am_i")).status === 200);
loginAs(A);
const rv = await act(() => revokeClaudeConnection(grant.id));
check("org A admin disconnects", (rv.result as { ok?: boolean })?.ok === true, JSON.stringify(rv.result ?? rv.error));
const afterRevoke = await call(t3.body.access_token as string, "who_am_i");
check("revoked token → 401 with challenge", afterRevoke.status === 401 && !!afterRevoke.www?.includes("resource_metadata"));

// ---- deactivated user ----
const p5 = pkce();
const code5 = codeFrom((await act(() => decideClaudeConnect(consent(p5.challenge)))).redirect)!;
const t5 = await token({ grant_type: "authorization_code", code: code5, client_id: clientId, redirect_uri: REDIRECT, code_verifier: p5.verifier });
await sql`update app_users set status = 'inactive' where id = ${A.userId}`;
check("deactivated user's token stops working", (await call(t5.body.access_token as string, "who_am_i")).status === 401);

await done();
