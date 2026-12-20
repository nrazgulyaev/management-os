import { corsPreflight, oauthError, oauthJson } from "@/lib/mcp/oauth-pure";
import { registerClient } from "@/lib/mcp/oauth";

/**
 * RFC 7591 dynamic client registration (public clients, PKCE only). claude.ai
 * registers itself here before sending the user to the consent screen.
 * Public endpoint: per-IP in-memory brake + a global hourly cap in
 * registerClient().
 */
export const dynamic = "force-dynamic";

const buckets = new Map<string, { n: number; start: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now - b.start > 60 * 60_000) {
    buckets.set(ip, { n: 1, start: now });
    return false;
  }
  b.n += 1;
  return b.n > 20;
}

export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || null;
  if (ip && limited(ip)) return oauthError(429, "too_many_requests");
  let body: { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown };
  try {
    body = await req.json();
  } catch {
    return oauthError(400, "invalid_client_metadata", "Body must be JSON");
  }
  if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== "none") {
    return oauthError(400, "invalid_client_metadata", "Only public clients (token_endpoint_auth_method=none)");
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  const res = await registerClient({
    clientName: typeof body.client_name === "string" ? body.client_name : "MCP client",
    redirectUris: uris,
    ip,
  });
  if ("error" in res) return oauthError(400, "invalid_redirect_uri", res.error);
  return oauthJson(
    {
      client_id: res.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: typeof body.client_name === "string" ? body.client_name.slice(0, 100) : "MCP client",
      redirect_uris: [...new Set(uris)],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}
export const OPTIONS = corsPreflight;
