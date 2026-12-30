import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { getRatePlanById, listOverridesForPlanInRange, listSeasonsForPlan } from "@/features/pricing/services";
import { quoteForRangePure } from "@/features/pricing/quote";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { RatePlanEditButton } from "@/components/pricing/rate-plan-edit-button";
import { SeasonAddButton } from "@/components/pricing/create-season-form";
import { DatePriceButton } from "@/components/pricing/upsert-override-form";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { planScope } from "../words";
import { YearLine } from "./year-line";

export const metadata = { title: "Rate plan" };
export const dynamic = "force-dynamic";

const nightsWord = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
/** "25 Dec", with the year when it is not this one. */
const day = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? stayDay(iso) : `${stayDay(iso)} ${iso.slice(0, 4)}`);

export default async function RatePlanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const plan = await getRatePlanById(id);
  if (!plan) notFound();

  const today = baliDate();
  const yearOn = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`.replace(/-02-29$/, "-03-01");
  const [seasons, dates, villas, projects] = await Promise.all([listSeasonsForPlan(id), listOverridesForPlanInRange(id, today, yearOn), listVillas(), listProjects()]);

  const money = (minor: number) => formatMoneyMinor(minor, plan.baseCurrency);
  const { breakdown: nights } = quoteForRangePure({ ratePlan: plan, seasons, overrides: dates, checkIn: today, checkOut: yearOn });
  const open = nights.filter((n) => !n.stopSell);
  const top = open.reduce<(typeof nights)[number] | null>((a, n) => (!a || n.nightlyRateMinor > a.nightlyRateMinor ? n : a), null);
  const low = open.reduce<(typeof nights)[number] | null>((a, n) => (!a || n.nightlyRateMinor < a.nightlyRateMinor ? n : a), null);
  const flat = !top || !low || top.nightlyRateMinor === low.nightlyRateMinor;
  const tonight = nights[0];
  const closed = nights.length - open.length;
  const why = { base: "The usual price", season: seasons.find((s) => s.id === tonight?.seasonId)?.name ?? "Season price", override: "Set for this date" };

  const live = seasons.filter((s) => s.endsOn >= today);
  const past = seasons.filter((s) => s.endsOn < today);
  const seasonRow = (s: (typeof seasons)[number]) => {
    const times = Number(s.multiplier);
    const change = Math.round((times - 1) * 100);
    return (
      <li key={s.id}>
        <DateTile iso={s.startsOn} tone={s.stopSell || s.endsOn < today ? "quiet" : undefined} />
        <div>
          <b>{s.name}</b>
          <small>
            {s.startsOn.slice(0, 4) === s.endsOn.slice(0, 4) ? stayDay(s.startsOn) : day(s.startsOn, today)} to {day(s.endsOn, today)}
            {s.nightlyRateMinor === null && change !== 0 ? `, ${Math.abs(change)}% ${change > 0 ? "above" : "below"} the usual price` : ""}
            {s.minLos ? `, from ${nightsWord(s.minLos)}` : ""}
          </small>
        </div>
        <span data-closed={s.stopSell || undefined}>{s.stopSell ? "Closed" : money(s.nightlyRateMinor ?? Math.round(plan.baseNightlyRateMinor * times))}</span>
      </li>
    );
  };

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings/rates", label: "Rate plans" }}
        title={plan.name}
        lead={planScope(plan)}
        actions={
          <>
            {plan.status !== "active" && <StateDot tone="quiet">Put away, sets no prices</StateDot>}
            <RatePlanEditButton plan={plan} villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName ?? "no project"}` }))} projects={projects.map((p) => ({ id: p.id, label: p.name }))} />
          </>
        }
      />
      <FigureStrip
        lead={{ label: "Tonight", value: tonight?.stopSell ? "Closed" : money(tonight?.nightlyRateMinor ?? plan.baseNightlyRateMinor), sub: tonight ? why[tonight.source] : undefined }}
        rest={[
          { label: "Usual price", value: money(plan.baseNightlyRateMinor), sub: plan.managementFeePercent ? `Management fee ${Number(plan.managementFeePercent)}%` : "A night without a season" },
          { label: "Highest", value: top ? money(top.nightlyRateMinor) : "None", sub: flat ? "The same all year" : `From ${day(top!.date, today)}` },
          { label: "Closed nights", value: closed, sub: "In the next 12 months" },
        ]}
      />
      {(!flat || closed > 0) && (
        <WorkCard title="The year ahead" note="Price of each night. Gaps are closed dates.">
          <YearLine nights={nights} currency={plan.baseCurrency} />
        </WorkCard>
      )}
      <div className="set-pair">
        <WorkCard title="Seasons" count={live.length || undefined} aside={<SeasonAddButton ratePlanId={id} currency={plan.baseCurrency} />}>
          {live.length === 0 ? <p className="case-none">No seasons ahead. Every night costs the usual price.</p> : <ul className="rules priced">{live.map(seasonRow)}</ul>}
          {live.length > 1 && <p className="case-none">If two seasons share a date, the one that starts earlier wins.</p>}
          {past.length > 0 && (
            <details className="rules-gone">
              <summary>
                Past seasons <span>{past.length}</span>
              </summary>
              <ul className="rules priced">{past.map(seasonRow)}</ul>
            </details>
          )}
        </WorkCard>
        <WorkCard title="Single dates" count={dates.length || undefined} aside={<DatePriceButton ratePlanId={id} currency={plan.baseCurrency} />}>
          {dates.length === 0 ? (
            <p className="case-none">No single dates in the next 12 months. Use them for holidays, events or a night you want to close.</p>
          ) : (
            <ul className="rules priced">
              {dates.map((o) => (
                <li key={o.id}>
                  <DateTile iso={o.stayDate} tone={o.stopSell ? "quiet" : undefined} />
                  <div>
                    <b>{o.notes || new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${o.stayDate}T00:00:00Z`))}</b>
                    <small>
                      {o.stopSell ? "No booking" : o.nightlyRateMinor === null ? "Usual price" : "Own price"}
                      {o.minLos ? `, from ${nightsWord(o.minLos)}` : ""}
                      {o.stayDate.slice(0, 4) !== today.slice(0, 4) ? `, ${o.stayDate.slice(0, 4)}` : ""}
                    </small>
                  </div>
                  <span data-closed={o.stopSell || undefined}>{o.stopSell ? "Closed" : money(o.nightlyRateMinor ?? plan.baseNightlyRateMinor)}</span>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </div>
      <p className="set-side">
        To see the price of a whole stay, open <Link href={`/dashboard/bookings/rates/quote${plan.villaId ? `?villaId=${plan.villaId}` : ""}`}>Check a price</Link>.
      </p>
    </div>
  );
}
