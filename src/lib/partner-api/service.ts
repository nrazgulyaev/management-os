import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  getApplicablePricingRuleSet,
  quoteDynamicCalendar,
  quoteDynamicStay,
} from "@/features/dynamic-pricing/services";
import { summarizeAvailabilityForRange } from "@/features/dynamic-pricing/availability-pure";
import { enumerateStayNights } from "@/features/dynamic-pricing/quote-pure";
import { buildHoldSnapshotFromQuote, canCreateHold } from "@/features/direct-booking/hold-pure";
import {
  assertHoldDatesStillAvailable,
  createInternalHoldBlockForDirectHold,
  releaseInternalHoldBlockForDirectHold,
} from "@/features/direct-booking/availability";
import {
  defaultHoldExpiry,
  generateHoldToken,
  hashHoldToken,
  holdTokenPrefix,
} from "@/features/direct-booking/token";
import { appendRequestEvent, insertHold, insertRequest } from "@/features/direct-booking/services";
import { notifyRequestSubmitted } from "@/features/direct-booking/notifications";
import { recordAuditEvent } from "@/features/audit/services";
import {
  CURRENCY_EXPONENT,
  INQUIRY_HOLD_MINUTES,
  PartnerApiError,
  deriveInquiryStatus,
  minorToString,
  requestFingerprint,
  unavailableRanges,
  addDays,
  type InquiryBody,
} from "./pure";

type VillaRow = {
  id: string;
  name: string | null;
  unit_code: string;
  bedrooms: number;
  area: string | null;
  project_id: string;
  max_guests: string | null;
};

/** Resolve a villa THROUGH its project; null for a villa outside the key's org or not bookable. */
async function loadVilla(orgId: string, villaId: string): Promise<VillaRow | null> {
  const db = getDb();
  if (!db) throw new PartnerApiError(503, "internal_error", "Database unavailable");
  const rows = rowsOf<VillaRow>(
    await db.execute(sql`
      SELECT v.id, v.name, v.unit_code, v.bedrooms, p.location AS area, v.project_id,
             v.asset_attributes ->> 'max_guests' AS max_guests
        FROM villas v
        JOIN projects p ON p.id = v.project_id
       WHERE v.id = ${villaId}::uuid
         AND p.organization_id = ${orgId}::uuid
         AND v.status NOT IN ('archived', 'out_of_service')
       LIMIT 1`),
  );
  return rows[0] ?? null;
}

const maxGuestsOf = (v: VillaRow): number | null => {
  const n = v.max_guests ? Number(v.max_guests) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

export async function listPartnerVillas(orgId: string, limit: number, offset: number) {
  const db = getDb();
  if (!db) throw new PartnerApiError(503, "internal_error", "Database unavailable");
  const rows = rowsOf<VillaRow>(
    await db.execute(sql`
      SELECT v.id, v.name, v.unit_code, v.bedrooms, p.location AS area, v.project_id,
             v.asset_attributes ->> 'max_guests' AS max_guests
        FROM villas v
        JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${orgId}::uuid
         AND v.status NOT IN ('archived', 'out_of_service')
       ORDER BY v.name NULLS LAST, v.unit_code, v.id
       LIMIT ${limit} OFFSET ${offset}`),
  );
  const ids = rows.map((r) => r.id);
  const photos = new Map<string, string[]>();
  if (ids.length > 0) {
    const ph = rowsOf<{ villa_id: string; url: string }>(
      await db.execute(sql`
        SELECT ph.villa_id, ph.url
          FROM villa_photos ph
          JOIN villas v ON v.id = ph.villa_id
          JOIN projects p ON p.id = v.project_id
         WHERE p.organization_id = ${orgId}::uuid
           AND ph.villa_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
           AND ph.kind <> 'floorplan'
           AND ph.url ~ '^https://'
         ORDER BY ph.villa_id, (ph.kind = 'hero') DESC, ph.position, ph.created_at`),
    );
    for (const r of ph) {
      const list = photos.get(r.villa_id) ?? [];
      if (list.length < 6) list.push(r.url);
      photos.set(r.villa_id, list);
    }
  }
  const currencies = await Promise.all(
    rows.map(async (r) => (await getApplicablePricingRuleSet(r.id, orgId))?.currency ?? null),
  );
  return rows.map((r, i) => ({
    id: r.id,
    name: r.name ?? r.unit_code,
    code: r.unit_code,
    area: r.area,
    bedrooms: r.bedrooms,
    max_guests: maxGuestsOf(r),
    currency: currencies[i],
    photos: photos.get(r.id) ?? [],
  }));
}

/**
 * Nightly availability from the SAME engine the app uses (quoteDynamicCalendar → quoteDynamicStay:
 * bookings + calendar blocks incl. holds + owner stays + stop-sell). Without an active pricing rule
 * set the app has no calendar engine for the villa, so we fall back to the pure merger over the same
 * raw sources.
 */
export async function getPartnerAvailability(orgId: string, villaId: string, from: string, to: string) {
  const villa = await loadVilla(orgId, villaId);
  if (!villa) throw new PartnerApiError(404, "villa_not_found", "Villa not found");
  const wanted = enumerateStayNights(from, to);
  const byDate = new Map<string, boolean>();
  let engine: "pricing_calendar" | "calendar_blocks" = "pricing_calendar";

  const ruleSet = await getApplicablePricingRuleSet(villaId, orgId);
  if (ruleSet) {
    // 60-night windows (engine cap); always ask for a full window so min-stay never pads the tail.
    for (let cursor = from; cursor < to; cursor = addDays(cursor, 60)) {
      const { cells } = await quoteDynamicCalendar({ villaId, startDate: cursor, days: 60, channelKey: "direct", organizationId: orgId });
      for (const c of cells) byDate.set(c.date, c.available);
    }
  } else {
    engine = "calendar_blocks";
    const db = getDb()!;
    const [bk, bl, os] = await Promise.all([
      db.execute(sql`SELECT check_in::text AS "checkIn", check_out::text AS "checkOut", status FROM bookings WHERE villa_id = ${villaId}::uuid AND check_out >= ${from}::date AND check_in <= ${to}::date`),
      db.execute(sql`SELECT starts_at AS "startsAt", ends_at AS "endsAt", block_type AS "blockType" FROM villa_calendar_blocks WHERE villa_id = ${villaId}::uuid AND status = 'active'`),
      db.execute(sql`SELECT requested_start::text AS "requestedStart", requested_end::text AS "requestedEnd", status FROM owner_stay_requests WHERE villa_id = ${villaId}::uuid`),
    ]);
    const merged = summarizeAvailabilityForRange({
      startDate: from,
      endDate: to,
      bookings: rowsOf(bk),
      blocks: rowsOf(bl),
      ownerStays: rowsOf(os),
      stopSells: [],
      channelKey: "direct",
    });
    for (const n of merged) byDate.set(n.date, n.available);
  }
  const nights = wanted.map((date) => ({ date, available: byDate.get(date) ?? false }));
  return {
    villa_id: villaId,
    from,
    to,
    engine,
    note: "Nights are the evenings you would stay; `to` is the check-out day (excluded). Holds from other inquiries count as unavailable.",
    nights,
    unavailable_ranges: unavailableRanges(nights),
  };
}

export async function getPartnerQuote(orgId: string, input: { villaId: string; checkIn: string; checkOut: string; guests: number }) {
  const villa = await loadVilla(orgId, input.villaId);
  if (!villa) throw new PartnerApiError(404, "villa_not_found", "Villa not found");
  const cap = maxGuestsOf(villa);
  if (cap !== null && input.guests > cap)
    throw new PartnerApiError(422, "too_many_guests", `This villa sleeps at most ${cap} guests`, { max_guests: cap });
  const result = await quoteDynamicStay({
    villaId: input.villaId,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    channelKey: "direct",
    publicQuote: true,
    organizationId: orgId,
  });
  if (!result.ruleSet) throw new PartnerApiError(409, "pricing_not_configured", "No active pricing for this villa");
  const s = result.stay;
  return {
    kind: "quote",
    notice: "This is a price quote, not a booking. Create an inquiry to hold the dates.",
    villa_id: input.villaId,
    check_in: input.checkIn,
    check_out: input.checkOut,
    guests: input.guests,
    nights: s.nights,
    available: s.available,
    reason: s.available ? null : s.reason,
    required_min_nights: s.requiredMinLos,
    currency: s.currency,
    minor_unit_exponent: CURRENCY_EXPONENT,
    total_minor: s.available ? minorToString(s.totalMinor) : null,
    average_nightly_minor: s.available ? minorToString(s.averageNightlyMinor) : null,
    nightly: s.available ? s.nightly.map((n) => ({ date: n.date, amount_minor: minorToString(n.finalRateMinor) })) : [],
  };
}

// ---------------------------------------------------------------------------
// Inquiries
// ---------------------------------------------------------------------------

export function inquiryView(r: {
  id: string;
  villa_id: string | null;
  check_in: string | null;
  check_out: string | null;
  guests: number | null;
  currency: string | null;
  total_minor: string | null;
  hold_status: string | null;
  hold_expires_at: Date | string | null;
  request_status: string | null;
  partner_reference: string | null;
  created_at: Date | string;
}) {
  const expires = r.hold_expires_at ? new Date(r.hold_expires_at) : null;
  return {
    id: r.id,
    status: deriveInquiryStatus({ holdStatus: r.hold_status, holdExpiresAt: expires, requestStatus: r.request_status }),
    villa_id: r.villa_id,
    check_in: r.check_in,
    check_out: r.check_out,
    guests: r.guests,
    quoted_total: r.total_minor === null ? null : { currency: r.currency, total_minor: r.total_minor, minor_unit_exponent: CURRENCY_EXPONENT },
    hold_expires_at: expires ? expires.toISOString() : null,
    partner_reference: r.partner_reference,
    created_at: new Date(r.created_at).toISOString(),
    payment: "none",
    note: "A hold, not a confirmed booking. The operator confirms or declines it; no payment is taken through this API.",
  };
}

type InquiryRow = Parameters<typeof inquiryView>[0];

export async function getPartnerInquiry(orgId: string, id: string) {
  const db = getDb();
  if (!db) throw new PartnerApiError(503, "internal_error", "Database unavailable");
  const rows = rowsOf<InquiryRow>(
    await db.execute(sql`
      SELECT i.id, i.villa_id, h.check_in::text AS check_in, h.check_out::text AS check_out, h.guest_count AS guests,
             h.currency, h.total_minor::text AS total_minor, h.status AS hold_status, h.expires_at AS hold_expires_at,
             r.status AS request_status, i.partner_reference, i.created_at
        FROM partner_inquiries i
        LEFT JOIN direct_booking_holds h ON h.id = i.hold_id
        LEFT JOIN direct_booking_requests r ON r.id = i.request_id
       WHERE i.id = ${id}::uuid
         AND i.organization_id = ${orgId}::uuid
         AND i.hold_id IS NOT NULL
       LIMIT 1`),
  );
  if (!rows[0]) throw new PartnerApiError(404, "inquiry_not_found", "Inquiry not found");
  return inquiryView(rows[0]);
}

export async function createPartnerInquiry(args: {
  orgId: string;
  apiKeyId: string;
  keyLast4: string | null;
  userAgent?: string | null;
  idempotencyKey: string;
  body: InquiryBody;
}): Promise<{ replay: boolean; inquiry: ReturnType<typeof inquiryView> }> {
  const { orgId, apiKeyId, idempotencyKey, body } = args;
  const db = getDb();
  if (!db) throw new PartnerApiError(503, "internal_error", "Database unavailable");
  const fp = requestFingerprint(body);

  // 1. Claim the idempotency key (unique per key). A loser either replays or reports in-progress.
  const claimed = rowsOf<{ id: string }>(
    await db.execute(sql`
      INSERT INTO partner_inquiries (organization_id, api_key_id, idempotency_key, request_fingerprint, villa_id, partner_reference)
      VALUES (${orgId}::uuid, ${apiKeyId}::uuid, ${idempotencyKey}, ${fp}, ${body.villa_id}::uuid, ${body.partner_reference ?? null})
      ON CONFLICT (api_key_id, idempotency_key) DO NOTHING
      RETURNING id`),
  );
  if (!claimed[0]) {
    const prior = rowsOf<{ id: string; request_fingerprint: string; hold_id: string | null }>(
      await db.execute(sql`SELECT id, request_fingerprint, hold_id FROM partner_inquiries WHERE api_key_id = ${apiKeyId}::uuid AND idempotency_key = ${idempotencyKey} LIMIT 1`),
    )[0];
    if (!prior) throw new PartnerApiError(409, "idempotency_in_progress", "Retry shortly");
    if (prior.request_fingerprint !== fp)
      throw new PartnerApiError(422, "idempotency_key_reuse", "This Idempotency-Key was already used with a different request body");
    if (!prior.hold_id) throw new PartnerApiError(409, "idempotency_in_progress", "The original request is still being processed; retry shortly");
    return { replay: true, inquiry: await getPartnerInquiry(orgId, prior.id) };
  }
  const inquiryId = claimed[0].id;
  const abandon = async () => {
    await db.execute(sql`DELETE FROM partner_inquiries WHERE id = ${inquiryId}::uuid AND hold_id IS NULL`).catch(() => undefined);
  };

  let holdId: string | null = null;
  try {
    const villa = await loadVilla(orgId, body.villa_id);
    if (!villa) throw new PartnerApiError(404, "villa_not_found", "Villa not found");
    const cap = maxGuestsOf(villa);
    if (cap !== null && body.guests > cap)
      throw new PartnerApiError(422, "too_many_guests", `This villa sleeps at most ${cap} guests`, { max_guests: cap });

    const quote = await quoteDynamicStay({
      villaId: body.villa_id,
      checkIn: body.check_in,
      checkOut: body.check_out,
      channelKey: "direct",
      publicQuote: true,
      organizationId: orgId,
    });
    if (!quote.ruleSet) throw new PartnerApiError(409, "pricing_not_configured", "No active pricing for this villa");
    const stay = quote.stay;
    const nightly = stay.nightly.map((n) => ({ date: n.date, rateMinor: n.finalRateMinor, available: n.available }));
    const guard = canCreateHold({
      available: stay.available, reason: stay.reason, totalMinor: stay.totalMinor,
      averageNightlyMinor: stay.averageNightlyMinor, nights: stay.nights, currency: stay.currency,
      channelKey: "direct", nightly,
    });
    if (!guard.ok) throw new PartnerApiError(409, "not_available", "These dates are not available", { reason: guard.reason });
    const avail = await assertHoldDatesStillAvailable(body.villa_id, body.check_in, body.check_out);
    if (!avail.available) throw new PartnerApiError(409, "not_available", "These dates are not available");

    const rawToken = generateHoldToken(); // never returned: partners have no guest checkout link
    const expiresAt = defaultHoldExpiry(INQUIRY_HOLD_MINUTES);
    const holdCode = `HLD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const hold = await insertHold({
      holdCode,
      holdTokenHash: hashHoldToken(rawToken),
      tokenPrefix: holdTokenPrefix(rawToken),
      villaId: body.villa_id,
      projectId: villa.project_id,
      organizationId: orgId,
      quoteLogId: null,
      checkIn: body.check_in,
      checkOut: body.check_out,
      nights: stay.nights,
      guestCount: body.guests,
      channelKey: "direct",
      currency: stay.currency,
      totalMinor: stay.totalMinor,
      averageNightlyMinor: stay.averageNightlyMinor,
      quoteSnapshotJson: buildHoldSnapshotFromQuote({
        available: stay.available, reason: stay.reason, totalMinor: stay.totalMinor,
        averageNightlyMinor: stay.averageNightlyMinor, nights: stay.nights, currency: stay.currency,
        channelKey: "direct", ruleSetId: quote.ruleSet.id, nightly,
      }),
      status: "active",
      expiresAt,
      sourceIpHash: null,
      userAgentHash: null,
    });
    if (!hold) throw new PartnerApiError(500, "internal_error", "Could not create the hold");
    holdId = hold.id;
    await createInternalHoldBlockForDirectHold(hold.id);

    const requestCode = `DBR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const g = body.guest;
    const request = await insertRequest({
      requestCode,
      holdId: hold.id,
      villaId: body.villa_id,
      projectId: villa.project_id,
      organizationId: orgId,
      guestId: null,
      guestFirstName: g.first_name,
      guestLastName: g.last_name ?? null,
      guestEmail: g.email.toLowerCase(),
      guestPhone: g.phone ?? null,
      guestCountry: g.country ?? null,
      guestCount: body.guests,
      specialRequests: body.notes ?? null,
      arrivalTime: null,
      purposeOfStay: null,
      marketingConsent: false,
      termsAccepted: false,
      status: "submitted",
      expiresAt,
    });
    if (!request) throw new PartnerApiError(500, "internal_error", "Could not create the inquiry");
    await appendRequestEvent({
      requestId: request.id,
      eventType: "request_submitted",
      actorType: "system",
      message: `Submitted via partner API (key …${args.keyLast4 ?? "????"}${body.partner_reference ? `, ref ${body.partner_reference}` : ""})`,
      metadataJson: { via: "partner_api", apiKeyId },
    });
    await db.execute(sql`UPDATE partner_inquiries SET hold_id = ${hold.id}::uuid, request_id = ${request.id}::uuid WHERE id = ${inquiryId}::uuid`);
    await notifyRequestSubmitted({ requestId: request.id, requestCode, villaCode: villa.unit_code, organizationId: orgId }).catch(() => undefined);
    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: null,
      action: "partner_api.inquiry.created",
      ipAddress: null,
      userAgent: args.userAgent ?? "partner-api",
      entityType: "partner_inquiry",
      entityId: inquiryId,
      metadata: { apiKeyId, villaId: body.villa_id, holdId: hold.id, requestId: request.id, partnerReference: body.partner_reference ?? null },
    }).catch(() => undefined);
    return { replay: false, inquiry: await getPartnerInquiry(orgId, inquiryId) };
  } catch (err) {
    if (holdId) {
      // Partial failure after the hold was written: release it so dates are not stuck.
      await db.execute(sql`UPDATE direct_booking_holds SET status = 'cancelled', updated_at = now() WHERE id = ${holdId}::uuid`).catch(() => undefined);
      await releaseInternalHoldBlockForDirectHold(holdId).catch(() => undefined);
    }
    await abandon();
    throw err;
  }
}
