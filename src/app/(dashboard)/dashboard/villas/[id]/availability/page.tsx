import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarBlockAddButton } from "@/components/availability/block-add-button";
import { CancelBlockButton } from "@/components/availability/cancel-block-button";
import { ConflictNotice } from "@/components/availability/conflict-notice";
import { NOW, taken } from "@/components/availability/words";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { CONFLICT_HREF } from "@/features/availability/calendar";
import { listChannelConflicts, listVillaCalendarBlocks } from "@/features/availability/services";
import { quoteDynamicCalendar } from "@/features/dynamic-pricing/services";
import { quoteForRange } from "@/features/pricing/services";
import { getCurrentVillaReadiness } from "@/features/readiness/services";
import { getDb } from "@/lib/db/client";
import { projects as projectsTable, villas } from "@/lib/db/schema/projects";
import { safeQuery } from "@/lib/development/safe-query";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Days and prices" };
export const dynamic = "force-dynamic";

const DAYS = 30;
const DAY = 86_400_000;

export default async function VillaAvailabilityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();
  if (!db) notFound();
  const organizationId = await requireOrgId();
  const [villa] = await db
    .select({ id: villas.id, unitCode: villas.unitCode, name: villas.name, projectName: projectsTable.name })
    .from(villas)
    .innerJoin(projectsTable, eq(projectsTable.id, villas.projectId))
    .where(and(eq(villas.id, id), eq(projectsTable.organizationId, organizationId)))
    .limit(1);
  if (!villa) notFound();

  const today = baliDate();
  const start = Date.parse(`${today}T00:00:00Z`);
  const end = new Date(start + DAYS * DAY).toISOString().slice(0, 10);
  const [blocks, readiness, card, rules, conflicts] = await Promise.all([
    listVillaCalendarBlocks({ villaId: id, rangeStart: new Date(start), rangeEnd: new Date(start + DAYS * DAY), status: "active", limit: 200 }),
    getCurrentVillaReadiness(id),
    quoteForRange({ villaId: id, checkIn: today, checkOut: end }),
    quoteDynamicCalendar({ villaId: id, startDate: today, days: DAYS, channelKey: "direct", organizationId }),
    safeQuery("villa.availability.conflicts", listChannelConflicts(organizationId, today, end, id), []),
  ]);

  // The live price rules win. Without them the old price list still answers.
  const priced = new Map<string, { minor: bigint | number; currency: string } | "closed">();
  if (rules.cells.length > 0) for (const c of rules.cells) priced.set(c.date, c.available ? { minor: c.finalRateMinor, currency: c.currency } : "closed");
  else if (card.available) for (const n of card.breakdown) priced.set(n.date, { minor: n.nightlyRateMinor, currency: card.currency });

  const days = Array.from({ length: DAYS }, (_, i) => {
    const date = new Date(start + i * DAY).toISOString().slice(0, 10);
    return {
      date,
      block: blocks.find((b) => b.startsAt.slice(0, 10) <= date && b.endsAt.slice(0, 10) > date),
      clash: conflicts.some((c) => c.checkIn <= date && c.checkOut > date),
      price: priced.get(date),
    };
  });
  const free = days.filter((d) => !d.block && !d.clash && d.price !== "closed");
  const prices = free.flatMap((d) => (typeof d.price === "object" ? [Number(d.price.minor)] : []));
  const currency = days.map((d) => d.price).find((p) => typeof p === "object")?.currency ?? "USD";
  const average = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
  const state = NOW[readiness?.readinessStatus ?? ""];
  const blank = (new Date(start).getUTCDay() + 6) % 7;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: `/dashboard/villas/${id}`, label: villa.name ?? villa.unitCode }}
        title="Days and prices"
        lead={`The next ${DAYS} days: what is free, for how much, and what takes the rest.`}
        actions={<CalendarBlockAddButton villas={[{ id, label: `${villa.unitCode} · ${villa.projectName}` }]} />}
      />
      <ConflictNotice conflicts={conflicts} />
      <FigureStrip
        lead={{ label: "Free nights", value: `${free.length} of ${DAYS}`, share: free.length / DAYS, sub: `until ${stayDay(end)}` }}
        rest={[
          { label: "Price of a free night", value: average === null ? "No price" : formatMoneyMinor(average, currency), sub: average === null ? "guests cannot book without it" : "on average, booked with us", tone: average === null ? "danger" : undefined },
          { label: "The villa now", value: state?.label ?? "Not known", tone: state?.tone === "danger" ? "danger" : undefined },
        ]}
      />
      <WorkCard
        title="Night by night"
        note={rules.ruleSet ? `Prices from ${rules.ruleSet.name}` : average !== null ? "Prices from the price list" : undefined}
        aside={
          <Link className="btn" href="/dashboard/pricing">
            Prices
          </Link>
        }
      >
        <ol className="night-grid">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <li key={d} className="wd" aria-hidden>
              {d}
            </li>
          ))}
          {days.map((d, i) => (
            <li key={d.date} style={i === 0 ? { gridColumnStart: blank + 1 } : undefined} data-kind={d.clash ? "clash" : d.block ? taken(d.block.blockType).kind : d.price === "closed" ? "closed" : undefined}>
              <b>{i === 0 || d.date.endsWith("-01") ? stayDay(d.date) : Number(d.date.slice(8))}</b>
              {d.clash ? (
                <Link href={CONFLICT_HREF}>Double booking</Link>
              ) : (
                <span>{d.block ? taken(d.block.blockType).label : typeof d.price === "object" ? formatMoneyMinor(d.price.minor, d.price.currency) : d.price === "closed" ? "Not on sale" : "No price"}</span>
              )}
            </li>
          ))}
        </ol>
      </WorkCard>
      <WorkCard title="What takes the days" count={blocks.length || undefined}>
        {blocks.length === 0 ? (
          <p className="case-none">Nothing. All the days are open for booking.</p>
        ) : (
          <ul className="stays launch">
            {blocks.map((b) => {
              const [from, to] = [b.startsAt.slice(0, 10), b.endsAt.slice(0, 10)];
              const nights = nightsBetween(from, to);
              return (
                <li key={b.id}>
                  <div className="who">
                    <b>{from === to ? stayDay(from) : `${stayDay(from)} to ${stayDay(to)}`}</b>
                  </div>
                  <div className="said">
                    {b.title}
                    {nights > 0 && <small>{`${nights} ${nights === 1 ? "night" : "nights"}`}</small>}
                  </div>
                  <StateDot tone={taken(b.blockType).tone}>{taken(b.blockType).label}</StateDot>
                  <div className="acts">{b.sourceType === "booking" && b.sourceId ? <Link className="btn btn-sm btn-ghost" href={`/dashboard/bookings/${b.sourceId}`}>Open the booking</Link> : <CancelBlockButton id={b.id} />}</div>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
