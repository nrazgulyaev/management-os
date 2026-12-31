import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { loadPoolNights } from "@/features/sales-types/pool-nights";
import { getDb } from "@/lib/db/client";
import { occupancy } from "@/features/bookings/occupancy";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";
import { getNext14NightsTimeline } from "@/features/bookings/bookings-cabinet-queries";
import { CareBar } from "@/components/villa-care/care-bar";
import { careForWindow } from "@/features/villa-care/window";
import { OccupancyCalendar } from "@/components/bookings/occupancy-calendar";
import { BookingAddButton } from "@/components/bookings/booking-add-button";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { listGuests } from "@/features/guests/services";
import { ConflictNotice } from "@/components/availability/conflict-notice";
import { listChannelConflicts } from "@/features/availability/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { LiveCalendarPage } from "@/components/calendar/live-calendar-page";
import { RefreshOnCalendarChange } from "@/components/calendar/use-calendar-changes";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { safeQuery } from "@/lib/development/safe-query";

/**
 * Bookings, calendar: villas down, nights across. The window comes from the
 * address: ?range=7|14|30|month and ?start=YYYY-MM-DD; without them it is
 * today and the 30 nights after it.
 */

export const metadata = { title: "Bookings · Calendar" };
export const dynamic = "force-dynamic";

type RangeKey = "7" | "14" | "30" | "month";
const RANGE_KEYS: RangeKey[] = ["7", "14", "30", "month"];
const RANGE_LABELS: Record<RangeKey, string> = {
  "7": "7 nights",
  "14": "14 nights",
  "30": "30 nights",
  month: "Month",
};

const DAY_MS = 86_400_000;
const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const parseIso = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const addDays = (iso: string, n: number) =>
  isoOf(new Date(parseIso(iso).getTime() + n * DAY_MS));
const fmtShort = (iso: string) =>
  parseIso(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

function calendarHref(range: RangeKey, start?: string): string {
  return `/dashboard/bookings/calendar?range=${range}${start ? `&start=${start}` : ""}`;
}

export default async function BookingsCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; start?: string }>;
}) {
  const organizationId = await requireOrgId();
  const [tools, ctx, sp] = await Promise.all([
    safeQuery("bookings.calendar.tools", getWorkTools(organizationId), NO_TOOLS),
    getCurrentUserContext(),
    searchParams,
  ]);
  if (tools.liveCalendar) return <LiveCalendarPage organizationId={organizationId} ctx={ctx} />;

  const range: RangeKey = RANGE_KEYS.includes(sp.range as RangeKey)
    ? (sp.range as RangeKey)
    : "30";
  const todayIso = baliDate();
  const startParam =
    sp.start &&
    /^\d{4}-\d{2}-\d{2}$/.test(sp.start) &&
    !Number.isNaN(parseIso(sp.start).getTime())
      ? sp.start
      : undefined;
  const anchor = startParam ?? todayIso;

  // Resolve the visible window.
  let windowStart: string;
  let nights: number;
  let label: string;
  let prevHref: string;
  let nextHref: string;
  if (range === "month") {
    const a = parseIso(anchor);
    const first = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1));
    const nextFirst = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1));
    const prevFirst = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - 1, 1));
    windowStart = isoOf(first);
    nights = Math.round((nextFirst.getTime() - first.getTime()) / DAY_MS);
    label = first.toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    prevHref = calendarHref("month", isoOf(prevFirst));
    nextHref = calendarHref("month", isoOf(nextFirst));
  } else {
    nights = Number(range);
    windowStart = anchor;
    label = `${fmtShort(windowStart)} to ${fmtShort(addDays(windowStart, nights - 1))}`;
    prevHref = calendarHref(range, addDays(windowStart, -nights));
    nextHref = calendarHref(range, addDays(windowStart, nights));
  }
  // "Today" drops the anchor → defaults back to today / the current month.
  const todayHref = calendarHref(range);

  const db = getDb();
  const [conflicts, timeline, villaList, channelList, guestList, pools] = await Promise.all([
    safeQuery("bookings.calendar.conflicts", listChannelConflicts(organizationId, windowStart, addDays(windowStart, nights)), []),
    getNext14NightsTimeline(windowStart, nights).catch(() => []),
    listVillas().catch(() => []),
    listBookingChannels().catch(() => []),
    listGuests().catch(() => []),
    db ? safeQuery("bookings.calendar.pools", loadPoolNights(db, organizationId, windowStart, addDays(windowStart, nights)), []) : [],
  ]);

  const care = await careForWindow({ ctx, start: windowStart, nights });
  const photos = await getVillaHeroUrls(timeline.map((v) => v.villaId)).catch((): Record<string, string> => ({}));
  const sold = occupancy(timeline, windowStart, nights);
  const pct = sold.allNights > 0 ? Math.round((sold.takenNights / sold.allNights) * 100) : 0;
  const freest = sold.freeByNight.reduce((best, n, i) => (n > sold.freeByNight[best]! ? i : best), 0);
  const fullNights = sold.freeByNight.filter((n) => n === 0).length;

  return (
    <div className="work">
      <RefreshOnCalendarChange />
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Calendar"
        actions={
          <>
            {hasPermission(ctx, "channels.write") && <ToolSwitch tool="liveCalendar" on label="Try the new calendar" />}
            <Link href="/dashboard/bookings/new-by-type" className="btn btn-secondary btn-sm">
              Book a free villa
            </Link>
            <BookingAddButton
              villas={villaList.map((v) => ({
                id: v.id,
                label: `${v.unitCode} · ${v.projectName}`,
              }))}
              channels={channelList.map((c) => ({ id: c.id, label: c.name, key: c.key }))}
              guests={guestList.map((g) => ({ id: g.id, label: g.fullName }))}
              label="New booking"
            />
          </>
        }
      />

      {timeline.length === 0 ? (
        <WorkEmpty
          photo="bali-coast"
          title="The calendar starts with a villa"
          actions={
            <Link href="/dashboard/villas" className="btn btn-primary">
              Add a villa
            </Link>
          }
        >
          Every villa gets a line here with its guests, holds and owner stays, and you see at once which nights are still free.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `Occupancy, ${label}`, value: `${pct}%`, share: pct / 100, sub: `${sold.takenNights} of ${sold.allNights} nights taken` }}
            rest={[
              { label: "Free nights", value: sold.allNights - sold.takenNights, sub: "still to sell" },
              { label: "Arrivals", value: sold.arrivals, sub: "in this period" },
              fullNights > 0
                ? { label: "Fully booked", value: fullNights, sub: fullNights === 1 ? "night" : "nights" }
                : { label: "Quietest night", value: fmtShort(addDays(windowStart, freest)), sub: `${sold.freeByNight[freest]} villas free` },
            ]}
          />
          <ConflictNotice conflicts={conflicts} villaLabels={new Map(villaList.map((v) => [v.id, v.unitCode]))} />
          <WorkCard
            title={label}
            aside={
              <>
                <nav className="work-seg" aria-label="Length of the period">
                  {RANGE_KEYS.map((r) => (
                    <Link key={r} href={calendarHref(r, startParam)} aria-current={r === range ? "page" : undefined}>
                      {RANGE_LABELS[r]}
                    </Link>
                  ))}
                </nav>
                <nav className="work-step" aria-label="Move the period">
                  <Link href={prevHref} aria-label="Earlier">
                    <ChevronLeft width={18} height={18} aria-hidden />
                  </Link>
                  <Link href={todayHref}>Today</Link>
                  <Link href={nextHref} aria-label="Later">
                    <ChevronRight width={18} height={18} aria-hidden />
                  </Link>
                </nav>
              </>
            }
          >
            <CareBar {...care.bar} villaNames={Object.fromEntries(timeline.map((v) => [v.villaId, v.villaName ?? v.villaCode]))} />
            <OccupancyCalendar
              timeline={timeline}
              nights={nights}
              startIso={windowStart}
              today={todayIso}
              photos={photos}
              care={care.visits}
              pools={pools}
              canPlanCare={care.canPlan}
            />
          </WorkCard>
        </>
      )}
    </div>
  );
}
