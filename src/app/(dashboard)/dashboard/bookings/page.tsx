import { ChannelName } from "@/components/channels/channel-mark";
import { RefreshOnCalendarChange } from "@/components/calendar/use-calendar-changes";
import Link from "next/link";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { CareBar } from "@/components/villa-care/care-bar";
import { careForWindow } from "@/features/villa-care/window";
import { OccupancyCalendar } from "@/components/bookings/occupancy-calendar";
import {
  listBookingsForCabinet,
  getBookingsKpis,
  getNext14NightsTimeline,
} from "@/features/bookings/bookings-cabinet-queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { BookingsListClient, type BookingRowVM } from "./_list-client";
import { BookingAddButton } from "@/components/bookings/booking-add-button";
import { listVillas, getVillaById } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { listGuests } from "@/features/guests/services";
import { requireOrgId } from "@/features/auth/require-org";
import { stayTimeViews, type StayToShow } from "@/features/stay-times/view";
import type { StayTimeVM } from "@/components/stay-times/stay-time";
import { safeQuery } from "@/lib/development/safe-query";
import { baliToday } from "@/lib/greeting";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";
import { parseFilters } from "@/lib/url-state";

/**
 * Bookings: today in figures, the next guests to arrive, the whole list and
 * the coming 14 nights by villa.
 */

export const metadata = { title: "Bookings" };
export const dynamic = "force-dynamic";

const FX_USD_TO_IDR = 15_800;
const NIGHTS = 14;
/** The list holds this many stays; the CSV has all of them. */
const LIST_LIMIT = 300;

const fmtUsd = (minor: bigint) => `$${Math.round(Number(minor) / 100).toLocaleString("en-US")}`;

function fmtIdrFromUsd(usdMinor: bigint): string {
  const idr = (Number(usdMinor) / 100) * FX_USD_TO_IDR;
  if (idr >= 1_000_000_000) return `IDR ${(idr / 1_000_000_000).toFixed(2)}B`;
  if (idr >= 1_000_000) return `IDR ${(idr / 1_000_000).toFixed(1)}M`;
  return `IDR ${Math.round(idr / 1000)}K`;
}

const guests = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

type SearchParams = Record<string, string | string[] | undefined>;

export default async function BookingsPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  const params = (await searchParams) ?? {};
  // Chips come from the URL, so a deep link opens with the right ones.
  const initialActive = parseFilters(params, ["status", "channel", "date"]);

  // Villa drill-down — /dashboard/villas/[id] links here with ?villa=<id>.
  // getVillaById is org-scoped, so a forged/cross-org id resolves to null
  // (no banner). The filter is also applied server-side in the org-scoped
  // listBookingsForCabinet query, so even an un-resolved id never widens
  // beyond the caller's org.
  const villaParam = typeof params.villa === "string" ? params.villa : undefined;
  const villaFilter = villaParam
    ? await getVillaById(villaParam).catch(() => null)
    : null;

  const today = baliDate();
  const [list, kpis, timeline] = await Promise.all([
    listBookingsForCabinet(LIST_LIMIT, villaParam, "soonest").catch(() => []),
    getBookingsKpis().catch(() => null),
    getNext14NightsTimeline(today, NIGHTS).catch(() => []),
  ]);
  // Data for the "New booking" modal (the real BookingForm — villa dropdown,
  // channels, guests). Same shapes as /dashboard/bookings/new.
  const [villaList, channelList, guestList] = await Promise.all([
    listVillas().catch(() => []),
    listBookingChannels().catch(() => []),
    listGuests().catch(() => []),
  ]);

  const ctx = await getCurrentUserContext();
  const care = await careForWindow({ ctx, start: today, nights: NIGHTS });
  // The same rule as on the booking itself: cleaners and technicians see stays, not what they cost.
  const seesMoney = hasPermission(ctx, "finance.read") || hasPermission(ctx, "bookings.write");

  const photos = await getVillaHeroUrls([...new Set([...timeline.map((v) => v.villaId), ...list.map((b) => b.villaId)])]).catch(
    (): Record<string, string> => ({}),
  );
  // Arrivals to come and guests who leave today or tomorrow; the question is for the coming week.
  const times = await safeQuery(
    "bookings.stayTimes",
    requireOrgId().then((org) =>
      stayTimeViews(
        org,
        list.flatMap((b): StayToShow[] => {
          if (["confirmed", "checked_in"].includes(b.status) && b.checkIn < today && b.checkOut >= today && nightsBetween(today, b.checkOut) <= 1) {
            return [{ id: b.id, side: "departure", date: b.checkOut, mayAsk: true }];
          }
          if (["confirmed", "tentative"].includes(b.status) && b.checkIn >= today) {
            return [{ id: b.id, side: "arrival", date: b.checkIn, mayAsk: b.status === "confirmed" && nightsBetween(today, b.checkIn) <= 7 }];
          }
          return [];
        }),
      ),
    ),
    {} as Record<string, StayTimeVM>,
  );
  const next = list
    .filter((b) => b.checkIn >= today && ["confirmed", "tentative"].includes(b.status))
    .slice(0, 4);

  return (
    <div className="role-home work">
      <RefreshOnCalendarChange />
      <PortalHeading
        photo="bali-coast"
        title="Bookings"
        lead={`${baliToday()}. Arrivals, stays and free nights.`}
        actions={
          <>
            <BookingAddButton
              villas={villaList.map((v) => ({
                id: v.id,
                label: `${v.unitCode} · ${v.projectName}`,
              }))}
              channels={channelList.map((c) => ({ id: c.id, label: c.name, key: c.key }))}
              guests={guestList.map((g) => ({ id: g.id, label: g.fullName }))}
              label="New booking"
            />
            <Link href="/dashboard/bookings/calendar" className="btn btn-secondary">
              Calendar
            </Link>
            <Link href="/dashboard/bookings/new-by-type" className="btn btn-secondary">
              Book a free villa
            </Link>
          </>
        }
      >
        {kpis && timeline.length > 0 && (
          <>
            <GlassStat label="Arriving today" value={kpis.todayArrivals} />
            <GlassStat label="Staying tonight" value={kpis.inStayTonight} sub={`of ${timeline.length} villas`} />
            {seesMoney && kpis.gross7dUsdMinor > 0n && (
              <GlassStat label="Check-ins of the last 7 days" value={fmtIdrFromUsd(kpis.gross7dUsdMinor)} />
            )}
          </>
        )}
      </PortalHeading>

      {villaFilter && (
        <p className="work-filter">
          Only{" "}
          <Link href={`/dashboard/villas/${villaFilter.id}`}>
            {villaFilter.unitCode}
            {villaFilter.name ? ` · ${villaFilter.name}` : ""}
          </Link>
          <Link href="/dashboard/bookings">Show all villas</Link>
        </p>
      )}

      {next.length > 0 && (
        <section className="desk-card" data-list="arrivals">
          <div className="desk-head">
            <h2>Next to arrive</h2>
            <Link href="/dashboard/front-office/arrivals">Arrivals today</Link>
          </div>
          <ul>
            {next.map((b) => {
              const photo = photos[b.villaId];
              const ahead = nightsBetween(today, b.checkIn);
              return (
                <li key={b.id} className="stay-card">
                  <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                    <span className="glass">
                      <b>{b.villaCode}</b>
                      <span>
                        {ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : stayDay(b.checkIn)}
                        {times[b.id]?.known && ` ${times[b.id].text}`}
                      </span>
                    </span>
                  </div>
                  <div className="body">
                    <div>
                      <h3>
                        <Link href={`/dashboard/bookings/${b.id}`}>{b.guestName ?? "Guest name not given"}</Link>
                      </h3>
                      <p className="meta">
                        {[
                          `${b.nights} ${b.nights === 1 ? "night" : "nights"}, to ${stayDay(b.checkOut)}`,
                          b.adults + b.children > 0 ? guests(b.adults + b.children) : null,
                          b.status === "tentative" ? "not confirmed yet" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="meta">
                        <ChannelName channel={b.channelKey} name={b.channelName ?? "Direct"} />
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {list.length === 0 ? (
        <WorkEmpty
          title={villaFilter ? "No bookings for this villa yet" : "No bookings yet"}
          actions={
            <>
              <Link href="/dashboard/villas" className="btn btn-primary">
                {timeline.length === 0 ? "Add a villa" : "Open villas"}
              </Link>
              <Link href="/dashboard/channels" className="btn btn-secondary">
                Connect channels
              </Link>
            </>
          }
        >
          {timeline.length === 0
            ? "Start with a villa. Then connect Airbnb or Booking.com, or add the first booking by hand, and arrivals, stays and free nights appear here."
            : "Connect Airbnb or Booking.com, or add the first booking by hand. Arrivals, stays and free nights then appear here."}
        </WorkEmpty>
      ) : (
        <WorkCard
          title="All bookings"
          note={list.length === LIST_LIMIT ? `The nearest ${LIST_LIMIT} stays. The CSV file has all of them.` : undefined}
          aside={
            <a href="/dashboard/bookings/export" className="btn btn-secondary btn-sm" download>
              Export CSV
            </a>
          }
        >
          <BookingsListClient
            today={today}
            rows={list.map<BookingRowVM>((b) => ({
              id: b.id,
              bookingCode: b.bookingCode,
              villaCode: b.villaCode,
              photo: photos[b.villaId],
              channelKey: b.channelKey,
              channelName: b.channelName,
              guestName: b.guestName,
              checkIn: b.checkIn,
              checkOut: b.checkOut,
              nights: b.nights,
              grossUsdFormatted: seesMoney ? fmtUsd(b.grossUsdMinor) : null,
              status: b.status,
              time: times[b.id],
            }))}
            initialActive={initialActive}
          />
        </WorkCard>
      )}

      {timeline.length > 0 && (
        <WorkCard
          id="calendar"
          title={`Next ${NIGHTS} nights`}
          aside={
            <Link href="/dashboard/bookings/calendar" className="btn btn-secondary btn-sm">
              Open calendar
            </Link>
          }
        >
          <CareBar {...care.bar} villaNames={Object.fromEntries(timeline.map((v) => [v.villaId, v.villaName ?? v.villaCode]))} />
          <OccupancyCalendar timeline={timeline} nights={NIGHTS} startIso={today} today={today} photos={photos} care={care.visits} canPlanCare={care.canPlan} />
        </WorkCard>
      )}
    </div>
  );
}
