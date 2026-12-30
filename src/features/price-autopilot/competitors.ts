import "server-only";

import { and, asc, eq, gte, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/lib/db/client";
import { pricingCompetitorRates, pricingCompetitors, type PricingCompetitor } from "@/lib/db/schema/price-autopilot";
import { pricingRuleSets } from "@/lib/db/schema/dynamic-pricing";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { HORIZON_DAYS } from "./facts";

/**
 * Competitor prices. Typed by hand, or read once a day from AirROI by the number
 * of an Airbnb listing (docs: https://www.airroi.com/api/documentation). Needs
 * AIRROI_API_KEY; every read is billed by AirROI, hence once a day.
 */

const ratesSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  results: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), rate: z.number().nullable() })),
});

export const competitorKeyPresent = () => Boolean(process.env.AIRROI_API_KEY);

export async function fetchListingRates(
  listingId: string,
  currency: "native" | "usd",
  key: string,
  get: typeof fetch = fetch,
): Promise<{ ok: true; currency: string; rates: { date: string; minor: number }[] } | { ok: false; error: string }> {
  let res: Response;
  try {
    res = await get(`https://api.airroi.com/listings/live/rates?listing_id=${encodeURIComponent(listingId)}&currency=${currency}`, {
      headers: { "x-api-key": key },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: "The price service did not answer." };
  }
  if (res.status === 404) return { ok: false, error: "No Airbnb listing with this number." };
  if (res.status === 403 || res.status === 401) return { ok: false, error: "The price service refused the key, or its credit has run out." };
  if (!res.ok) return { ok: false, error: `The price service answered with error ${res.status}.` };
  const parsed = ratesSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { ok: false, error: "The price service answered in an unknown format." };
  return {
    ok: true,
    currency: parsed.data.currency,
    rates: parsed.data.results.flatMap((r) => (r.rate !== null && r.rate > 0 ? [{ date: r.date, minor: Math.round(r.rate * 100) }] : [])),
  };
}

/** Reads one competitor and remembers when, and what went wrong. */
export async function checkCompetitor(db: DB, c: PricingCompetitor, get?: typeof fetch): Promise<string | null> {
  const key = process.env.AIRROI_API_KEY;
  if (!key || !c.listingId) return "Prices cannot be read by themselves yet.";
  const ours = await db
    .selectDistinct({ currency: pricingRuleSets.currency })
    .from(pricingRuleSets)
    .where(and(eq(pricingRuleSets.organizationId, c.organizationId), eq(pricingRuleSets.status, "active")));
  const read = await fetchListingRates(c.listingId, ours.some((r) => r.currency === "USD") ? "usd" : "native", key, get);
  const now = new Date();
  await db.transaction(async (tx) => {
    if (read.ok) {
      const today = baliDate(now);
      const last = addDaysIso(today, HORIZON_DAYS);
      const rows = [...new Map(read.rates.filter((r) => r.date >= today && r.date < last).map((r) => [r.date, r])).values()];
      await tx
        .delete(pricingCompetitorRates)
        .where(and(eq(pricingCompetitorRates.competitorId, c.id), eq(pricingCompetitorRates.source, "airroi"), gte(pricingCompetitorRates.stayDate, today)));
      if (rows.length > 0) {
        await tx
          .insert(pricingCompetitorRates)
          .values(rows.map((r) => ({ competitorId: c.id, organizationId: c.organizationId, stayDate: r.date, priceMinor: BigInt(r.minor), currency: read.currency, source: "airroi" as const, seenAt: now })))
          .onConflictDoUpdate({
            target: [pricingCompetitorRates.competitorId, pricingCompetitorRates.stayDate],
            set: { priceMinor: sql`excluded.price_minor`, currency: sql`excluded.currency`, source: sql`excluded.source`, seenAt: sql`excluded.seen_at` },
          });
      }
    }
    await tx.update(pricingCompetitors).set({ checkedAt: now, checkError: read.ok ? null : read.error }).where(eq(pricingCompetitors.id, c.id));
  });
  return read.ok ? null : read.error;
}

/** A few at a time: the job comes back every ten minutes. */
export async function checkDueCompetitors(db: DB, organizationId: string): Promise<number> {
  if (!competitorKeyPresent()) return 0;
  const due = await db
    .select()
    .from(pricingCompetitors)
    .where(
      and(
        eq(pricingCompetitors.organizationId, organizationId),
        isNull(pricingCompetitors.archivedAt),
        isNotNull(pricingCompetitors.listingId),
        or(isNull(pricingCompetitors.checkedAt), lt(pricingCompetitors.checkedAt, sql`now() - interval '23 hours'`)),
      ),
    )
    .orderBy(asc(pricingCompetitors.checkedAt))
    .limit(5);
  for (const c of due) await checkCompetitor(db, c);
  return due.length;
}
