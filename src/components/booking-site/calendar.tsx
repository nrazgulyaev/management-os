import Link from "next/link";
import { siteText } from "@/features/booking-site/i18n";
import { formatDay, formatMonth, shortAmount, weekdayNames, type SiteLang } from "@/features/booking-site/pure";

export interface CalendarNight {
  date: string;
  free: boolean;
  priceMinor: bigint;
}

/** Days a tap may pick as departure: every night from arrival up to them is free. */
function departures(nights: Map<string, CalendarNight>, from: string): Set<string> {
  const out = new Set<string>();
  for (let t = Date.parse(from); ; ) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (!nights.get(day)?.free) break;
    t += 86_400_000;
    out.add(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Free dates with prices. Each pickable day is a link, so it works without scripts. */
export function StayCalendar({
  months,
  nights,
  checkIn,
  checkOut,
  lang,
  href,
}: {
  /** "YYYY-MM" */
  months: string[];
  nights: CalendarNight[];
  checkIn: string | null;
  checkOut: string | null;
  lang: SiteLang;
  href: (sel: { in: string; out: string | null }) => string;
}) {
  const t = siteText(lang).villa;
  const byDate = new Map(nights.map((n) => [n.date, n]));
  const choosingOut = checkIn !== null && checkOut === null;
  const outs = choosingOut ? departures(byDate, checkIn) : new Set<string>();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-secondary">{choosingOut ? t.calendarHintOut : t.calendarHintIn}</p>
      {months.map((month) => {
        const first = new Date(`${month}-01T00:00:00Z`);
        const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        const lead = (first.getUTCDay() + 6) % 7;
        return (
          <div key={month} className="rounded-2xl border border-line-soft bg-surface p-2 sm:p-3">
            <h3 className="px-1 pb-2 text-sm font-medium first-letter:uppercase">{formatMonth(month, lang)}</h3>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-ink-tertiary">
              {weekdayNames(lang).map((d) => (
                <span key={d}>{d}</span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`lead-${i}`} />
              ))}
              {Array.from({ length }, (_, i) => {
                const date = `${month}-${String(i + 1).padStart(2, "0")}`;
                const night = byDate.get(date);
                const free = night?.free === true;
                const pickOut = choosingOut && date > checkIn && outs.has(date);
                const selected = date === checkIn || date === checkOut;
                const inside = checkIn !== null && checkOut !== null && date > checkIn && date < checkOut;
                const look = `flex h-12 min-w-0 flex-col items-center justify-center rounded-lg leading-tight ${
                  selected ? "bg-accent text-ink-inverse" : inside ? "bg-muted text-ink" : free || pickOut ? "text-ink hover:bg-muted" : "text-ink-tertiary opacity-50 line-through"
                }`;
                const body = (
                  <>
                    <span className="text-sm">{i + 1}</span>
                    {free && night.priceMinor > 0n && <span className={`text-[9px] ${selected ? "" : "text-ink-tertiary"}`}>{shortAmount(night.priceMinor, lang)}</span>}
                  </>
                );
                return free || pickOut ? (
                  <Link
                    key={date}
                    href={pickOut ? href({ in: checkIn, out: date }) : href({ in: date, out: null })}
                    rel="nofollow"
                    scroll={false}
                    aria-label={formatDay(date, lang)}
                    aria-pressed={selected}
                    className={look}
                  >
                    {body}
                  </Link>
                ) : (
                  <span key={date} title={t.busy} className={look}>
                    {body}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
