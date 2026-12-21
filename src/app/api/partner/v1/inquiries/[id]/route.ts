import { z } from "zod";
import { partnerEndpoint } from "@/lib/partner-api/http";
import { PARTNER_INQUIRY_SCOPE, PARTNER_READ_SCOPE, PartnerApiError } from "@/lib/partner-api/pure";
import { getPartnerInquiry } from "@/lib/partner-api/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  return partnerEndpoint(
    req,
    { endpoint: "partner:GET /v1/inquiries/:id", scopes: [PARTNER_INQUIRY_SCOPE, PARTNER_READ_SCOPE] },
    async (ctx) => {
      if (!z.string().uuid().safeParse(id).success) throw new PartnerApiError(404, "inquiry_not_found", "Inquiry not found");
      return { body: await getPartnerInquiry(ctx.organizationId, id) };
    },
  );
};
