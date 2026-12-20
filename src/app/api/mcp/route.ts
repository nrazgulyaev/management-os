import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  authenticateApiRequest,
  logApiRequest,
} from "@/lib/development/server/api/api-auth";
import { MCP_SERVER_INSTRUCTIONS, registerReadTools } from "@/lib/mcp/tools";
import { verifyAccessToken } from "@/lib/mcp/oauth";
import { ACCESS_PREFIX, corsPreflight, requestOrigin } from "@/lib/mcp/oauth-pure";

/**
 * Arconique OS connector for Claude — remote MCP server (Streamable HTTP,
 * stateless; read tools + opt-in draft tools).
 *
 * Auth: `Authorization: Bearer <token>`, either
 *   - an org API key with scope `mcp:read` (or `*`) — Claude Code / Desktop. Add the
 *     separate scope `mcp:draft` to also get the draft_* tools (they create pending
 *     drafts a human approves in the app; `*` does NOT grant them), or
 *   - an OAuth access token (`arq_oat_…`, migration 0206) — claude.ai custom
 *     connectors, discovered via /.well-known/oauth-protected-resource.
 * The key's organization is the ONLY tenant the tools can see; no tool takes
 * an org id. Keys are created in Settings → API keys and are rate-limited and
 * logged like the REST API (api_request_log, endpoint "mcp:<method>").
 *
 * Stateless: a fresh server + transport per request, no session ids, JSON
 * responses (no SSE stream) — fits serverless functions. GET/DELETE (used only
 * for server-initiated streams and session teardown) return 405, as the spec
 * allows for stateless servers.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SCOPE = "mcp:read";
const DRAFT_SCOPE = "mcp:draft";

function jsonRpcError(status: number, message: string, extraHeaders?: HeadersInit) {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }),
    {
      status,
      headers: { "content-type": "application/json", ...extraHeaders },
    },
  );
}

function describeCall(body: unknown): string {
  const first = Array.isArray(body) ? body[0] : body;
  if (!first || typeof first !== "object") return "mcp";
  const msg = first as { method?: unknown; params?: { name?: unknown } };
  const method = typeof msg.method === "string" ? msg.method : "unknown";
  const tool = method === "tools/call" && typeof msg.params?.name === "string" ? `:${msg.params.name}` : "";
  return `mcp:${method}${tool}`.slice(0, 120);
}

type Principal = {
  organizationId: string;
  scopes: string[];
  apiKeyId: string | null; // null for OAuth (request log is keyed by API key)
  actor: { via: "api_key" | "oauth"; ref: string | null; userId: string | null };
};

async function authenticate(req: Request): Promise<{ ok: true; p: Principal } | { ok: false; res: Response }> {
  const header = req.headers.get("authorization");
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "")?.[1] ?? null;
  const challenge = {
    "WWW-Authenticate": `Bearer realm="arconique-os", resource_metadata="${requestOrigin(req)}/.well-known/oauth-protected-resource"`,
  };

  if (bearer?.startsWith(ACCESS_PREFIX)) {
    const principal = await verifyAccessToken(bearer);
    if (!principal) return { ok: false, res: jsonRpcError(401, "Invalid or expired token", challenge) };
    if (!principal.scopes.includes(SCOPE)) return { ok: false, res: jsonRpcError(403, `Missing scope: ${SCOPE}`) };
    // OAuth tokens only ever carry mcp:read: draft tools are API-key only (no consent UI for writes yet).
    const scopes = principal.scopes.filter((x) => x !== DRAFT_SCOPE);
    return {
      ok: true,
      p: {
        organizationId: principal.organizationId,
        scopes,
        apiKeyId: null,
        actor: { via: "oauth", ref: principal.grantId, userId: principal.userId },
      },
    };
  }

  let auth = await authenticateApiRequest({ authorizationHeader: header, requiredScope: SCOPE });
  // A key that only has mcp:draft (no mcp:read) may still connect; it just sees the draft tools.
  if (!auth.ok && auth.status === 403) {
    const retry = await authenticateApiRequest({ authorizationHeader: header, requiredScope: DRAFT_SCOPE });
    if (retry.ok) auth = retry;
  }
  if (!auth.ok) {
    const headers: Record<string, string> = {};
    if (auth.status === 401) Object.assign(headers, challenge);
    if (auth.retryAfterSeconds) headers["Retry-After"] = String(auth.retryAfterSeconds);
    return { ok: false, res: jsonRpcError(auth.status, auth.error, headers) };
  }
  return {
    ok: true,
    p: {
      organizationId: auth.ctx.organizationId,
      scopes: auth.ctx.scopes,
      apiKeyId: auth.ctx.apiKeyId,
      actor: { via: "api_key", ref: auth.ctx.apiKeyId, userId: null },
    },
  };
}

export async function POST(req: Request) {
  const started = Date.now();
  const authed = await authenticate(req);
  if (!authed.ok) return authed.res;
  const principal = authed.p;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonRpcError(400, "Body must be JSON-RPC");
  }

  const server = new McpServer(
    { name: "arconique-os", version: "1.0.0" },
    { instructions: MCP_SERVER_INSTRUCTIONS },
  );
  registerReadTools(server, {
    organizationId: principal.organizationId,
    scopes: principal.scopes,
    actor: principal.actor,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  let response: Response;
  try {
    await server.connect(transport);
    response = await transport.handleRequest(req, { parsedBody: body });
  } catch (err) {
    console.error("[mcp] request failed", err);
    response = jsonRpcError(500, "Internal error");
  } finally {
    void server.close().catch(() => undefined);
  }

  if (principal.apiKeyId) void logApiRequest({
    apiKeyId: principal.apiKeyId,
    organizationId: principal.organizationId,
    method: "POST",
    endpoint: describeCall(body),
    statusCode: response.status,
    durationMs: Date.now() - started,
    userAgent: req.headers.get("user-agent") ?? undefined,
  }).catch(() => undefined);

  return response;
}

function methodNotAllowed() {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed (stateless server: use POST)" },
      id: null,
    }),
    { status: 405, headers: { "content-type": "application/json", Allow: "POST" } },
  );
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = corsPreflight;
