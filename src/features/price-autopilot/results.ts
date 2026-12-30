import "server-only";

import { sql } from "drizzle-orm";
import { rowsOf, type DB } from "@/lib/db/client";

/**
 * What the scenarios brought. A night counts for a scenario when a guest booked
 * it while the scenario's change was in its price. That is not proof that the
 * change sold it, and the page says so.
 */

export interface ScenarioResult {
  /** Free nights the scenario changes, or would change, right now. */
  now: number;
  sold: number;
  /** Average change on the sold nights, percent. */
  avgPercent: number | null;
  /** Direct price against the price by the rules over the sold nights, by currency. */
  money: { currency: string; paidMinor: number; versusRulesMinor: number }[];
}

export async function loadScenarioResults(db: DB, organizationId: string, today: string): Promise<Map<string, ScenarioResult>> {
  const rows = rowsOf<{ id: string; currency: string; now: number; sold: number; percent: number | null; paid: string | null; versus: string | null }>(
    await db.execute(sql`
      with m as (
        select v.*, b.night_minor, b.currency as paid_currency
          from villa_price_moves v
          left join lateral (
            select b.gross_amount * 100 / greatest(b.nights, 1) as night_minor, b.currency
              from bookings b
             where b.villa_id = v.villa_id and b.organization_id = v.organization_id
               and b.check_in <= v.stay_date and b.check_out > v.stay_date
               and b.status not in ('cancelled', 'no_show', 'inquiry')
               and v.state in ('live', 'kept') and b.created_at >= v.since_at
               and (v.state = 'live' or b.created_at <= v.updated_at)
             order by b.created_at limit 1
          ) b on true
         where v.organization_id = ${organizationId}::uuid
      )
      select r.value->>'id' as id, m.currency,
             count(*) filter (where m.stay_date >= ${today}::date and m.night_minor is null and m.state in ('live', 'idea'))::int as now,
             count(m.night_minor)::int as sold,
             avg(m.percent) filter (where m.night_minor is not null)::float as percent,
             sum(m.night_minor) filter (where m.paid_currency = m.currency)::bigint::text as paid,
             sum(m.price_minor - m.rule_minor) filter (where m.night_minor is not null)::bigint::text as versus
        from m cross join lateral jsonb_array_elements(m.reasons) r(value)
       group by 1, 2`),
  );
  const out = new Map<string, ScenarioResult>();
  for (const r of rows) {
    const s = out.get(r.id) ?? { now: 0, sold: 0, avgPercent: null, money: [] };
    if (r.sold > 0) {
      s.avgPercent = ((s.avgPercent ?? 0) * s.sold + Number(r.percent) * r.sold) / (s.sold + r.sold);
      s.money.push({ currency: r.currency, paidMinor: Number(r.paid ?? 0), versusRulesMinor: Number(r.versus ?? 0) });
    }
    s.now += r.now;
    s.sold += r.sold;
    out.set(r.id, s);
  }
  return out;
}

export interface Pickup {
  /** Nights booked in the period, whatever dates they are for. */
  nights: number;
  revenueMinor: number;
  averageMinor: number | null;
}

/** Bookings taken in the last `days` against the same number of days before, in the currency most bookings use. */
export async function loadPickup(db: DB, organizationId: string, days: number, now = new Date()): Promise<{ currency: string; last: Pickup; before: Pickup } | null> {
  const rows = rowsOf<{ currency: string; recent: boolean; nights: number; revenue: string }>(
    await db.execute(sql`
      select currency, created_at >= ${now.toISOString()}::timestamptz - make_interval(days => ${days}) as recent,
             sum(nights)::int as nights, (sum(gross_amount) * 100)::bigint::text as revenue
        from bookings
       where organization_id = ${organizationId}::uuid and status not in ('cancelled', 'no_show', 'inquiry')
         and gross_amount > 0
         and created_at >= ${now.toISOString()}::timestamptz - make_interval(days => ${days * 2})
         and created_at <= ${now.toISOString()}::timestamptz
       group by 1, 2`),
  );
  if (rows.length === 0) return null;
  const weight = new Map<string, number>();
  for (const r of rows) weight.set(r.currency, (weight.get(r.currency) ?? 0) + r.nights);
  const currency = [...weight].sort((a, b) => b[1] - a[1])[0]![0];
  const pick = (recent: boolean): Pickup => {
    const r = rows.find((x) => x.currency === currency && x.recent === recent);
    const nights = r?.nights ?? 0;
    const revenueMinor = Number(r?.revenue ?? 0);
    return { nights, revenueMinor, averageMinor: nights > 0 ? Math.round(revenueMinor / nights) : null };
  };
  return { currency, last: pick(true), before: pick(false) };
}
