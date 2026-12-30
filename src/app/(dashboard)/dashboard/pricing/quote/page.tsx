import Link from "next/link";
import { DateTile, FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { listVillas } from "@/features/villas/services";
import { quoteDynamicStay } from "@/features/dynamic-pricing/services";
import { priceReason, type StayQuoteReason } from "@/features/dynamic-pricing/quote-pure";
import { requireOrgId } from "@/features/auth/require-org";
import { humanize } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Price a stay" };
export const dynamic = "force-dynamic";

const CHANNELS: Record<string, string> = { direct: "Direct", airbnb: "Airbnb", booking_com: "Booking.com", vrbo: "Vrbo", manual: "Added by hand" };

const WHY_NOT: Record<Exclude<StayQuoteReason, "ok">, { short: string; why?: string }> = {
  no_nights: { short: "No nights", why: "The departure date has to be after the arrival date." },
  min_los: { short: "Too short" },
  stop_sell: { short: "Closed", why: "One of these nights is closed for sale." },
  closed_to_arrival: { short: "No arrival", why: "Guests cannot arrive on the first date." },
  closed_to_departure: { short: "No departure", why: "Guests cannot leave on the last date." },
  unavailable: { short: "Taken", why: "The villa is taken on one of these nights." },
};

const weekday = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export default async function PriceAStayPage({ searchParams }: { searchParams?: Promise<{ villa?: string; checkIn?: string; checkOut?: string; channel?: string }> }) {
  const sp = (await searchParams) ?? {};
  const villas = await listVillas();
  const villa = villas.find((v) => v.id === sp.villa) ?? villas[0];
  const channel = sp.channel && CHANNELS[sp.channel] ? sp.channel : "direct";
  const isDay = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
  const organizationId = await requireOrgId();
  const result =
    villa && isDay(sp.checkIn) && isDay(sp.checkOut)
      ? await quoteDynamicStay({ villaId: villa.id, checkIn: sp.checkIn!, checkOut: sp.checkOut!, channelKey: channel, publicQuote: false, organizationId })
      : null;
  const stay = result?.stay;
  const noRules = !!result && !result.ruleSet;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/pricing", label: "Prices" }} title="Price a stay" lead="Choose a villa and dates to see what a guest pays and where every night's price comes from." />

      {/* GET form: the address keeps the choice */}
      <form className="price-ask" data-wide>
        <label>
          <span>Villa</span>
          <select name="villa" defaultValue={villa?.id ?? ""} className="select">
            {villas.map((v) => (
              <option key={v.id} value={v.id}>
                {v.unitCode}, {v.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Arrival</span>
          <input name="checkIn" type="date" required defaultValue={sp.checkIn} className="input" />
        </label>
        <label>
          <span>Departure</span>
          <input name="checkOut" type="date" required defaultValue={sp.checkOut} className="input" />
        </label>
        <label>
          <span>Channel</span>
          <select name="channel" defaultValue={channel} className="select">
            {Object.entries(CHANNELS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-accent">
          Show price
        </button>
      </form>

      {noRules && (
        <WorkCard title="No price yet">
          <div className="ask">
            <p className="case-text">{villa.unitCode} has no price rules, so there is nothing to count from.</p>
            <Link href="/dashboard/pricing/rule-sets" className="btn btn-primary">
              Open price rules
            </Link>
          </div>
        </WorkCard>
      )}

      {stay && !noRules && (
        <>
          <FigureStrip
            lead={
              stay.available
                ? { label: `${stay.nights} ${stay.nights === 1 ? "night" : "nights"}, ${stayDay(stay.checkIn)} to ${stayDay(stay.checkOut)}`, value: formatMoneyMinor(stay.totalMinor, stay.currency), sub: "Before taxes and extras" }
                : {
                    label: "This stay cannot be booked",
                    value: stay.reason === "ok" ? "Not free" : WHY_NOT[stay.reason].short,
                    sub: stay.reason === "min_los" ? `The shortest stay is ${stay.requiredMinLos} nights${stay.minLosName ? `: ${stay.minLosName}` : ""}.` : stay.reason === "ok" ? undefined : WHY_NOT[stay.reason].why,
                  }
            }
            rest={[
              { label: "Average night", value: stay.available ? formatMoneyMinor(stay.averageNightlyMinor, stay.currency) : "No price", sub: CHANNELS[channel] === "Direct" ? "booked directly" : `on ${CHANNELS[channel]}` },
              { label: "Shortest stay", value: stay.requiredMinLos ? `${stay.requiredMinLos} ${stay.requiredMinLos === 1 ? "night" : "nights"}` : "Any", sub: stay.minLosName ?? "for this arrival date" },
              { label: "Base price", value: formatMoneyMinor(result.ruleSet!.baseRateMinor, stay.currency), sub: result.ruleSet!.name },
            ]}
          />
          {stay.nightly.length > 0 && (
            <WorkCard title="Night by night" count={stay.nightly.length} aside={<Link href={`/dashboard/pricing/rule-sets/${result.ruleSet!.id}`} className="btn btn-secondary">Change rules</Link>}>
              <ul className="rules priced">
                {stay.nightly.map((n) => (
                  <li key={n.date}>
                    <DateTile iso={n.date} tone={n.available ? undefined : "quiet"} />
                    <div>
                      <b>{weekday(n.date)}</b>
                      <small>{n.available ? priceReason(n.explanationSteps).replace(channel, CHANNELS[channel]) : n.unavailableReason === "stop_sell" ? "Closed for sale" : humanize(n.unavailableReason ?? "Taken")}</small>
                    </div>
                    <span data-closed={!n.available || undefined}>{n.available ? formatMoneyMinor(n.finalRateMinor, n.currency) : "Closed"}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
