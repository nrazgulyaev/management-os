import { corsPreflight, oauthJson, protectedResourceMetadata, requestOrigin } from "@/lib/mcp/oauth-pure";

// RFC 9728 protected-resource metadata for /api/mcp. Served at both
// /.well-known/oauth-protected-resource and …/api/mcp (path-suffixed form).
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return oauthJson(protectedResourceMetadata(requestOrigin(req)));
}
export const OPTIONS = corsPreflight;
