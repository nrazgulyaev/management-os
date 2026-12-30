import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { EventRows } from "@/components/integrations/event-rows";
import { listCalendarEvents } from "@/features/integrations/calendar-sync/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Stays from calendar links" };
export const dynamic = "force-dynamic";

const LIMIT = 200;

export default async function CalendarEventsPage() {
  const all = await listCalendarEvents({ limit: LIMIT });
  const today = baliDate();
  const ahead = all.filter((e) => e.checkOut >= today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const live = ahead.filter((e) => e.status === "active");
  const open = live.filter((e) => !e.bookingId);
  const rest = ahead.filter((e) => !open.includes(e));
  const past = all.filter((e) => e.checkOut < today).sort((a, b) => b.checkIn.localeCompare(a.checkIn));

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/integrations", label: "Calendar links" }} title="Stays from calendar links" lead="Everything we read in the calendars of Airbnb, Booking.com and others." />
      {all.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No stays yet"
          actions={
            <Link className="btn btn-primary" href="/dashboard/integrations/calendar-feeds">
              Manage links
            </Link>
          }
        >
          Add the calendar address of a villa from Airbnb or Booking.com, and its stays appear here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "In our bookings", value: `${live.length - open.length} of ${live.length}`, share: live.length ? (live.length - open.length) / live.length : 0, sub: "stays that are ahead" }}
            rest={[
              { label: "Not a booking yet", value: open.length, tone: open.length ? "warn" : undefined },
              { label: "On taken nights", value: live.filter((e) => e.conflictStatus === "overlap").length, tone: live.some((e) => e.conflictStatus === "overlap") ? "danger" : undefined },
            ]}
          />
          {open.length > 0 && (
            <WorkCard title="Not a booking yet" count={open.length}>
              <EventRows events={open} named />
            </WorkCard>
          )}
          {rest.length > 0 && (
            <WorkCard title="Ahead" count={rest.length}>
              <EventRows events={rest} named />
            </WorkCard>
          )}
          {past.length > 0 && (
            <WorkCard title="Past" count={all.length < LIMIT ? past.length : undefined}>
              <EventRows events={past.slice(0, 40)} named />
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
