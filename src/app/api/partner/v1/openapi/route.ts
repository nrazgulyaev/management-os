import { OPENAPI_DOC } from "@/lib/partner-api/pure";

export const dynamic = "force-static";

/** Public, unauthenticated machine-readable description (no tenant data). */
export const GET = () =>
  new Response(JSON.stringify(OPENAPI_DOC, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
