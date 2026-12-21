import { partnerEndpoint, queryObject, todayUtc } from "@/lib/partner-api/http";
import { PARTNER_READ_SCOPE, availabilityQuerySchema } from "@/lib/partner-api/pure";
import { getPartnerAvailability } from "@/lib/partner-api/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) =>
  partnerEndpoint(req, { endpoint: "partner:GET /v1/availability", scopes: [PARTNER_READ_SCOPE] }, async (ctx) => {
    const q = availabilityQuerySchema(todayUtc()).parse(queryObject(req));
    return { body: await getPartnerAvailability(ctx.organizationId, q.villa_id, q.from, q.to) };
  });
