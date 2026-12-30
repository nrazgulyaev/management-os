import { z } from "zod";

/**
 * Price scenarios: "when a night looks like this, do that with its price".
 * Pure: no database, no clock. People, the assistant and the minute-by-minute
 * job all use the same shape and the same arithmetic.
 */

const percent = z.number().int().min(0).max(100);
const nightsAhead = z.number().int().min(0).max(365);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date.");

export const conditionsSchema = z
  .object({
    /** Days between today and the night. */
    ahead: z.object({ from: nightsAhead, to: nightsAhead }).strict().refine((r) => r.from <= r.to, "The first number of days is larger than the last.").optional(),
    /** Share of nights booked: this villa a week either side, or all villas on that night. */
    booked: z.object({ who: z.enum(["villa", "all"]), from: percent, to: percent }).strict().refine((r) => r.from <= r.to, "The lower share is above the higher one.").optional(),
    /** The night sits in a free gap between two stays, no longer than this. */
    gap: z.number().int().min(1).max(14).optional(),
    /** 1 = Monday … 7 = Sunday, the night the guest goes to sleep. */
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
    dates: z.object({ from: isoDate, to: isoDate }).strict().refine((r) => r.from <= r.to, "The last date is before the first.").optional(),
    /** Our price by the rules is at least this far from the middle competitor price. */
    market: z.object({ side: z.enum(["above", "below"]), percent }).strict().optional(),
    /** The villa has had no new booking for this many days. */
    quiet: z.number().int().min(1).max(120).optional(),
  })
  .strict();

export const effectSchema = z
  .object({
    price: z
      .union([
        z.object({ percent: z.number().int().min(-60).max(100).refine((n) => n !== 0, "A change of 0% does nothing.") }).strict(),
        /** Go to the middle competitor price, plus or minus this many percent. */
        z.object({ market: z.number().int().min(-50).max(50) }).strict(),
      ])
      .optional(),
    /** Let a guest book a gap that is shorter than the usual minimum stay. */
    fitGap: z.literal(true).optional(),
  })
  .strict()
  .refine((e) => e.price || e.fitGap, "Choose what the scenario does.");

export const scenarioSchema = z
  .object({
    name: z.string().trim().min(2, "Give the scenario a name.").max(80),
    /** Null = every villa. */
    villaIds: z.array(z.string().uuid()).min(1, "Choose at least one villa.").max(500).nullable(),
    conditions: conditionsSchema,
    effect: effectSchema,
  })
  .strict()
  .refine((s) => !s.effect.fitGap || s.conditions.gap, "To fit the minimum stay, say how long the gap can be.");

export type ScenarioConditions = z.infer<typeof conditionsSchema>;
export type ScenarioEffect = z.infer<typeof effectSchema>;
export type ScenarioDraft = z.infer<typeof scenarioSchema>;
export type Scenario = ScenarioDraft & { id: string };

export interface MoveReason {
  id: string;
  name: string;
  /** What this scenario alone asked for. 0 when it only changed the minimum stay. */
  percent: number;
}

/** What is known about one free night of one villa. Percents are 0 to 100. */
export interface NightFacts {
  date: string;
  ahead: number;
  villaBooked: number;
  allBooked: number;
  /** Length of the free gap between two stays; null when no stay follows. */
  gap: number | null;
  firstOfGap: boolean;
  /** Days since the last booking of the villa; null = never booked. */
  quiet: number | null;
  /** Direct price by the rules, without the autopilot. */
  ruleMinor: bigint;
  ruleMinStay: number;
  /** Middle price of competitors for the night, in the villa's currency. */
  marketMinor: bigint | null;
}

const weekdayOf = (iso: string) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

export function holds(c: ScenarioConditions, n: NightFacts): boolean {
  if (c.ahead && (n.ahead < c.ahead.from || n.ahead > c.ahead.to)) return false;
  if (c.booked) {
    const share = c.booked.who === "villa" ? n.villaBooked : n.allBooked;
    if (share < c.booked.from || share > c.booked.to) return false;
  }
  if (c.gap && (n.gap === null || n.gap > c.gap)) return false;
  if (c.weekdays && !c.weekdays.includes(weekdayOf(n.date))) return false;
  if (c.dates && (n.date < c.dates.from || n.date > c.dates.to)) return false;
  if (c.market) {
    if (n.marketMinor === null) return false;
    // Whole hundredths, so that 200 against 250 is exactly 20% below.
    const off = Math.round((Number(n.ruleMinor) / Number(n.marketMinor) - 1) * 10_000) / 100;
    if (c.market.side === "above" ? off < c.market.percent : off > -c.market.percent) return false;
  }
  if (c.quiet && n.quiet !== null && n.quiet < c.quiet) return false;
  return true;
}

export interface Limits {
  /** Percent away from the price by the rules. */
  maxChange: number;
  /** Percent per Bali day. */
  maxDaily: number;
}

export interface Move {
  percent: number;
  minStay: number | null;
  reasons: MoveReason[];
  held: "total" | "daily" | null;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * All scenarios that fit the night add up, then the limits cut the sum.
 * `dayStart` is where the percent stood when the day began.
 */
export function decideNight(n: NightFacts, scenarios: ReadonlyArray<Scenario>, limits: Limits, dayStart: number): Move {
  const reasons: MoveReason[] = [];
  let wanted = 0;
  let minStay: number | null = null;
  let marketTaken = false;
  for (const s of scenarios) {
    if (!holds(s.conditions, n)) continue;
    let mine = 0;
    if (s.effect.price && "percent" in s.effect.price) mine = s.effect.price.percent;
    else if (s.effect.price) {
      // Two scenarios cannot both take the price to the market: the first one does.
      if (n.marketMinor === null || marketTaken || n.ruleMinor <= 0n) continue;
      marketTaken = true;
      mine = Math.round(((Number(n.marketMinor) * (1 + s.effect.price.market / 100)) / Number(n.ruleMinor) - 1) * 100);
    }
    const fits = s.effect.fitGap === true && n.firstOfGap && n.gap !== null && n.gap < n.ruleMinStay;
    if (fits) minStay = n.gap;
    if (mine === 0 && !fits) continue;
    reasons.push({ id: s.id, name: s.name, percent: mine });
    wanted += mine;
  }
  const total = clamp(wanted, -limits.maxChange, limits.maxChange);
  const percent = clamp(total, dayStart - limits.maxDaily, dayStart + limits.maxDaily);
  return { percent, minStay, reasons, held: percent !== total ? "daily" : total !== wanted ? "total" : null };
}

/** Free gaps between stays: night → its gap. A run with no stay after it is not a gap. */
export function gapsOf(nights: ReadonlyArray<{ date: string; free: boolean }>): Map<string, { length: number; first: boolean }> {
  const out = new Map<string, { length: number; first: boolean }>();
  let run: string[] = [];
  for (const n of nights) {
    if (n.free) run.push(n.date);
    else {
      run.forEach((d, i) => out.set(d, { length: run.length, first: i === 0 }));
      run = [];
    }
  }
  return out;
}

export function median(values: ReadonlyArray<bigint>): bigint | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2n;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;

export function conditionsText(c: ScenarioConditions): string {
  const parts: string[] = [];
  if (c.ahead) parts.push(c.ahead.from === 0 ? `the night is within ${plural(c.ahead.to, "day")}` : `the night is ${c.ahead.from} to ${c.ahead.to} days away`);
  if (c.booked) {
    const who = c.booked.who === "villa" ? "the villa" : "all villas together";
    const when = c.booked.who === "villa" ? " around that week" : " that night";
    const share = c.booked.from === 0 ? `at most ${c.booked.to}%` : c.booked.to === 100 ? `at least ${c.booked.from}%` : `${c.booked.from} to ${c.booked.to}%`;
    parts.push(`${who} ${c.booked.who === "villa" ? "is" : "are"} ${share} booked${when}`);
  }
  if (c.gap) parts.push(`it is a gap of ${c.gap === 1 ? "one night" : `up to ${c.gap} nights`} between two stays`);
  if (c.weekdays) parts.push(`it is ${c.weekdays.map((d) => DAYS[d]).join(", ").replace(/, ([^,]*)$/, " or $1")} night`);
  if (c.dates) parts.push(`the date is ${day(c.dates.from)} to ${day(c.dates.to)}`);
  if (c.market) parts.push(c.market.percent === 0 ? `our price is ${c.market.side} competitors` : `our price is ${c.market.percent}% or more ${c.market.side} competitors`);
  if (c.quiet) parts.push(`the villa has had no new booking for ${plural(c.quiet, "day")}`);
  return parts.length === 0 ? "Always" : `When ${parts.join(", and ")}`;
}

export function effectText(e: ScenarioEffect): string {
  const parts: string[] = [];
  if (e.price && "percent" in e.price) parts.push(`price ${signed(e.price.percent)}`);
  else if (e.price) parts.push(e.price.market === 0 ? "price at the middle of competitors" : `price ${Math.abs(e.price.market)}% ${e.price.market > 0 ? "above" : "below"} the middle of competitors`);
  if (e.fitGap) parts.push("minimum stay shortened to the gap");
  return parts.join(", ");
}

/** The figure shown large beside a scenario. */
export function effectFigure(e: ScenarioEffect): string {
  if (e.price && "percent" in e.price) return signed(e.price.percent);
  if (e.price) return e.price.market === 0 ? "Market" : `Market ${signed(e.price.market)}`;
  return "Min stay";
}
