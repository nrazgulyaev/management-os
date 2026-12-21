import { partnerEndpoint, queryObject, todayUtc } from "@/lib/partner-api/http";
import { PARTNER_READ_SCOPE, quoteQuerySchema } from "@/lib/partner-api/pure";
import { getPartnerQuote } from "@/lib/partner-api/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request) =>
  partnerEndpoint(req, { endpoint: "partner:GET /v1/quote", scopes: [PARTNER_READ_SCOPE] }, async (ctx) => {
    const q = quoteQuerySchema(todayUtc()).parse(queryObject(req));
    return {
      body: await getPartnerQuote(ctx.organizationId, { villaId: q.villa_id, checkIn: q.check_in, checkOut: q.check_out, guests: q.guests }),
    };
  });
