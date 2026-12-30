import Link from "next/link";
import { ChannelName } from "@/components/channels/channel-mark";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listQuoteLogs } from "@/features/dynamic-pricing/services";
import { listVillas } from "@/features/villas/services";
import { humanize } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Asked prices" };
export const dynamic = "force-dynamic";

const CHANNELS: Record<string, string> = { direct: "Direct", airbnb: "Airbnb", booking_com: "Booking.com", vrbo: "Vrbo", manual: "Added by hand" };
const WHY_NOT: Record<string, string> = {
  min_los: "Stay too short",
  stop_sell: "Closed dates",
  unavailable: "Villa taken",
  no_nights: "No nights",
  closed_to_arrival: "No arrivals",
  closed_to_departure: "No departures",
};

export default async function AskedPricesPage() {
  const [rows, villas] = await Promise.all([listQuoteLogs({ limit: 200 }), listVillas().catch(() => [])]);
  const codes = new Map(villas.map((v) => [v.id, v.unitCode]));
  const refused = rows.filter((r) => !r.available);
  const guests = rows.filter((r) => r.publicQuote).length;
  const counts = new Map<string, number>();
  for (const r of refused) counts.set(r.reason ?? "unavailable", (counts.get(r.reason ?? "unavailable") ?? 0) + 1);
  const topReason = [...counts].sort((a, b) => b[1] - a[1])[0];
  const try_ = (
    <Link href="/dashboard/pricing/quote" className="btn btn-accent">
      Price a stay
    </Link>
  );

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/pricing", label: "Prices" }} title="Asked prices" lead="Dates people asked a price for, and what they were told." actions={rows.length > 0 && try_} />
      {rows.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="Nobody has asked yet" actions={try_}>
          When a guest checks dates on the booking site, the dates and the price they saw appear here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Got a price", value: `${Math.round(((rows.length - refused.length) / rows.length) * 100)}%`, share: (rows.length - refused.length) / rows.length, sub: `${rows.length - refused.length} of the last ${rows.length} requests` }}
            rest={[
              { label: "Turned away", value: refused.length, sub: topReason ? `most often: ${(WHY_NOT[topReason[0]] ?? String(humanize(topReason[0]))).toLowerCase()}` : "nobody", tone: refused.length > 0 ? "danger" : undefined },
              { label: "Asked by guests", value: guests, sub: `${rows.length - guests} by your team` },
            ]}
          />
          <WorkCard title="Requests" count={rows.length} note="Newest first">
            <ul className="stays ways">
              {rows.map((l) => (
                <li key={l.id} data-past={!l.available || undefined}>
                  <div className="who">
                    <b>
                      {stayDay(l.checkIn)} to {stayDay(l.checkOut)}
                    </b>
                    <small>
                      {l.nights} {l.nights === 1 ? "night" : "nights"}
                      {l.villaId && codes.has(l.villaId) ? `, ${codes.get(l.villaId)}` : ""}
                    </small>
                  </div>
                  <div className="when">
                    <ChannelName channel={l.channelKey} name={CHANNELS[l.channelKey] ?? String(humanize(l.channelKey))} />
                  </div>
                  <div className="when">
                    <b>{l.publicQuote ? "A guest" : "Your team"}</b>
                    <small>{stayMoment(l.createdAt)}</small>
                  </div>
                  <StateDot tone={l.available ? "ok" : "warn"}>{l.available ? "Got a price" : (WHY_NOT[l.reason ?? ""] ?? "Not free")}</StateDot>
                  <div className="sum">{l.available ? formatMoneyMinor(l.totalMinor, l.currency) : ""}</div>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
