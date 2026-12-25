import { nightsBetween } from "@/lib/stay-dates";
import type { CalendarBlock, CalendarVillaRow } from "./bookings-cabinet-queries";

/** Which nights of a window are taken, and how the bars are laid out. Pure: no database, no clock. */

/** The nights of the window [0, nights) that a block covers; null when it lies outside. */
export function blockSpan(b: Pick<CalendarBlock, "checkIn" | "checkOut">, start: string, nights: number): { from: number; to: number } | null {
  const from = nightsBetween(start, b.checkIn);
  const to = nightsBetween(start, b.checkOut);
  return to <= 0 || from >= nights || to <= from ? null : { from: Math.max(0, from), to: Math.min(nights, to) };
}

export interface Occupancy {
  /** Free villas per night of the window. */
  freeByNight: number[];
  takenNights: number;
  allNights: number;
  /** Check-ins inside the window; blocks and owner stays are not counted. */
  arrivals: number;
}

export function occupancy(rows: CalendarVillaRow[], start: string, nights: number): Occupancy {
  const freeByNight = Array.from({ length: nights }, () => rows.length);
  let arrivals = 0;
  for (const row of rows) {
    const taken = new Set<number>();
    for (const b of row.blocks) {
      // A clashing platform booking stands on nights that are already taken.
      if (b.kind === "conflict") continue;
      const span = blockSpan(b, start, nights);
      if (!span) continue;
      for (let n = span.from; n < span.to; n++) taken.add(n);
      if (b.code && b.checkIn >= start) arrivals += 1;
    }
    for (const n of taken) freeByNight[n]! -= 1;
  }
  const allNights = rows.length * nights;
  return { freeByNight, allNights, takenNights: allNights - freeByNight.reduce((s, n) => s + n, 0), arrivals };
}

/** Blocks that share a night go on separate lanes, so none is hidden under another. */
export function lanes<T extends Pick<CalendarBlock, "checkIn" | "checkOut">>(blocks: T[]): { block: T; lane: number }[] {
  const ends: string[] = [];
  return [...blocks]
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .map((block) => {
      const free = ends.findIndex((end) => end <= block.checkIn);
      const lane = free < 0 ? ends.length : free;
      ends[lane] = block.checkOut;
      return { block, lane };
    });
}
