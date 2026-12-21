import { partnerEndpoint, queryObject } from "@/lib/partner-api/http";
import { PARTNER_READ_SCOPE, villasQuerySchema } from "@/lib/partner-api/pure";
import { listPartnerVillas } from "@/lib/partner-api/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) =>
  partnerEndpoint(req, { endpoint: "partner:GET /v1/villas", scopes: [PARTNER_READ_SCOPE] }, async (ctx) => {
    const q = villasQuerySchema.parse(queryObject(req));
    const villas = await listPartnerVillas(ctx.organizationId, q.limit, q.offset);
    return { body: { data: villas, limit: q.limit, offset: q.offset } };
  });
