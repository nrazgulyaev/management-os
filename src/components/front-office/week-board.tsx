"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { occupancyPct, type Week, type WeekMove } from "@/features/front-office/week-pure";

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Seven days: how full the villas are, and who comes and goes on the chosen day. */
export function WeekBoard({ week }: { week: Week }) {
  // Today's lists are already on the page, so tomorrow is the useful first answer.
  const [at, setAt] = React.useState(1);
  const day = week.days[at];
  if (!day) return null;
  const nights = week.days.reduce((n, d) => n + d.occupied, 0);
  return (
    <section className="week-board" aria-label="Next 7 days">
      <div className="week-main">
        <div className="week-top">
          <div>
            <h2>Next <em>7 days</em></h2>
            <p>{occupancyPct(nights, week.villas * week.days.length)}% of nights booked</p>
          </div>
          <Link href="/dashboard/bookings/calendar">Open calendar</Link>
        </div>
        <div className="week-days">
          {week.days.map((d, i) => {
            const pct = occupancyPct(d.occupied, week.villas);
            const name = i === 0 ? "Today" : fmt(d.date, { weekday: "short" });
            return (
              <button
                key={d.date}
                type="button"
                aria-pressed={i === at}
                aria-label={`${fmt(d.date, { weekday: "long", day: "numeric", month: "long" })}: ${pct}% full, ${d.arrivals} in, ${d.departures} out`}
                onClick={() => setAt(i)}
              >
                <span className="d">{name}</span>
                <span className="n">{fmt(d.date, { day: "numeric" })}</span>
                <span className="bar" aria-hidden>
                  <b>{pct}%</b>
                  <i style={{ height: `${Math.max(pct, 3)}%` }} />
                </span>
                <span className="m" aria-hidden>
                  <span><ArrowDownLeft width={14} height={14} />{d.arrivals}</span>
                  <span><ArrowUpRight width={14} height={14} />{d.departures}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="week-side" aria-live="polite">
        <div>
          <p className="when">{fmt(day.date, { weekday: "long", day: "numeric", month: "long" })}</p>
          <p className="big">{day.occupied} <em>of</em> {week.villas}</p>
          <p className="when">villas booked for the night</p>
        </div>
        <Moves title="Arriving" rows={day.arriving} total={day.arrivals} empty="Nobody arrives." same="Another guest leaves the same day" />
        <Moves title="Leaving" rows={day.leaving} total={day.departures} empty="Nobody leaves." same="Next guest arrives the same day" />
      </div>
    </section>
  );
}

function Moves({ title, rows, total, empty, same }: { title: string; rows: WeekMove[]; total: number; empty: string; same: string }) {
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="none">{empty}</p>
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
          {total > rows.length && <li className="none">{total - rows.length} more in the calendar</li>}
        </ul>
      )}
    </div>
  );
}
