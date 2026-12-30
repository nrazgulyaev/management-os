import Link from "next/link";
import { StateDot } from "@/components/dashboard/work-page";
import type { CalendarEventRow } from "@/features/integrations/calendar-sync/services";
import { nightsBetween, stayDay } from "@/lib/stay-dates";
import { EventActions } from "./event-actions";
import { FIT } from "./words";

/** Stays read from calendar links. */
export function EventRows({ events, named }: { events: CalendarEventRow[]; named: boolean }) {
  return (
    <ul className="stays launch">
      {events.map((e) => {
        const nights = nightsBetween(e.checkIn, e.checkOut);
        const left = e.status !== "active";
        const fit = left ? { label: e.status === "ignored" ? "Left out" : "Cancelled there", tone: "quiet" as const } : (FIT[e.conflictStatus] ?? FIT.unresolved!);
        return (
          <li key={e.id} data-past={left || undefined}>
            <div className="who">
              <b>{`${stayDay(e.checkIn)} to ${stayDay(e.checkOut)}`}</b>
              <small>{`${nights} ${nights === 1 ? "night" : "nights"}${e.villaCode ? `, ${e.villaCode}` : ""}`}</small>
            </div>
            <div className="said">
              {e.externalSummary || "No name in the calendar"}
              <small>{[named && e.feedName, e.conflictNotes].filter(Boolean).join(". ")}</small>
            </div>
            <StateDot tone={fit.tone}>{fit.label}</StateDot>
            <div className="acts">
              {e.bookingId ? (
                <Link className="btn btn-sm btn-ghost" href={`/dashboard/bookings/${e.bookingId}`}>
                  Booking {e.bookingCode}
                </Link>
              ) : (
                !left && <EventActions id={e.id} />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
