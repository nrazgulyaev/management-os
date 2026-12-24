/** The seven-day view on /dashboard. Pure. */

export const WEEK_DAYS = 7;
/** Rows sent to the browser for one day and one list. */
export const DAY_ROWS = 30;

export interface WeekStay {
  id: string;
  villaId: string;
  villa: string | null;
  guest: string | null;
  checkIn: string;
  checkOut: string;
  status: string;
}

export interface WeekMove {
  id: string;
  villa: string;
  guest: string;
  /** Somebody else arrives or leaves the same villa that day. */
  sameDay: boolean;
  confirmed: boolean;
}

export interface WeekDay {
  date: string;
  arrivals: number;
  departures: number;
  occupied: number;
  arriving: WeekMove[];
  leaving: WeekMove[];
}

export interface Week {
  villas: number;
  days: WeekDay[];
}

/** First name and the first letter of the last name. */
export function shortGuest(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Guest";
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function buildWeek(stays: WeekStay[], villas: number, start: string): Week {
  const first = Date.parse(`${start}T00:00:00Z`);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => {
    const date = new Date(first + i * 86_400_000).toISOString().slice(0, 10);
    const arriving = stays.filter((s) => s.checkIn === date);
    const leaving = stays.filter((s) => s.checkOut === date);
    const inVillas = new Set(arriving.map((s) => s.villaId));
    const outVillas = new Set(leaving.map((s) => s.villaId));
    // An unconfirmed booking is not a sold night.
    const occupied = new Set(
      stays.filter((s) => s.status !== "tentative" && s.checkIn <= date && s.checkOut > date).map((s) => s.villaId),
    ).size;
    const move = (s: WeekStay, others: Set<string>): WeekMove => ({
      id: s.id, villa: s.villa ?? "Villa", guest: shortGuest(s.guest), sameDay: others.has(s.villaId), confirmed: s.status !== "tentative",
    });
    return {
      date,
      arrivals: arriving.length,
      departures: leaving.length,
      occupied,
      arriving: arriving.slice(0, DAY_ROWS).map((s) => move(s, outVillas)),
      leaving: leaving.slice(0, DAY_ROWS).map((s) => move(s, inVillas)),
    };
  });
  return { villas, days };
}

export function occupancyPct(occupied: number, villas: number): number {
  return villas > 0 ? Math.min(100, Math.round((occupied / villas) * 100)) : 0;
}
