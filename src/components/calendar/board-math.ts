import type { PoolNights } from "@/features/sales-types/pool-count";
import { addDaysIso } from "@/features/availability/villa-availability";
import { FLAG, type BoardData, type BoardNights, type BoardStay, type BoardVilla } from "@/features/calendar/board-types";

/** Dates, labels, filters and selection of the working calendar. Pure. */

const DAY_MS = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
export { addDaysIso };

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" });
const DAY_MONTH = fmt({ day: "numeric", month: "short" });
const LONG = fmt({ weekday: "short", day: "numeric", month: "short", year: "numeric" });
const WEEKDAY = fmt({ weekday: "short" });
const MONTH = fmt({ month: "long", year: "numeric" });
const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const dayMonth = (iso: string) => DAY_MONTH.format(at(iso));
export const longDay = (iso: string) => LONG.format(at(iso));
export const weekday = (iso: string) => WEEKDAY.format(at(iso));
export const monthName = (iso: string) => MONTH.format(at(iso));
export const isWeekend = (iso: string) => [0, 6].includes(at(iso).getUTCDay());

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What fits in a cell: 450, 1.2K, 2.5M. The full amount is in the cell's label. */
export function shortPrice(minor: number | null): string {
  if (minor === null) return "–";
  const v = minor / 100;
  if (v >= 1_000_000) return `${trim(v / 1_000_000, 2)}M`;
  if (v >= 10_000) return `${trim(v / 1_000, 1)}K`;
  return String(Math.round(v));
}
const trim = (n: number, digits: number) => String(Number(n.toFixed(n >= 100 ? 0 : digits)));

export function money(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 0, maximumFractionDigits: currency === "IDR" ? 0 : 2 })
    .format(minor / 100)
    .replace(/ /g, " ");
}

export interface Filters {
  text: string;
  project: string;
  /** "" = any; "4" = four or more. */
  bedrooms: string;
  channel: string;
  status: string;
}
export const NO_FILTERS: Filters = { text: "", project: "", bedrooms: "", channel: "", status: "" };

export function filterVillas(villas: BoardVilla[], stays: BoardStay[], f: Filters, freeIds: ReadonlySet<string> | null): BoardVilla[] {
  const text = f.text.trim().toLowerCase();
  const withStatus = f.status ? new Set(stays.filter((s) => s.status === f.status).map((s) => s.villaId)) : null;
  return villas.filter(
    (v) =>
      (!text || `${v.code} ${v.name}`.toLowerCase().includes(text)) &&
      (!f.project || v.projectId === f.project) &&
      (!f.bedrooms || (f.bedrooms === "4" ? v.bedrooms >= 4 : v.bedrooms === Number(f.bedrooms))) &&
      (!withStatus || withStatus.has(v.id)) &&
      (!freeIds || freeIds.has(v.id)),
  );
}

/** Stays that do not match the channel or status are still taken, only paler. */
export const matches = (s: BoardStay, f: Filters) => (!f.channel || s.channelKey === f.channel) && (!f.status || s.status === f.status);

export type BoardPool = Pick<PoolNights, "id" | "name" | "villaIds">;

/** Loaded pieces of the calendar joined into one, by villa and date. */
export class BoardStore {
  readonly villas: BoardVilla[];
  readonly stays: BoardStay[];
  readonly pools: BoardPool[];
  private readonly parts: BoardData[];

  constructor(parts: BoardData[]) {
    this.parts = [...parts].sort((a, b) => (a.from < b.from ? -1 : 1));
    this.villas = this.parts[this.parts.length - 1]?.villas ?? [];
    const seen = new Map<string, BoardStay>();
    for (const p of this.parts) for (const s of p.stays) seen.set(`${s.kind}:${s.id}`, s);
    this.stays = [...seen.values()];
    const pools = new Map<string, BoardPool>();
    for (const p of this.parts) for (const { id, name, villaIds } of p.pools) pools.set(id, { id, name, villaIds });
    this.pools = [...pools.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Null = not loaded yet. */
  poolNight(poolId: string, date: string): PoolNights["nights"][number] | null {
    const p = this.parts.find((x) => x.from <= date && date < x.to);
    if (!p) return null;
    return p.pools.find((x) => x.id === poolId)?.nights[daysBetween(p.from, date)] ?? { of: 0, free: [] };
  }

  night(villaId: string, date: string): { price: number | null; minStay: number; flags: number; why: string } | null {
    const p = this.parts.find((x) => x.from <= date && date < x.to);
    const n: BoardNights | undefined = p?.nights[villaId];
    if (!p || !n) return null;
    const i = daysBetween(p.from, date);
    return { price: n.price[i], minStay: n.minStay[i], flags: n.flags[i], why: p.reasons[n.why[i]] };
  }
}

export function staysByVilla(stays: BoardStay[]): Map<string, BoardStay[]> {
  const out = new Map<string, BoardStay[]>();
  for (const s of stays) {
    const list = out.get(s.villaId);
    if (list) list.push(s);
    else out.set(s.villaId, [s]);
  }
  for (const list of out.values()) list.sort((a, b) => (a.from < b.from ? -1 : 1));
  return out;
}

export const stayOn = (stays: BoardStay[] | undefined, date: string) => stays?.find((s) => s.from <= date && date < s.to);

export function closureText(flags: number): string[] {
  const out: string[] = [];
  if (flags & FLAG.closed) out.push("Closed for sale");
  if (flags & FLAG.closedByRule) out.push("Closed by a price rule");
  if (flags & FLAG.noArrival) out.push("No arrivals");
  if (flags & FLAG.noDeparture) out.push("No departures");
  if (flags & FLAG.cleaning) out.push("Kept empty for cleaning");
  return out;
}

export interface Selection {
  villaIds: string[];
  /** [from, to) */
  from: string;
  to: string;
}

/** The rectangle between two cells. */
export function rectangle(villas: BoardVilla[], a: { row: number; date: string }, b: { row: number; date: string }): Selection {
  const [r1, r2] = a.row <= b.row ? [a.row, b.row] : [b.row, a.row];
  const [d1, d2] = a.date <= b.date ? [a.date, b.date] : [b.date, a.date];
  return { villaIds: villas.slice(r1, r2 + 1).map((v) => v.id), from: d1, to: addDaysIso(d2, 1) };
}

export interface Group {
  id: string;
  name: string;
  /** Every villa of the project that passes the filters, folded or not. */
  count: number;
  folded: boolean;
  /** Index in `rows` of the first villa below this heading. */
  before: number;
}

/** Villas under their projects. A folded project keeps its heading and gives no rows. One project needs no heading. */
export function groupVillas(villas: BoardVilla[], folded: ReadonlySet<string>): { rows: BoardVilla[]; groups: Group[] } {
  const byProject = new Map<string, BoardVilla[]>();
  for (const v of villas) {
    const list = byProject.get(v.projectId);
    if (list) list.push(v);
    else byProject.set(v.projectId, [v]);
  }
  if (byProject.size < 2) return { rows: villas, groups: [] };
  const rows: BoardVilla[] = [];
  const groups: Group[] = [];
  for (const [id, list] of byProject) {
    const isFolded = folded.has(id);
    groups.push({ id, name: list[0].project, count: list.length, folded: isFolded, before: rows.length });
    if (!isFolded) rows.push(...list);
  }
  return { rows, groups };
}

/** Heights of rows and headings, measured from the top of the first line. */
export function rowLayout(rows: number, groups: Group[], rowHeight: number, groupHeight: number) {
  const headingsAbove = (row: number) => groups.filter((g) => g.before <= row).length;
  const top = (row: number) => row * rowHeight + headingsAbove(row) * groupHeight;
  return {
    height: rows * rowHeight + groups.length * groupHeight,
    top,
    groupTop: (index: number) => groups[index].before * rowHeight + index * groupHeight,
    /** The row at this height; a heading belongs to the row below it. */
    rowAt: (y: number) => {
      let row = 0;
      while (row < rows - 1 && y >= top(row) + rowHeight) row++;
      return row;
    },
  };
}

/** Where a dragged booking would land. */
export function dropTarget(stay: BoardStay, how: "move" | "checkout", days: number, villaId: string) {
  if (how === "checkout") {
    const out = addDaysIso(stay.to, days);
    return { villaId: stay.villaId, checkIn: stay.from, checkOut: out > stay.from ? out : addDaysIso(stay.from, 1) };
  }
  return { villaId, checkIn: addDaysIso(stay.from, days), checkOut: addDaysIso(stay.to, days) };
}

const CHANNEL_SHORT: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking",
  booking_com: "Booking",
  agoda: "Agoda",
  expedia: "Expedia",
  direct: "Direct",
};
export const channelLabel = (s: BoardStay) => (s.channelKey ? (CHANNEL_SHORT[s.channelKey] ?? s.channelName ?? s.channelKey) : null);
