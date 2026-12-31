import { addDaysIso, type OccupiedRange } from "@/features/availability/villa-availability";
import { nightsBetween } from "@/lib/stay-dates";
import { clockOf, DEFAULT_NORMS, firstGap, minutesOf, spent, wayBetween, workMinutes, type Span, type WorkNorms } from "@/features/operations/workday-pure";

/**
 * Which day suits AC service, pool cleaning and garden care of each villa,
 * around its guests and within what the people can do in a day. Pure: no
 * database, no clock of its own.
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
}

export const CARE: Record<CareKind, CareKindInfo> = {
  ac: { label: "AC service", templateKey: "ac_service_biweekly", taskTypeKey: "ac_inspection", everyDays: 30, minutes: 90, withGuests: false },
  pool: { label: "Pool cleaning", templateKey: "pool_service_twice_weekly", taskTypeKey: "pool_check", everyDays: 4, minutes: 60, withGuests: true },
  garden: { label: "Garden care", templateKey: "garden_weekly", taskTypeKey: "garden_care", everyDays: 7, minutes: 120, withGuests: true },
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
  /** The complex the villa stands in. */
  place?: string;
}

export interface CareSuggestion {
  planId: string;
  villaId: string;
  kind: CareKind;
  date: string;
  /** HH:MM in Bali. */
  time: string;
  part: DayPart;
  /** Later than the rhythm asks for: guests are in the way, or nobody has room sooner. */
  late: false | "guests" | "full";
  /** Who has room for it; null when the team has nobody for this kind of work. */
  workerId: string | null;
}

/** With guests inside nobody works before this hour. */
const GUESTS_UP = 10 * 60;

/* ---- People --------------------------------------------------------------- */

interface CareSpan extends Span {
  kind: CareKind | "other";
  /** Suggested, not planned yet. */
  soft?: boolean;
}

export interface CareWorker {
  /** Null stands for a team without anybody for this work: one person's day is still the limit. */
  id: string | null;
  off: (date: string) => boolean;
  days: Map<string, CareSpan[]>;
}

/** Those who look after pools, gardens and common areas, and the one AC team. */
export interface CareCrew {
  norms: WorkNorms;
  keepers: CareWorker[];
  ac: CareWorker;
}

const worker = (id: string | null, off: (date: string) => boolean = () => false): CareWorker => ({ id, off, days: new Map() });

export function makeCrew(norms: WorkNorms = DEFAULT_NORMS, keepers: { id: string; off?: (date: string) => boolean }[] = []): CareCrew {
  return { norms, keepers: keepers.length > 0 ? keepers.map((k) => worker(k.id, k.off)) : [worker(null)], ac: worker(null) };
}

const dayOf = (w: CareWorker, date: string) => w.days.get(date) ?? w.days.set(date, []).get(date)!;
const perDay = (n: WorkNorms, kind: CareKind) => (kind === "ac" ? n.acPerDay : kind === "pool" ? n.poolPerDay : n.gardenPerDay);

interface Window {
  from: number;
  until: number;
}

/** The start of the work in this person's day, or null when it does not fit. */
function startIn(norms: WorkNorms, w: CareWorker, date: string, kind: CareKind | "other", length: number, win: Window, place?: string): number | null {
  if (w.off(date)) return null;
  const day = dayOf(w, date);
  const way = wayBetween(norms);
  if (kind !== "other" && day.filter((s) => s.kind === kind).length >= perDay(norms, kind)) return null;
  const start = firstGap(day, win.from, length, way, place);
  if (start + length > win.until) return null;
  // A job longer than the day's norm still gets a day of its own.
  return day.length === 0 || spent([...day, { from: start, to: start + length, place }], way) <= workMinutes(norms) ? start : null;
}

/** The person with the lightest day among those who have room. */
function whoCan(crew: CareCrew, date: string, kind: CareKind | "other", length: number, win: Window, place?: string): { worker: CareWorker; start: number } | null {
  const load = (w: CareWorker) => spent(dayOf(w, date), wayBetween(crew.norms));
  return (
    (kind === "ac" ? [crew.ac] : crew.keepers)
      .flatMap((w) => {
        const start = startIn(crew.norms, w, date, kind, length, win, place);
        return start === null ? [] : [{ worker: w, start }];
      })
      .sort((a, b) => load(a.worker) - load(b.worker) || a.start - b.start || (a.worker.id ?? "").localeCompare(b.worker.id ?? ""))[0] ?? null
  );
}

const take = (w: CareWorker, date: string, span: CareSpan) => dayOf(w, date).push(span);

/** Other work that is already in somebody's day. Unknown people are not on the crew and are left out. */
export function takeOther(crew: CareCrew, job: { workerId: string | null; date: string; start: number | null; minutes: number; place?: string }): void {
  const w = crew.keepers.find((k) => k.id === job.workerId);
  if (!w) return;
  const from = job.start ?? firstGap(dayOf(w, job.date), minutesOf(crew.norms.opens), job.minutes, wayBetween(crew.norms), job.place);
  take(w, job.date, { from, to: from + job.minutes, place: job.place, kind: "other" });
}

/** Cleaning of the common areas on a coming day, first thing in the morning. */
export function takeCommonArea(crew: CareCrew, date: string, minutes: number, place: string): void {
  const win = { from: minutesOf(crew.norms.opens), until: minutesOf(crew.norms.closes) };
  const pick = whoCan(crew, date, "other", minutes, win, place);
  if (pick) take(pick.worker, date, { from: pick.start, to: pick.start + minutes, place, kind: "other" });
}

/* ---- Days ------------------------------------------------------------------ */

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

/** The hours of the day that suit the work, the best first; none when it cannot be done. */
function windowsOn(rule: CareRule, villa: CareVilla, date: string, norms: WorkNorms): (Window & { part: DayPart; rank: number })[] {
  const part = dayPart(villa.ranges, date);
  if (part === "closed" || (rule.emptyOnly && part !== "empty")) return [];
  const [opens, closes] = [minutesOf(norms.opens), minutesOf(norms.closes)];
  if (part === "guests") return rule.withGuests ? [{ part, rank: RANK.guests, from: Math.max(opens, GUESTS_UP), until: closes }] : [];
  const from = part === "departure" || part === "changeover" ? Math.max(opens, minutesOf(villa.checkoutTime)) : opens;
  const until = part === "arrival" || part === "changeover" ? Math.min(closes, minutesOf(villa.checkinTime)) : closes;
  return [
    { part, rank: RANK[part], from, until },
    // Quiet work that does not fit in the gap can run on with guests around.
    ...(rule.withGuests && until < closes ? [{ part: "guests" as const, rank: RANK.guests, from, until: closes }] : []),
  ].filter((w) => w.from + rule.minutes <= w.until);
}

/** Can the work be done on this day, and from what hour; null when it cannot. Says nothing about who has room. */
export function visitOn(rule: CareRule, villa: CareVilla, date: string, norms: WorkNorms = DEFAULT_NORMS): { part: DayPart; rank: number; time: string } | null {
  const [w] = windowsOn(rule, villa, date, norms);
  return w ? { part: w.part, rank: w.rank, time: clockOf(w.from) } : null;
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

interface DayPick {
  date: string;
  part: DayPart;
  start: number;
  worker: CareWorker | null;
}

/** The best day of a period: an empty villa first, then the nearest to the due day. `crew` null: whoever does it. */
function bestDay(crew: CareCrew | null, norms: WorkNorms, kind: CareKind, rule: CareRule, villa: CareVilla, due: string, from: string, to: string, suits: (date: string) => boolean = () => true): DayPick | null {
  let best: (DayPick & { rank: number; away: number }) | null = null;
  for (let date = from; date <= to; date = addDaysIso(date, 1)) {
    if (!suits(date)) continue;
    for (const w of windowsOn(rule, villa, date, norms)) {
      const who = crew ? whoCan(crew, date, kind, rule.minutes, w, villa.place) : { worker: null, start: w.from };
      if (!who) continue;
      const away = Math.abs(nightsBetween(due, date));
      if (!best || w.rank > best.rank || (w.rank === best.rank && away < best.away)) best = { date, part: w.part, ...who, rank: w.rank, away };
      break;
    }
  }
  return best && { date: best.date, part: best.part, start: best.start, worker: best.worker };
}

/** Near the due day if possible, else the first possible day after it. */
function dayFor(crew: CareCrew, kind: CareKind, rule: CareRule, villa: CareVilla, due: string, from: string, slack: number, to: string, suits?: (date: string) => boolean): { pick: DayPick | null; late: false | "guests" | "full" } {
  const lastGood = addDaysIso(due, slack);
  const near = (c: CareCrew | null) => bestDay(c, crew.norms, kind, rule, villa, due, from, lastGood < to ? lastGood : to, suits);
  const good = near(crew);
  if (good) return { pick: good, late: false };
  let pick: DayPick | null = null;
  for (let d = addDaysIso(lastGood, 1); !pick && d <= to; d = addDaysIso(d, 1)) if (d >= from) pick = bestDay(crew, crew.norms, kind, rule, villa, due, d, d, suits);
  return { pick, late: near(null) ? "full" : "guests" };
}

export interface CareSchedule {
  suggestions: CareSuggestion[];
  /** Plans whose due visit has no possible day up to the end of the horizon. */
  stuck: { planId: string; villaId: string; kind: CareKind; due: string; why: "guests" | "full" }[];
}

/**
 * Suggested visits for every plan from `from` to `to`, both included. The plan
 * that is due first chooses first, so the same input always gives the same days.
 * `tasks` are the visits there are; their hours are already in the crew's days.
 */
export function suggestCare(input: {
  plans: CarePlan[];
  villas: ReadonlyMap<string, CareVilla>;
  tasks: CareTask[];
  from: string;
  to: string;
  crew?: CareCrew;
}): CareSchedule {
  const { from, to, crew = makeCrew() } = input;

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
    const { pick, late } = dayFor(crew, plan.kind, plan, villa, due, first, slack, to);
    if (!pick) {
      if (lastGood <= to) out.stuck.push({ planId: plan.id, villaId: plan.villaId, kind: plan.kind, due, why: late || "guests" });
      queue.splice(at, 1);
      continue;
    }
    out.suggestions.push({ planId: plan.id, villaId: plan.villaId, kind: plan.kind, date: pick.date, part: pick.part, time: clockOf(pick.start), late, workerId: pick.worker!.id });
    take(pick.worker!, pick.date, { from: pick.start, to: pick.start + plan.minutes, place: villa.place, kind: plan.kind, soft: true });
    item.after = addDaysIso(pick.date, 1);
    item.due = nextUncovered(addDaysIso(pick.date, plan.everyDays), plan.everyDays, item.visits);
  }
  out.suggestions.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  return out;
}

export interface PlannedVisit {
  id: string;
  villaId: string;
  kind: CareKind;
  date: string;
  /** Minutes of the Bali day; null when the task has no hour. */
  start: number | null;
  workerId: string | null;
  /** Started or done: it stays where it is. */
  fixed: boolean;
  everyDays: number;
  rule: CareRule;
}

export interface SettledVisit {
  /** The hour it really gets in that person's day. */
  start: number | null;
  /** Why it cannot stay, and where it can go; `to` null when there is no day. */
  move: { why: "guests" | "full" | "off"; to: string | null; start: number | null; workerId: string | null } | null;
}

/**
 * Puts the visits already planned into the days of the people who have them.
 * Those that do not fit, or that guests now stand in the way of, get another
 * day after all the others have theirs.
 */
export function settleVisits(input: { visits: PlannedVisit[]; villas: ReadonlyMap<string, CareVilla>; crew: CareCrew; from: string; to: string }): Map<string, SettledVisit> {
  const { crew, villas } = input;
  const out = new Map<string, SettledVisit>();
  const homeless: { visit: PlannedVisit; why: "guests" | "full" | "off" }[] = [];
  const order = [...input.visits].sort((a, b) => Number(b.fixed) - Number(a.fixed) || a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0) || a.id.localeCompare(b.id));
  // Somebody outside the crew who was given a visit has a day too, but gets nothing new.
  const guests = new Map<string, CareWorker>();
  const workerOf = (v: PlannedVisit): CareWorker | null => {
    if (v.kind === "ac") return crew.ac;
    if (!v.workerId) return null;
    return crew.keepers.find((k) => k.id === v.workerId) ?? guests.get(v.workerId) ?? guests.set(v.workerId, worker(v.workerId)).get(v.workerId)!;
  };
  for (const v of order) {
    const villa = villas.get(v.villaId);
    if (!villa) continue;
    const span = (from: number): CareSpan => ({ from, to: from + v.rule.minutes, place: villa.place, kind: v.kind });
    const mine = workerOf(v);
    if (v.fixed) {
      take(mine ?? crew.keepers[0]!, v.date, span(v.start ?? minutesOf(crew.norms.opens)));
      out.set(v.id, { start: v.start, move: null });
      continue;
    }
    const windows = windowsOn(v.rule, villa, v.date, crew.norms);
    if (windows.length === 0) {
      homeless.push({ visit: v, why: "guests" });
      continue;
    }
    let settled = false;
    // The hour it has now, when that hour is free; otherwise the first one that is.
    const tries: Window[] = [...(v.start === null ? [] : windows.filter((w) => w.from <= v.start! && v.start! + v.rule.minutes <= w.until).map(() => ({ from: v.start!, until: v.start! + v.rule.minutes }))), ...windows];
    for (const w of tries) {
      const start = mine ? startIn(crew.norms, mine, v.date, v.kind, v.rule.minutes, w, villa.place) : null;
      const who = mine ? (start === null ? null : { worker: mine, start }) : whoCan(crew, v.date, v.kind, v.rule.minutes, w, villa.place);
      if (!who) continue;
      take(who.worker, v.date, span(who.start));
      out.set(v.id, { start: who.start, move: null });
      settled = true;
      break;
    }
    if (!settled) homeless.push({ visit: v, why: mine?.off(v.date) ? "off" : "full" });
  }
  for (const { visit: v, why } of homeless) {
    const villa = villas.get(v.villaId)!;
    const slack = slackDays(v.everyDays);
    const lo = addDaysIso(v.date, -slack);
    // Not next to another visit of the same kind.
    const others = input.visits.filter((o) => o.id !== v.id && o.villaId === v.villaId && o.kind === v.kind).map((o) => out.get(o.id)?.move?.to ?? o.date);
    const apart = Math.ceil(v.everyDays / 2);
    const { pick } = dayFor(crew, v.kind, v.rule, villa, v.date, lo > input.from ? lo : input.from, slack, input.to, (d) => others.every((o) => Math.abs(nightsBetween(o, d)) >= Math.min(apart, 3)));
    if (pick) take(pick.worker!, pick.date, { from: pick.start, to: pick.start + v.rule.minutes, place: villa.place, kind: v.kind });
    out.set(v.id, { start: v.start, move: { why, to: pick?.date ?? null, start: pick?.start ?? null, workerId: pick?.worker?.id ?? null } });
  }
  return out;
}

/** Hours of pools, gardens and common areas in a usual week, and the hours the people have for them. */
export function weeklyWork(input: { plans: Pick<CarePlan, "kind" | "minutes" | "everyDays">[]; common: { minutes: number; everyDays: number }[]; norms: WorkNorms; daysOff: number[] }): { need: number; have: number } {
  const own = input.plans.filter((p) => p.kind !== "ac").reduce((n, p) => n + ((p.minutes + input.norms.walkMinutes) * 7) / p.everyDays, 0);
  const common = input.common.filter((c) => c.everyDays > 0).reduce((n, c) => n + ((c.minutes + input.norms.walkMinutes) * 7) / c.everyDays, 0);
  return { need: Math.round(own + common), have: input.daysOff.reduce((n, off) => n + (7 - off) * workMinutes(input.norms), 0) };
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
