import { corsPreflight, oauthError, oauthJson } from "@/lib/mcp/oauth-pure";
import { exchangeAuthorizationCode, refreshAccessToken } from "@/lib/mcp/oauth";

/** OAuth 2.1 token endpoint: authorization_code (+PKCE) and refresh_token. */
export const dynamic = "force-dynamic";

async function readParams(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const j = (await req.json()) as Record<string, unknown>;
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(j)) if (typeof v === "string") p.set(k, v);
    return p;
  }
  return new URLSearchParams(await req.text());
}

export async function POST(req: Request) {
  let p: URLSearchParams;
  try {
    p = await readParams(req);
  } catch {
    return oauthError(400, "invalid_request", "Unreadable body");
  }
  const grantType = p.get("grant_type");
  const clientId = p.get("client_id") ?? "";
  if (!clientId) return oauthError(401, "invalid_client", "client_id required");

  try {
    if (grantType === "authorization_code") {
      const code = p.get("code");
      const verifier = p.get("code_verifier");
      if (!code || !verifier) return oauthError(400, "invalid_request", "code and code_verifier required");
      const r = await exchangeAuthorizationCode({
        code,
        clientId,
        redirectUri: p.get("redirect_uri"),
        codeVerifier: verifier,
      });
      return r.ok ? oauthJson(r.body) : oauthError(400, r.error, r.description);
    }
    if (grantType === "refresh_token") {
      const refresh = p.get("refresh_token");
      if (!refresh) return oauthError(400, "invalid_request", "refresh_token required");
      const r = await refreshAccessToken({ refreshToken: refresh, clientId });
      return r.ok ? oauthJson(r.body) : oauthError(400, r.error, r.description);
    }
    return oauthError(400, "unsupported_grant_type");
  } catch (err) {
    console.error("[oauth] token failed", err);
    return oauthError(500, "server_error");
  }
}
export const OPTIONS = corsPreflight;
