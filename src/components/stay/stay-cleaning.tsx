"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { chooseGuestCleaningAction, chooseOwnerCleaningAction } from "@/features/operations/stay-cleaning-actions";
import type { StayCleaningDay } from "@/features/operations/stay-cleaning";
import { stayDay } from "@/lib/stay-dates";

/** The next cleanings of a stay: when the cleaner comes, another hour, or not at all. */
export function StayCleaning({ days, today, who }: { days: StayCleaningDay[]; today: string; who: { token: string } | { stayId: string } }) {
  const router = useRouter();
  const [open, setOpen] = React.useState<string | null>(null);
  const [error, setError] = React.useState<{ day: string; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  if (days.length === 0) return null;

  const choose = (day: string, choice: string) =>
    start(async () => {
      setError(null);
      const r = "token" in who ? await chooseGuestCleaningAction({ ...who, day, choice }) : await chooseOwnerCleaningAction({ ...who, day, choice });
      if (!r.ok) setError({ day, text: r.error });
      else setOpen(null);
      router.refresh();
    });

  const name = (day: string) => (day === today ? "Today" : Date.parse(day) - Date.parse(today) === 86_400_000 ? "Tomorrow" : stayDay(day));
  const said = (d: StayCleaningDay) => {
    if (d.state === "skipped") return "No cleaning, as you asked.";
    if (d.state === "done") return "Your villa has been cleaned.";
    if (d.state === "doing") return "The cleaner is on the way or already in the villa.";
    if (d.start) return `The cleaner comes at about ${d.start} and stays until ${d.end}.`;
    return d.from ? `You asked for ${d.from} or later. We confirm the time here.` : "We confirm the time here.";
  };

  return (
    <section className="stay-clean" aria-label="Cleaning during your stay">
      <h2>Cleaning</h2>
      <ul>
        {days.map((d) => (
          <li key={d.day}>
            <div>
              <h3>{name(d.day)}</h3>
              <p>{said(d)}</p>
            </div>
            {(d.state === "planned" || d.hours.length > 0) && d.state !== "doing" && d.state !== "done" && (
              <div className="acts">
                {d.hours.length > 0 && (
                  <button type="button" className="btn btn-secondary" aria-expanded={open === d.day} disabled={busy} onClick={() => setOpen(open === d.day ? null : d.day)}>
                    {d.state === "skipped" ? "Clean after all" : "Choose a time"}
                  </button>
                )}
                {d.state === "planned" && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => choose(d.day, "skip")}>
                    Not needed
                  </button>
                )}
              </div>
            )}
            {open === d.day && (
              <div className="hours" role="group" aria-label="The cleaner comes from">
                {["any", ...d.hours].map((h) => (
                  <button key={h} type="button" disabled={busy} aria-pressed={d.state === "planned" && (d.from ?? "any") === h} onClick={() => choose(d.day, h)}>
                    {h === "any" ? "Any time" : `From ${h}`}
                  </button>
                ))}
              </div>
            )}
            {error?.day === d.day && <p role="alert">{error.text}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
