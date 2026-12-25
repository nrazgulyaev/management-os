import { addDaysIso, type OccupiedRange } from "@/features/availability/villa-availability";
import { nightsBetween } from "@/lib/stay-dates";

/**
 * Which day suits AC service, pool cleaning and garden care of each villa,
 * around its guests. Pure: no database, no clock of its own.
 */

export const CARE_KINDS = ["ac", "pool", "garden"] as const;
export type CareKind = (typeof CARE_KINDS)[number];

export interface CareKindInfo {
  label: string;
  /** Rows of the shared catalogues this kind of work is stored under. */
  templateKey: string;
  taskTypeKey: string;
  everyDays: number;
  minutes: number;
  /** Quiet outdoor work may be done while guests stay. */
  withGuests: boolean;
  /** Visits one team manages in a day; more go to another day when there is one. */
  perDay: number;
}

export const CARE: Record<CareKind, CareKindInfo> = {
  ac: { label: "AC service", templateKey: "ac_service_biweekly", taskTypeKey: "ac_inspection", everyDays: 30, minutes: 90, withGuests: false, perDay: 3 },
  pool: { label: "Pool cleaning", templateKey: "pool_service_twice_weekly", taskTypeKey: "pool_check", everyDays: 4, minutes: 60, withGuests: true, perDay: 6 },
  garden: { label: "Garden care", templateKey: "garden_weekly", taskTypeKey: "garden_care", everyDays: 7, minutes: 120, withGuests: true, perDay: 4 },
};

/** Suggestions look this far ahead, whatever period is on the screen. */
export const CARE_HORIZON_DAYS = 60;

export type DayPart = "empty" | "departure" | "arrival" | "changeover" | "guests" | "closed";

export interface CareRule {
  minutes: number;
  withGuests: boolean;
  /** Only a day with nobody arriving, staying or leaving. */
  emptyOnly?: boolean;
}

export interface CarePlan extends CareRule {
  id: string;
  villaId: string;
  kind: CareKind;
  everyDays: number;
  nextDue: string;
}

export interface CareTask {
  id: string;
  villaId: string;
  kind: CareKind;
  date: string;
}

export interface CareVilla {
  ranges: OccupiedRange[];
  /** HH:MM, from the company's turnover policy. */
  checkoutTime: string;
  checkinTime: string;
}

export interface CareSuggestion {
  planId: string;
  villaId: string;
  kind: CareKind;
  date: string;
  /** HH:MM in Bali. */
  time: string;
  part: DayPart;
  /** Later than the rhythm asks for, because guests are in the way. */
  late: boolean;
}

const DAY_STARTS = 9 * 60;
const DAY_ENDS = 17 * 60;

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + (m || 0);
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** What happens in the villa during the day `date`. */
export function dayPart(ranges: OccupiedRange[], date: string): DayPart {
  const before = addDaysIso(date, -1);
  const tonight = ranges.filter((r) => r.from <= date && date < r.to);
  const lastNight = ranges.filter((r) => r.from <= before && before < r.to);
  if (tonight.some((r) => r.reason === "maintenance_block" || r.reason === "out_of_order")) return "closed";
  if (tonight.some((r) => lastNight.includes(r))) return "guests";
  if (tonight.length > 0) return lastNight.length > 0 ? "changeover" : "arrival";
  return lastNight.length > 0 ? "departure" : "empty";
}

const RANK: Record<DayPart, number> = { empty: 3, departure: 2, arrival: 2, changeover: 1, guests: 0, closed: -1 };

/** Can the work be done on this day, and from what hour; null when it cannot. */
export function visitOn(rule: CareRule, villa: CareVilla, date: string): { part: DayPart; rank: number; time: string } | null {
  const part = dayPart(villa.ranges, date);
  if (part === "closed" || (rule.emptyOnly && part !== "empty")) return null;
  if (part === "guests") return rule.withGuests ? { part, rank: RANK.guests, time: clock(DAY_STARTS + 60) } : null;
  const from = part === "departure" || part === "changeover" ? minutesOf(villa.checkoutTime) : DAY_STARTS;
  const until = part === "arrival" || part === "changeover" ? minutesOf(villa.checkinTime) : DAY_ENDS;
  if (from + rule.minutes <= until) {
    const start = part === "empty" && from + 60 + rule.minutes <= until ? from + 60 : from;
    return { part, rank: RANK[part], time: clock(start) };
  }
  // It does not fit in the gap; quiet work can run on with guests around.
  return rule.withGuests ? { part: "guests", rank: RANK.guests, time: clock(from) } : null;
}

/** Days a visit may move from its due day before the rhythm suffers. */
export const slackDays = (everyDays: number) => Math.min(10, Math.max(1, Math.floor(everyDays / 3)));

/** The next due day that no existing visit covers. */
export function nextUncovered(due: string, everyDays: number, visits: string[]): string {
  let day = due;
  for (const v of [...visits].sort()) {
    if (Math.abs(nightsBetween(day, v)) <= everyDays / 2) day = addDaysIso(v, everyDays);
  }
  return day;
}

function bestDay(
  rule: CareRule,
  villa: CareVilla,
  due: string,
  from: string,
  to: string,
  busy: (date: string) => boolean,
): { date: string; part: DayPart; time: string } | null {
  let best: { date: string; part: DayPart; time: string; key: [number, number, number] } | null = null;
  for (let date = from; date <= to; date = addDaysIso(date, 1)) {
    const visit = visitOn(rule, villa, date);
    if (!visit) continue;
    const key: [number, number, number] = [busy(date) ? 1 : 0, -visit.rank, Math.abs(nightsBetween(due, date))];
    const order = best ? key[0] - best.key[0] || key[1] - best.key[1] || key[2] - best.key[2] : -1;
    if (order < 0) best = { date, part: visit.part, time: visit.time, key };
  }
  return best && { date: best.date, part: best.part, time: best.time };
}

export interface CareSchedule {
  suggestions: CareSuggestion[];
  /** Plans whose due visit has no possible day up to the end of the horizon. */
  stuck: { planId: string; villaId: string; kind: CareKind; due: string }[];
}

/**
 * Suggested visits for every plan from `from` to `to`, both included. The plan
 * that is due first chooses first, so the same input always gives the same days.
 */
export function suggestCare(input: {
  plans: CarePlan[];
  villas: ReadonlyMap<string, CareVilla>;
  tasks: CareTask[];
  from: string;
  to: string;
}): CareSchedule {
  const { from, to } = input;
  const load = new Map<string, number>();
  const add = (kind: CareKind, date: string) => load.set(`${kind} ${date}`, (load.get(`${kind} ${date}`) ?? 0) + 1);
  for (const t of input.tasks) add(t.kind, t.date);

  const queue = input.plans
    .filter((p) => input.villas.has(p.villaId) && p.everyDays > 0)
    .map((plan) => {
      const visits = input.tasks.filter((t) => t.villaId === plan.villaId && t.kind === plan.kind).map((t) => t.date);
      return { plan, visits, due: nextUncovered(plan.nextDue, plan.everyDays, visits), after: "" };
    });
  const out: CareSchedule = { suggestions: [], stuck: [] };

  while (queue.length > 0) {
    let at = 0;
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i]!, b = queue[at]!;
      if (a.due < b.due || (a.due === b.due && a.plan.id < b.plan.id)) at = i;
    }
    const item = queue[at]!;
    const { plan } = item;
    const slack = slackDays(plan.everyDays);
    const due = item.due < from ? from : item.due;
    const first = [from, addDaysIso(due, -slack), item.after].sort().at(-1)!;
    const lastGood = addDaysIso(due, slack);
    if (first > to) {
      queue.splice(at, 1);
      continue;
    }
    const villa = input.villas.get(plan.villaId)!;
    const busy = (date: string) => (load.get(`${plan.kind} ${date}`) ?? 0) >= CARE[plan.kind].perDay;
    const good = bestDay(plan, villa, due, first, lastGood < to ? lastGood : to, busy);
    // Nothing near the due day: the first possible day after it.
    let pick = good;
    for (let d = addDaysIso(lastGood, 1); !pick && d <= to; d = addDaysIso(d, 1)) pick = bestDay(plan, villa, due, d, d, () => false);
    if (!pick) {
      if (lastGood <= to) out.stuck.push({ planId: plan.id, villaId: plan.villaId, kind: plan.kind, due });
      queue.splice(at, 1);
      continue;
    }
    out.suggestions.push({ planId: plan.id, villaId: plan.villaId, kind: plan.kind, ...pick, late: !good });
    add(plan.kind, pick.date);
    item.after = addDaysIso(pick.date, 1);
    item.due = nextUncovered(addDaysIso(pick.date, plan.everyDays), plan.everyDays, item.visits);
  }
  out.suggestions.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  return out;
}

/** Another day for a planned visit that guests now stand in the way of; null when there is none. */
export function moveVisit(input: {
  rule: CareRule;
  everyDays: number;
  villa: CareVilla;
  date: string;
  from: string;
  to: string;
}): { date: string; time: string; part: DayPart } | null {
  const slack = slackDays(input.everyDays);
  const lo = addDaysIso(input.date, -slack);
  const hi = addDaysIso(input.date, slack);
  const near = bestDay(input.rule, input.villa, input.date, lo > input.from ? lo : input.from, hi < input.to ? hi : input.to, () => false);
  if (near) return near;
  for (let d = hi; d <= input.to; d = addDaysIso(d, 1)) {
    const pick = d >= input.from ? bestDay(input.rule, input.villa, input.date, d, d, () => false) : null;
    if (pick) return pick;
  }
  return null;
}

/** Why the day suits, or what stands in the way, in a sentence for people. */
export function dayReason(part: DayPart, villa: Pick<CareVilla, "checkoutTime" | "checkinTime">): string {
  const out = villa.checkoutTime.slice(0, 5);
  const into = villa.checkinTime.slice(0, 5);
  switch (part) {
    case "empty":
      return "The villa is empty all day";
    case "departure":
      return `Guests leave by ${out}, nobody arrives`;
    case "arrival":
      return `Before guests arrive at ${into}`;
    case "changeover":
      return `Between two stays, ${out} to ${into}`;
    case "guests":
      return "Guests are staying";
    case "closed":
      return "The villa is closed for repairs";
  }
}
