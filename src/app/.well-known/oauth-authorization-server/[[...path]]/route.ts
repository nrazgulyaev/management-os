import { authorizationServerMetadata, corsPreflight, oauthJson, requestOrigin } from "@/lib/mcp/oauth-pure";

// RFC 8414 authorization-server metadata for the MCP connector.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return oauthJson(authorizationServerMetadata(requestOrigin(req)));
}
export const OPTIONS = corsPreflight;
