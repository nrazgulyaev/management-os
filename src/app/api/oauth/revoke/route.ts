import { corsPreflight } from "@/lib/mcp/oauth-pure";
import { revokeByToken } from "@/lib/mcp/oauth";

/** RFC 7009 token revocation — always 200, revokes the token's whole grant. */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const p = new URLSearchParams(await req.text());
    const token = p.get("token");
    if (token && token.length < 200) await revokeByToken(token);
  } catch {
    /* RFC 7009: respond 200 regardless */
  }
  return new Response(null, { status: 200, headers: { "access-control-allow-origin": "*" } });
}
export const OPTIONS = corsPreflight;
