import { apiKeyLast4, partnerEndpoint, todayUtc } from "@/lib/partner-api/http";
import {
  PARTNER_INQUIRY_SCOPE,
  PartnerApiError,
  idempotencyKeySchema,
  inquiryBodySchema,
} from "@/lib/partner-api/pure";
import { createPartnerInquiry } from "@/lib/partner-api/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = (req: Request) =>
  partnerEndpoint(req, { endpoint: "partner:POST /v1/inquiries", scopes: [PARTNER_INQUIRY_SCOPE] }, async (ctx) => {
    const rawKey = req.headers.get("idempotency-key");
    if (!rawKey) throw new PartnerApiError(400, "idempotency_key_required", "Idempotency-Key header is required");
    const keyParsed = idempotencyKeySchema.safeParse(rawKey);
    if (!keyParsed.success) throw new PartnerApiError(400, "invalid_request", keyParsed.error.issues[0]?.message ?? "Invalid Idempotency-Key");
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new PartnerApiError(400, "invalid_request", "Body must be JSON");
    }
    const body = inquiryBodySchema(todayUtc()).parse(raw);
    const out = await createPartnerInquiry({
      orgId: ctx.organizationId,
      apiKeyId: ctx.apiKeyId,
      keyLast4: await apiKeyLast4(ctx.apiKeyId, ctx.organizationId),
      userAgent: req.headers.get("user-agent"),
      idempotencyKey: keyParsed.data,
      body,
    });
    return {
      status: out.replay ? 200 : 201,
      body: { ...out.inquiry, idempotent_replay: out.replay },
      headers: out.replay ? { "idempotent-replayed": "true" } : undefined,
    };
  });
