import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  authenticateApiRequest,
  logApiRequest,
} from "@/lib/development/server/api/api-auth";
import { MCP_SERVER_INSTRUCTIONS, registerReadTools } from "@/lib/mcp/tools";

/**
 * Arconique OS connector for Claude — remote MCP server (Streamable HTTP,
 * stateless, read-only).
 *
 * Auth: `Authorization: Bearer <org API key>` with scope `mcp:read` (or `*`).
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

export async function POST(req: Request) {
  const started = Date.now();
  const auth = await authenticateApiRequest({
    authorizationHeader: req.headers.get("authorization"),
    requiredScope: SCOPE,
  });
  if (!auth.ok) {
    const headers: Record<string, string> = {};
    if (auth.status === 401) headers["WWW-Authenticate"] = 'Bearer realm="arconique-os"';
    if (auth.retryAfterSeconds) headers["Retry-After"] = String(auth.retryAfterSeconds);
    return jsonRpcError(auth.status, auth.error, headers);
  }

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
    organizationId: auth.ctx.organizationId,
    scopes: auth.ctx.scopes,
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

  void logApiRequest({
    apiKeyId: auth.ctx.apiKeyId,
    organizationId: auth.ctx.organizationId,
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
