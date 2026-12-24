"use client";

import * as React from "react";
import Link from "next/link";
import { occupancyPct, type Week, type WeekMove } from "@/features/front-office/week-pure";

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Seven days: how full the villas are, and who comes and goes on the chosen day. */
export function WeekBoard({ week }: { week: Week }) {
  // Today's lists are already on the page, so tomorrow is the useful first answer.
  const [at, setAt] = React.useState(1);
  const day = week.days[at];
  if (!day) return null;
  return (
    <section className="week-board" aria-label="Next 7 days">
      <div className="desk-head">
        <h2>Next 7 days</h2>
        <Link href="/dashboard/bookings/calendar">Open calendar</Link>
      </div>
      <div className="week-days">
        {week.days.map((d, i) => {
          const pct = occupancyPct(d.occupied, week.villas);
          return (
            <button key={d.date} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
              <span className="d">{i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmt(d.date, { weekday: "short", day: "numeric" })}</span>
              <span className="bar" aria-hidden><i style={{ height: `${Math.max(pct, 2)}%` }} /></span>
              <span className="pct">{pct}%<em> full</em></span>
              <span className="m">{d.arrivals} in, {d.departures} out</span>
            </button>
          );
        })}
      </div>
      <div className="week-lists" aria-live="polite">
        <Moves title={`Arriving ${fmt(day.date, { weekday: "long", day: "numeric", month: "long" })}`} rows={day.arriving} total={day.arrivals} empty="Nobody arrives." same="Another guest leaves the same day" />
        <Moves title="Leaving" rows={day.leaving} total={day.departures} empty="Nobody leaves." same="Next guest arrives the same day" />
      </div>
      <p className="week-foot">
        {day.occupied} of {week.villas} villas booked for this night.
      </p>
    </section>
  );
}

function Moves({ title, rows, total, empty, same }: { title: string; rows: WeekMove[]; total: number; empty: string; same: string }) {
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="week-none">{empty}</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/dashboard/bookings/${r.id}`}>
                <strong>{r.villa}</strong> {r.guest}
                {(r.sameDay || !r.confirmed) && <small>{[!r.confirmed && "Not confirmed yet", r.sameDay && same].filter(Boolean).join(". ")}</small>}
              </Link>
            </li>
          ))}
          {total > rows.length && <li className="week-none">{total - rows.length} more in the calendar</li>}
        </ul>
      )}
    </div>
  );
}
