/**
 * Partner reservations API v1 — pure helpers (no DB, no server-only).
 * Validation, range caps, error envelope, idempotency fingerprint, inquiry
 * status mapping and the OpenAPI-ish description served at /api/partner/v1/openapi.json.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export const PARTNER_READ_SCOPE = "partner:read";
export const PARTNER_INQUIRY_SCOPE = "partner:inquiry";
export const PARTNER_SCOPES = [PARTNER_READ_SCOPE, PARTNER_INQUIRY_SCOPE] as const;

export const MAX_AVAILABILITY_DAYS = 365;
export const MAX_STAY_NIGHTS = 90;
export const MAX_HORIZON_DAYS = 800;
export const INQUIRY_HOLD_MINUTES = 60;
export const MAX_GUESTS = 40;
export const CURRENCY_EXPONENT = 2;
export const MAX_VILLA_PAGE = 200;

// ---------- errors ----------
export type PartnerErrorCode =
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "invalid_request"
  | "villa_not_found"
  | "inquiry_not_found"
  | "not_available"
  | "pricing_not_configured"
  | "idempotency_key_required"
  | "idempotency_key_reuse"
  | "idempotency_in_progress"
  | "too_many_guests"
  | "internal_error";

export class PartnerApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: PartnerErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export function errorBody(code: PartnerErrorCode, message: string, requestId: string, details?: unknown) {
  return { error: { code, message, ...(details !== undefined ? { details } : {}) }, request_id: requestId };
}

// ---------- dates ----------
const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDateStrict(s: string): Date | null {
  if (!isoDateRe.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10) === s ? d : null; // rejects 2026-02-31
}

export function daysBetween(from: string, to: string): number {
  const a = parseIsoDateStrict(from);
  const b = parseIsoDateStrict(to);
  if (!a || !b) return NaN;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function addDays(date: string, n: number): string {
  const d = parseIsoDateStrict(date);
  if (!d) throw new Error("bad date");
  return new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

const isoDate = z
  .string()
  .refine((s) => parseIsoDateStrict(s) !== null, { message: "must be a valid date YYYY-MM-DD" });

const uuid = z.string().uuid();

function futureWindow(today: string) {
  return (data: { from?: string; to?: string; check_in?: string; check_out?: string }, ctx: z.RefinementCtx) => {
    const a = data.from ?? data.check_in;
    const b = data.to ?? data.check_out;
    const aKey = data.from !== undefined ? "from" : "check_in";
    const bKey = data.to !== undefined ? "to" : "check_out";
    if (!a || !b) return;
    if (a < today) ctx.addIssue({ code: "custom", path: [aKey], message: "must not be in the past" });
    if (daysBetween(today, a) > MAX_HORIZON_DAYS)
      ctx.addIssue({ code: "custom", path: [aKey], message: `must be within ${MAX_HORIZON_DAYS} days from today` });
    if (b <= a) ctx.addIssue({ code: "custom", path: [bKey], message: `must be after ${aKey}` });
  };
}

export function availabilityQuerySchema(today: string) {
  return z
    .object({ villa_id: uuid, from: isoDate, to: isoDate })
    .superRefine(futureWindow(today))
    .superRefine((d, ctx) => {
      if (daysBetween(d.from, d.to) > MAX_AVAILABILITY_DAYS)
        ctx.addIssue({ code: "custom", path: ["to"], message: `range is capped at ${MAX_AVAILABILITY_DAYS} days` });
    });
}

const guests = z.coerce.number().int().min(1).max(MAX_GUESTS);

export function quoteQuerySchema(today: string) {
  return z
    .object({ villa_id: uuid, check_in: isoDate, check_out: isoDate, guests })
    .superRefine(futureWindow(today))
    .superRefine((d, ctx) => {
      if (daysBetween(d.check_in, d.check_out) > MAX_STAY_NIGHTS)
        ctx.addIssue({ code: "custom", path: ["check_out"], message: `stay is capped at ${MAX_STAY_NIGHTS} nights` });
    });
}

export const villasQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_VILLA_PAGE).default(100),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export function inquiryBodySchema(today: string) {
  return z
    .object({
      villa_id: uuid,
      check_in: isoDate,
      check_out: isoDate,
      guests: z.number().int().min(1).max(MAX_GUESTS),
      guest: z
        .object({
          first_name: z.string().trim().min(1).max(80),
          last_name: z.string().trim().max(80).optional(),
          email: z.string().trim().email().max(160),
          phone: z.string().trim().max(40).optional(),
          country: z.string().trim().max(60).optional(),
        })
        .strict(),
      notes: z.string().trim().max(2000).optional(),
      partner_reference: z.string().trim().min(1).max(80).optional(),
    })
    .strict()
    .superRefine(futureWindow(today))
    .superRefine((d, ctx) => {
      if (daysBetween(d.check_in, d.check_out) > MAX_STAY_NIGHTS)
        ctx.addIssue({ code: "custom", path: ["check_out"], message: `stay is capped at ${MAX_STAY_NIGHTS} nights` });
    });
}
export type InquiryBody = z.infer<ReturnType<typeof inquiryBodySchema>>;

export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/, "Idempotency-Key must be 8-128 chars of A-Z a-z 0-9 _ . : -");

export function zodDetails(err: z.ZodError) {
  return err.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Stable hash of a request body (key order independent) for idempotency reuse detection. */
export function requestFingerprint(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

// ---------- inquiry status ----------
export type InquiryStatus = "pending" | "approved" | "converted" | "declined" | "cancelled" | "expired";

export function deriveInquiryStatus(input: {
  holdStatus: string | null;
  holdExpiresAt: Date | null;
  requestStatus: string | null;
  now?: Date;
}): InquiryStatus {
  const now = input.now ?? new Date();
  const r = input.requestStatus;
  if (r === "converted" || input.holdStatus === "converted") return "converted";
  if (r === "approved") return "approved";
  if (r === "rejected" || input.holdStatus === "rejected") return "declined";
  if (r === "cancelled" || input.holdStatus === "cancelled") return "cancelled";
  if (r === "expired" || input.holdStatus === "expired") return "expired";
  if (input.holdExpiresAt && input.holdExpiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

export function minorToString(v: bigint | number | string): string {
  return typeof v === "bigint" ? v.toString() : String(v);
}

/** Collapse a per-night availability list into half-open unavailable ranges [from, to). */
export function unavailableRanges(nights: ReadonlyArray<{ date: string; available: boolean }>): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let start: string | null = null;
  let prev: string | null = null;
  for (const n of nights) {
    if (!n.available) {
      if (start === null) start = n.date;
      prev = n.date;
    } else if (start !== null && prev !== null) {
      out.push({ from: start, to: addDays(prev, 1) });
      start = null;
    }
  }
  if (start !== null && prev !== null) out.push({ from: start, to: addDays(prev, 1) });
  return out;
}

// ---------- OpenAPI-ish description ----------
export const OPENAPI_DOC = {
  openapi: "3.0.3",
  info: {
    title: "Arconique Partner Reservations API",
    version: "1.0.0",
    description:
      "Read villas, availability and price quotes, and create expiring booking INQUIRIES (calendar holds). No payment is taken and nothing is confirmed through this API; the operator reviews each inquiry in Arconique OS. Prices are quotes, not bookings.",
  },
  servers: [{ url: "/api/partner/v1" }],
  security: [{ bearerKey: [] }],
  components: {
    securitySchemes: {
      bearerKey: {
        type: "http",
        scheme: "bearer",
        description: "Org API key (Settings > Partner API). Needs scope partner:read and/or partner:inquiry; the * scope is NOT accepted.",
      },
    },
  },
  paths: {
    "/villas": { get: { summary: "List bookable villas", "x-scope": PARTNER_READ_SCOPE, parameters: ["limit (1-200)", "offset"] } },
    "/availability": { get: { summary: "Nightly availability", "x-scope": PARTNER_READ_SCOPE, parameters: ["villa_id", "from", "to (max 365 days)"] } },
    "/quote": { get: { summary: "Price quote (not a booking)", "x-scope": PARTNER_READ_SCOPE, parameters: ["villa_id", "check_in", "check_out (max 90 nights)", "guests"] } },
    "/inquiries": { post: { summary: "Create an inquiry (expiring hold)", "x-scope": PARTNER_INQUIRY_SCOPE, headers: ["Idempotency-Key (required)"] } },
    "/inquiries/{id}": { get: { summary: "Inquiry status", "x-scope": `${PARTNER_INQUIRY_SCOPE} or ${PARTNER_READ_SCOPE}` } },
  },
} as const;
