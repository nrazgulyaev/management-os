import Link from "next/link";
import { DateTile, FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { listVillas } from "@/features/villas/services";
import { quoteForRange } from "@/features/pricing/services";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Check a price" };
export const dynamic = "force-dynamic";

const isDay = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const weekday = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const FROM = { override: "Set for this date", season: "Season price", base: "Usual price" };

export default async function QuoteTesterPage({ searchParams }: { searchParams: Promise<{ villaId?: string; checkIn?: string; checkOut?: string }> }) {
  const sp = await searchParams;
  const villas = await listVillas();
  const villa = villas.find((v) => v.id === sp.villaId);
  const asked = !!villa && isDay(sp.checkIn) && isDay(sp.checkOut);
  const backwards = asked && sp.checkOut! <= sp.checkIn!;
  const q = asked && !backwards ? await quoteForRange({ villaId: villa.id, checkIn: sp.checkIn!, checkOut: sp.checkOut! }) : null;
  const nights = q ? `${q.nights} ${q.nights === 1 ? "night" : "nights"}` : "";
  const planHref = q?.ratePlanId ? `/dashboard/bookings/rates/${q.ratePlanId}` : null;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/bookings/rates", label: "Rate plans" }} title="Check a price" lead="The same answer your website gets when it asks for the price of a stay. It does not check whether the villa is free." />

      {/* GET form: the address keeps the choice */}
      <form className="price-ask" data-four>
        <label>
          <span>Villa</span>
          <select name="villaId" defaultValue={villa?.id ?? ""} required className="select">
            <option value="">Choose a villa</option>
            {villas.map((v) => (
              <option key={v.id} value={v.id}>
                {v.unitCode}, {v.projectName ?? "no project"}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Arrival</span>
          <input type="date" name="checkIn" defaultValue={sp.checkIn ?? ""} required className="input" />
        </label>
        <label>
          <span>Departure</span>
          <input type="date" name="checkOut" defaultValue={sp.checkOut ?? ""} required className="input" />
        </label>
        <button type="submit" className="btn btn-accent">
          Show price
        </button>
        {backwards && <p data-bad>The departure date has to be after the arrival date.</p>}
      </form>

      {q?.reason === "no_plan" && (
        <WorkCard title="No price yet">
          <div className="ask">
            <p className="case-text">{villa!.unitCode} has no rate plan, and neither does its project.</p>
            <Link href="/dashboard/bookings/rates" className="btn btn-primary">
              Open rate plans
            </Link>
          </div>
        </WorkCard>
      )}

      {q && q.reason !== "no_plan" && (
        <>
          <FigureStrip
            lead={
              q.available
                ? { label: `${nights}, ${stayDay(sp.checkIn!)} to ${stayDay(sp.checkOut!)}`, value: formatMoneyMinor(q.grossAmountMinor, q.currency), sub: "Before taxes and extras" }
                : { label: "This stay cannot be booked", value: q.reason === "min_los_violation" ? "Too short" : "Closed", sub: q.reason === "min_los_violation" ? `The shortest stay is ${q.minLosWarning} nights.` : "One of these nights is closed for booking." }
            }
            rest={[
              { label: "Average night", value: q.nights ? formatMoneyMinor(Math.round(q.grossAmountMinor / q.nights), q.currency) : "No price", sub: nights },
              { label: "Shortest stay", value: q.minLosWarning ? `${q.minLosWarning} ${q.minLosWarning === 1 ? "night" : "nights"}` : "Any", sub: "For these dates" },
            ]}
          />
          <WorkCard
            title="Night by night"
            count={q.breakdown.length}
            aside={
              planHref && (
                <Link href={planHref} className="btn btn-secondary">
                  Open the plan
                </Link>
              )
            }
          >
            <ul className="rules priced">
              {q.breakdown.map((n) => (
                <li key={n.date}>
                  <DateTile iso={n.date} tone={n.stopSell ? "quiet" : undefined} />
                  <div>
                    <b>{weekday(n.date)}</b>
                    <small>{FROM[n.source]}</small>
                  </div>
                  <span data-closed={n.stopSell || undefined}>{n.stopSell ? "Closed" : formatMoneyMinor(n.nightlyRateMinor, q.currency)}</span>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
