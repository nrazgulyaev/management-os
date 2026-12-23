import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { runWithOrgContext } from "@/features/auth/org-context";
import { baliDate } from "@/features/availability/villa-availability";
import { generateOwnerStatement } from "@/features/finance/statement-generator";
import { nightsInRange } from "@/features/finance/calculations";
import { calculateNights } from "@/lib/money";
import { addDays, monthSegments, type WeeklyContent } from "./weekly-pure";

/**
 * The money is the statement engine's own: for each month the week touches, the run up
 * to the week's last day minus the run up to the day before it began. So the weeks of
 * a month add up to that month's statement exactly, deductions and rounding included.
 */

const FX_FALLBACK = 15_800;
const STAY = sql`b.status in ('confirmed', 'checked_in', 'checked_out')`;

interface Share {
  villa_id: string | null;
  villa: string | null;
}

async function sharesBetween(organizationId: string, ownerId: string, from: string, to: string): Promise<Share[]> {
  return rowsOf<Share>(
    await requireDb().execute(sql`
      select distinct s.villa_id::text as villa_id, v.unit_code as villa
        from ownership_shares s
        left join villas v on v.id = s.villa_id
        left join projects p on p.id = coalesce(v.project_id, s.project_id)
       where s.owner_id = ${ownerId}::uuid and s.status = 'active' and s.starts_on <= ${to}::date and (s.ends_on is null or s.ends_on >= ${from}::date)
         and coalesce(s.organization_id, p.organization_id) = ${organizationId}::uuid
       order by 2`),
  );
}

async function money(organizationId: string, ownerId: string, weekStart: string): Promise<WeeklyContent["money"]> {
  const { getUsdToIdr } = await import("@/features/integrations/fx-service");
  const fxUsdToIdr = (await getUsdToIdr().catch(() => FX_FALLBACK)) || FX_FALLBACK;
  const sums = new Map<string, { gross: bigint; net: bigint }>();
  for (const seg of monthSegments(weekStart)) {
    const shares = await sharesBetween(organizationId, ownerId, seg.monthStart, seg.monthEnd);
    const villaIds = shares.flatMap((s) => (s.villa_id ? [s.villa_id] : []));
    // Statements are per villa; an owner with only a pool share has one without a villa.
    for (const villaId of villaIds.length ? villaIds : shares.length ? [null] : []) {
      const upTo = async (through: string) => {
        const res = await generateOwnerStatement({
          organizationId,
          ownerId,
          villaId,
          periodId: "",
          preview: { periodStart: seg.monthStart, periodEnd: seg.monthEnd, through, fxUsdToIdr },
        });
        if (res.ok) return res.totals!;
        if (res.reason === "no_active_shares" || res.reason === "no_shares_in_scope") return null;
        throw new Error(`Statement figures not computed: ${res.reason}`);
      };
      const end = await upTo(seg.to);
      if (!end) continue;
      const before = seg.from > seg.monthStart ? await upTo(addDays(seg.from, -1)) : null;
      const sum = sums.get(end.currency) ?? { gross: 0n, net: 0n };
      sum.gross += end.grossRevenueMinor - (before?.grossRevenueMinor ?? 0n);
      sum.net += end.netPayoutMinor - (before?.netPayoutMinor ?? 0n);
      sums.set(end.currency, sum);
    }
  }
  return [...sums].map(([currency, s]) => ({ currency, grossMinor: s.gross.toString(), netMinor: s.net.toString() }));
}

/** No guest names or contacts, and no free text that could carry them. */
export async function weeklyContent(organizationId: string, ownerId: string, weekStart: string, today = baliDate()): Promise<WeeklyContent> {
  return runWithOrgContext(organizationId, async () => {
    const db = requireDb();
    const weekEnd = addDays(weekStart, 6);
    const held = async (from: string, to: string) => (await sharesBetween(organizationId, ownerId, from, to)).filter((s) => s.villa_id);
    const [week, now] = await Promise.all([held(weekStart, weekEnd), held(today, today)]);
    const list = (s: Share[]) => sql.join([...new Set(s.map((x) => x.villa_id!))].map((i) => sql`${i}::uuid`), sql`, `);

    let nights = 0;
    let works: WeeklyContent["works"] = [];
    const villaCount = new Set(week.map((s) => s.villa_id)).size;
    if (villaCount) {
      const stays = rowsOf<{ check_in: string; check_out: string }>(
        await db.execute(sql`
          select b.check_in::text as check_in, b.check_out::text as check_out from bookings b
           where b.villa_id in (${list(week)}) and ${STAY} and b.check_in <= ${weekEnd}::date and b.check_out > ${weekStart}::date`),
      );
      const end = addDays(weekEnd, 1);
      nights = stays.reduce((n, b) => n + calculateNights(b.check_in > weekStart ? b.check_in : weekStart, b.check_out < end ? b.check_out : end), 0);
      const inWeek = (col: string) => sql`(${sql.raw(col)} at time zone 'Asia/Makassar')::date between ${weekStart}::date and ${weekEnd}::date`;
      works = rowsOf<{ villa: string; cleanings: string; done: string; open: string }>(
        await db.execute(sql`
          select v.unit_code as villa,
                 (select count(*) from operation_tasks t where t.villa_id = v.id and t.category = 'housekeeping' and t.status in ('completed', 'approved') and ${inWeek("t.completed_at")}) as cleanings,
                 (select count(*) from maintenance_tickets m where m.villa_id = v.id and m.status in ('resolved', 'closed') and ${inWeek("coalesce(m.resolved_at, m.closed_at)")}) as done,
                 (select count(*) from maintenance_tickets m where m.villa_id = v.id and m.status not in ('resolved', 'closed', 'cancelled')) as open
            from villas v where v.id in (${list(week)}) order by v.unit_code`),
      )
        .map((w) => ({ villa: w.villa, cleanings: Number(w.cleanings), repairsDone: Number(w.done), repairsOpen: Number(w.open) }))
        .filter((w) => w.cleanings + w.repairsDone + w.repairsOpen > 0);
    }

    const arrivals = now.length
      ? rowsOf<{ villa: string; check_in: string; nights: number }>(
          await db.execute(sql`
            select v.unit_code as villa, b.check_in::text as check_in, b.nights from bookings b join villas v on v.id = b.villa_id
             where b.villa_id in (${list(now)}) and b.status in ('confirmed', 'checked_in') and b.check_in >= ${today}::date and b.check_in < ${addDays(today, 14)}::date
             order by b.check_in, v.unit_code limit 10`),
        ).map((a) => ({ villa: a.villa, checkIn: a.check_in, nights: Number(a.nights) }))
      : [];

    return {
      weekStart,
      weekEnd,
      money: await money(organizationId, ownerId, weekStart),
      nights,
      availableNights: villaCount * nightsInRange(weekStart, weekEnd),
      arrivals,
      works,
    };
  });
}
