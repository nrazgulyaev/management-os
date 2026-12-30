import Link from "next/link";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { listVillas } from "@/features/villas/services";
import { quoteDynamicCalendar } from "@/features/dynamic-pricing/services";
import { requireOrgId } from "@/features/auth/require-org";

export const metadata = { title: "Price calendar" };
export const dynamic = "force-dynamic";

const SHUT: Record<string, string> = { stop_sell: "Closed", guest_booking: "Booked", blocked: "Blocked" };
const CHANNELS: Record<string, string> = { direct: "Your own site", airbnb: "Airbnb", booking_com: "Booking.com", vrbo: "Vrbo", manual: "By hand" };

export default async function PricingCalendarPage({
  searchParams,
}: {
  searchParams?: Promise<{ villa?: string; channel?: string; from?: string; days?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const villas = await listVillas();
  const villaId = sp.villa ?? villas[0]?.id;
  const channelKey = sp.channel ?? "direct";
  const from = sp.from ?? baliDate();
  const days = Math.max(1, Math.min(60, Number(sp.days ?? 28)));
  // Pass org so a raw ?villa= for another tenant resolves to no rule set.
  const organizationId = await requireOrgId();
  const cal = villaId
    ? await quoteDynamicCalendar({ villaId, startDate: from, days, channelKey, organizationId })
    : { ruleSet: null, cells: [] };
  const bookable = cal.cells.filter((c) => c.available).length;
  const lead = cal.cells[0] ? (new Date(`${cal.cells[0].date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const rates = cal.cells.filter((c) => c.available).map((c) => Number(c.finalRateMinor));
  const low = Math.min(...rates);
  const high = Math.max(...rates);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/pricing", label: "Prices" }} title="Price calendar" lead="What a night costs on each channel. Darker nights cost more." />

      {/* GET form: the address keeps the choice */}
      <form className="price-ask">
        <label>
          <span>Villa</span>
          <select name="villa" defaultValue={villaId ?? ""} className="select">
            {villas.map((v) => (
              <option key={v.id} value={v.id}>
                {v.unitCode}, {v.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Channel</span>
          <select name="channel" defaultValue={channelKey} className="select">
            {Object.entries(CHANNELS).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>From</span>
          <input name="from" type="date" defaultValue={from} className="input" />
        </label>
        <label>
          <span>Nights</span>
          <input name="days" type="number" defaultValue={String(days)} min={1} max={60} className="input" />
        </label>
        <button type="submit" className="btn btn-accent">
          Show
        </button>
      </form>

      <WorkCard
        title={cal.ruleSet ? cal.ruleSet.name : "Nights"}
        note={cal.cells.length > 0 ? `${bookable} of ${cal.cells.length} nights can be booked${cal.cells[0] ? `, prices in ${cal.cells[0].currency}` : ""}` : undefined}
      >
        {cal.cells.length === 0 ? (
          <div className="ask">
            <p className="case-text">{villas.length === 0 ? "Add a villa first, then its nights appear here." : "This villa has no price rules yet."}</p>
            <Link href={villas.length === 0 ? "/dashboard/villas" : "/dashboard/pricing/rule-sets"} className="btn btn-primary">
              {villas.length === 0 ? "Open villas" : "Open price rules"}
            </Link>
          </div>
        ) : (
          <>
            <div className="price-week" aria-hidden>
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <ol className="price-days">
              {cal.cells.map((c, i) => {
                const weight = high > low ? (Number(c.finalRateMinor) - low) / (high - low) : 0;
                return (
                  <li
                    key={c.date}
                    data-shut={!c.available || undefined}
                    style={{
                      ...(i === 0 ? { gridColumnStart: lead + 1 } : {}),
                      ...(c.available ? { background: `color-mix(in srgb, var(--t-second) ${Math.round(7 + weight * 26)}%, var(--t-paper))` } : {}),
                    }}
                  >
                    <small>
                      {Number(c.date.slice(8))}
                      <i data-keep={i === 0 || c.date.endsWith("-01") || undefined}> {stayDay(c.date).replace(/^\d+\s*/, "")}</i>
                    </small>
                    {c.available ? <b>{Math.round(Number(c.finalRateMinor) / 100).toLocaleString("en-GB")}</b> : <span>{SHUT[c.reason] ?? humanize(c.reason)}</span>}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </WorkCard>
    </div>
  );
}
