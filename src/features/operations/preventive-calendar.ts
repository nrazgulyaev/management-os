/**
 * Preventive calendar (Stage 10.7 carry-over #4). PURE — projects recurring
 * preventive schedules (Operations) and villa maintenance plans
 * (Maintenance intelligence) onto calendar days, using the SAME cadence
 * maths the task generators use:
 *   - operations schedules → computeNextDueOn (calendar months for
 *     monthly/quarterly/yearly)
 *   - maintenance plans    → resolveIntervalDays (fixed day steps)
 * Dates are YYYY-MM-DD calendar days (no timezone drift).
 */

import { computeNextDueOn, type Frequency as OpsFrequency } from "./scheduling";
import {
  resolveIntervalDays,
  type Frequency as MiFrequency,
} from "@/features/maintenance-intelligence/scheduling-pure";

export type PreventiveSource = "schedule" | "plan";

export interface PreventiveItem {
  id: string;
  source: PreventiveSource;
  name: string;
  villaCode: string | null;
  projectName: string | null;
  priority: string;
  frequency: string;
  intervalDays: number | null;
  /** First (next) due day, YYYY-MM-DD. */
  nextDue: string;
  href: string;
}

export interface Occurrence {
  item: PreventiveItem;
  date: string;
  /** The current due date is already in the past (not generated yet). */
  overdue: boolean;
}

function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return t.toISOString().slice(0, 10);
}

function step(item: PreventiveItem, from: string): string {
  if (item.source === "schedule") {
    return computeNextDueOn({
      frequency: item.frequency as OpsFrequency,
      intervalDays: item.intervalDays,
      from,
    });
  }
  return addDays(from, resolveIntervalDays(item.frequency as MiFrequency, item.intervalDays));
}

/**
 * Every occurrence of every item between `from` and `to` (inclusive). An
 * overdue item shows once, on `today`, flagged — it has not been generated
 * and will be minted on the next run; its future cadence continues from the
 * original due date like the generator does.
 */
export function projectOccurrences(
  items: ReadonlyArray<PreventiveItem>,
  from: string,
  to: string,
  today: string,
  maxPerItem = 62,
): Occurrence[] {
  const out: Occurrence[] = [];
  for (const item of items) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.nextDue)) continue;
    let d = item.nextDue;
    if (d < today) {
      if (today >= from && today <= to) out.push({ item, date: today, overdue: true });
      // advance past today without listing missed slots
      let guard = 0;
      while (d <= today && guard++ < 2000) {
        try {
          d = step(item, d);
        } catch {
          d = "9999-12-31";
        }
      }
    }
    let n = 0;
    while (d <= to && n < maxPerItem) {
      if (d >= from) {
        out.push({ item, date: d, overdue: false });
        n++;
      }
      let next: string;
      try {
        next = step(item, d);
      } catch {
        break; // e.g. custom without interval
      }
      if (next <= d) break;
      d = next;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.item.name.localeCompare(b.item.name));
}

/** Month grid (Monday-first), 5–6 weeks of YYYY-MM-DD; days outside the month included. */
export function monthGrid(month: string): { weeks: string[][]; first: string; last: string } {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${month}-${String(lastDay).padStart(2, "0")}`;
  const dow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Mon=0
  let d = addDays(first, -dow);
  const weeks: string[][] = [];
  while (weeks.length < 6) {
    const w: string[] = [];
    for (let i = 0; i < 7; i++) {
      w.push(d);
      d = addDays(d, 1);
    }
    weeks.push(w);
    if (d > last) break;
  }
  return { weeks, first: weeks[0][0], last: weeks[weeks.length - 1][6] };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

export function isValidMonth(s: string | undefined | null): s is string {
  return !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}
