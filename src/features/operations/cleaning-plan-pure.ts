/**
 * The cleaning plan of one day: who cleans which villa and when, worked out
 * from guests leaving, arriving and staying. Pure: no I/O, the caller gives the
 * clock. Same input, same plan.
 */

const MIN = 60_000;
/** Way from one villa to the next. */
export const TRAVEL_MIN = 15;
/** A guest who should have left but is still inside: look again this much later. */
const STILL_INSIDE_MIN = 30;
/** Another cleaner is worth suggesting only if the villa is ready this much sooner. */
const WORTH_SWAPPING_MIN = 15;

export interface VillaDay {
  villaId: string;
  villaCode: string;
  /** The villa is closed for repairs or out of order. */
  closed: boolean;
  leaving: { bookingId: string; guest: string; at: Date; state: "inside" | "expected" | "left" } | null;
  arriving: { bookingId: string; guest: string; at: Date; here: boolean } | null;
  /** A guest stays through this day. */
  staying: boolean;
  /** Somebody marked the villa as cleaned on the turnover board or finished its task today. */
  cleaned: boolean;
}

export interface CleaningTask {
  id: string;
  villaId: string;
  title: string;
  minutes: number;
  state: "todo" | "doing" | "blocked" | "check";
  cleanerId: string | null;
  startedAt: Date | null;
  /** A manager put it ahead of everything else. */
  urgent?: boolean;
}

export interface Cleaner {
  id: string;
  name: string;
}

export interface DayClock {
  now: Date;
  /** Working hours of the cleaners. */
  opens: Date;
  closes: Date;
}

export interface Slot {
  taskId: string;
  villaId: string;
  title: string;
  cleanerId: string | null;
  start: Date;
  end: Date;
  /** `proposed`: nobody has the task yet, the plan suggests this cleaner. */
  kind: "doing" | "given" | "proposed";
  /** Minutes the villa is late for the guest who arrives today. */
  late: number;
  /** Ends after the cleaners' working day. */
  overtime: boolean;
  /** A cleaner who would finish clearly earlier, when this slot is late. */
  faster: { cleanerId: string; end: Date } | null;
}

type Span = { from: number; to: number };

const waits = (v: VillaDay) => v.arriving !== null && !v.arriving.here;

/** When a cleaner can go in. */
export function freeFrom(v: VillaDay, c: DayClock): Date {
  const from = Math.max(c.opens.getTime(), c.now.getTime());
  if (!v.leaving || v.leaving.state === "left") return new Date(from);
  const leaves = v.leaving.at.getTime();
  const overdue = v.leaving.state === "inside" && c.now.getTime() >= leaves;
  return new Date(Math.max(from, overdue ? c.now.getTime() + STILL_INSIDE_MIN * MIN : leaves));
}

/** The earliest start for `length` between what a cleaner already has. */
function firstGap(busy: Span[], from: number, length: number): number {
  let at = from;
  for (const b of [...busy].sort((x, y) => x.from - y.from)) {
    if (at + length + TRAVEL_MIN * MIN <= b.from) break;
    if (b.to + TRAVEL_MIN * MIN > at) at = b.to + TRAVEL_MIN * MIN;
  }
  return at;
}

export function planCleaning(villas: VillaDay[], tasks: CleaningTask[], cleaners: Cleaner[], clock: DayClock): Slot[] {
  const villaOf = new Map(villas.map((v) => [v.villaId, v]));
  const busy = new Map<string, Span[]>(cleaners.map((c) => [c.id, []]));
  const spans = (id: string) => busy.get(id) ?? busy.set(id, []).get(id)!;
  const load = (id: string) => spans(id).reduce((n, s) => n + s.to - s.from, 0);
  const now = clock.now.getTime();

  const slot = (t: CleaningTask, v: VillaDay, cleanerId: string | null, from: number, to: number, kind: Slot["kind"]): Slot => ({
    taskId: t.id,
    villaId: t.villaId,
    title: t.title,
    cleanerId,
    start: new Date(from),
    end: new Date(to),
    kind,
    late: waits(v) ? Math.max(0, Math.round((to - v.arriving!.at.getTime()) / MIN)) : 0,
    overtime: to > clock.closes.getTime(),
    faster: null,
  });

  const slots: Slot[] = [];
  const open = tasks.filter((t) => villaOf.has(t.villaId) && !villaOf.get(t.villaId)!.closed && t.state !== "check");

  // What is going on now cannot be moved.
  for (const t of open.filter((x) => x.state === "doing")) {
    const from = Math.min(t.startedAt?.getTime() ?? now, now);
    // Running over: nobody knows when it ends, so it is taken as nearly done.
    const to = Math.max(from + t.minutes * MIN, now + TRAVEL_MIN * MIN);
    if (t.cleanerId) spans(t.cleanerId).push({ from, to });
    slots.push(slot(t, villaOf.get(t.villaId)!, t.cleanerId, from, to, "doing"));
  }

  // Villas with a guest on the way first, in the order the guests come.
  const due = (t: CleaningTask) => {
    const v = villaOf.get(t.villaId)!;
    return waits(v) ? v.arriving!.at.getTime() : Infinity;
  };
  const order = (a: CleaningTask, b: CleaningTask) => {
    if (!a.urgent !== !b.urgent) return a.urgent ? -1 : 1;
    const [x, y] = [due(a), due(b)];
    if (x !== y) return x < y ? -1 : 1;
    const [va, vb] = [villaOf.get(a.villaId)!, villaOf.get(b.villaId)!];
    return freeFrom(va, clock).getTime() - freeFrom(vb, clock).getTime() || va.villaCode.localeCompare(vb.villaCode) || a.id.localeCompare(b.id);
  };
  const todo = open.filter((t) => t.state !== "doing").sort(order);

  // Work already given to somebody stays with them; the rest goes around it.
  for (const t of [...todo.filter((x) => x.cleanerId), ...todo.filter((x) => !x.cleanerId)]) {
    const v = villaOf.get(t.villaId)!;
    const from = freeFrom(v, clock).getTime();
    const length = t.minutes * MIN;
    let cleanerId = t.cleanerId;
    if (!cleanerId) {
      cleanerId =
        cleaners
          .map((c) => ({ id: c.id, at: firstGap(spans(c.id), from, length), load: load(c.id) }))
          .sort((a, b) => a.at - b.at || a.load - b.load || a.id.localeCompare(b.id))[0]?.id ?? null;
    }
    const at = cleanerId ? firstGap(spans(cleanerId), from, length) : from;
    if (cleanerId) spans(cleanerId).push({ from: at, to: at + length });
    slots.push(slot(t, v, cleanerId, at, at + length, t.cleanerId ? "given" : "proposed"));
  }

  for (const s of slots) {
    if (s.kind !== "given" || s.late === 0) continue;
    const length = s.end.getTime() - s.start.getTime();
    const from = freeFrom(villaOf.get(s.villaId)!, clock).getTime();
    const best = cleaners
      .filter((c) => c.id !== s.cleanerId)
      .map((c) => ({ id: c.id, end: firstGap(spans(c.id), from, length) + length }))
      .sort((a, b) => a.end - b.end || a.id.localeCompare(b.id))[0];
    if (best && best.end <= s.end.getTime() - WORTH_SWAPPING_MIN * MIN) s.faster = { cleanerId: best.id, end: new Date(best.end) };
  }
  return slots.sort((a, b) => a.start.getTime() - b.start.getTime() || a.taskId.localeCompare(b.taskId));
}

/** More cleaning than this in one day is too much for one person. */
const FULL_DAY_MIN = 480;

/** What giving a task to one cleaner would mean for their day. */
export interface CleanerFit {
  cleanerId: string;
  /** Free: it fits. Full: too much for a day. Late: the guest would wait. Overtime: after working hours. */
  verdict: "free" | "full" | "late" | "overtime";
  start: Date;
  end: Date;
  late: number;
  /** Other cleanings and minutes they already have that day. */
  villas: number;
  minutes: number;
  /** The same task put first: when it would be done and what moves because of it. */
  first: { start: Date; end: Date; late: number; moved: { taskId: string; villaId: string; from: Date; to: Date; late: number }[] };
}

/** Every cleaner against one task, the best choice first. */
export function cleanerFits(villas: VillaDay[], tasks: CleaningTask[], cleaners: Cleaner[], clock: DayClock, taskId: string): CleanerFit[] {
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return [];
  // Work nobody has yet says nothing about how busy a person is.
  const given = tasks.filter((t) => t.id !== taskId && t.cleanerId);
  const before = new Map(planCleaning(villas, given, cleaners, clock).map((s) => [s.taskId, s]));
  const fits = cleaners.flatMap((c): CleanerFit[] => {
    const as = (urgent: boolean) => planCleaning(villas, [...given, { ...task, cleanerId: c.id, urgent }], cleaners, clock);
    const own = as(task.urgent ?? false).find((s) => s.taskId === taskId);
    const rebuilt = as(true);
    const first = rebuilt.find((s) => s.taskId === taskId);
    if (!own || !first) return [];
    const mine = given.filter((t) => t.cleanerId === c.id && before.has(t.id));
    const minutes = mine.reduce((n, t) => n + t.minutes, 0);
    // Fitting it in must not make another guest wait either.
    const pushes = as(task.urgent ?? false).some((s) => s.taskId !== taskId && s.late > (before.get(s.taskId)?.late ?? 0));
    return [
      {
        cleanerId: c.id,
        verdict: own.late > 0 || pushes ? "late" : own.overtime ? "overtime" : minutes + task.minutes > FULL_DAY_MIN ? "full" : "free",
        start: own.start,
        end: own.end,
        late: own.late,
        villas: mine.length,
        minutes,
        first: {
          start: first.start,
          end: first.end,
          late: first.late,
          moved: rebuilt.flatMap((s) => {
            const was = before.get(s.taskId);
            return was && was.start.getTime() !== s.start.getTime() ? [{ taskId: s.taskId, villaId: s.villaId, from: was.start, to: s.start, late: s.late }] : [];
          }),
        },
      },
    ];
  });
  return fits.sort(
    (a, b) => Number(a.verdict !== "free") - Number(b.verdict !== "free") || a.end.getTime() - b.end.getTime() || a.minutes - b.minutes || a.cleanerId.localeCompare(b.cleanerId),
  );
}

/** What stands between the villa and its guest, and what to do about it. */
export type NextStep =
  | { kind: "ready" }
  | { kind: "closed" }
  | { kind: "guest_inside"; since: Date }
  | { kind: "not_planned" }
  | { kind: "no_cleaners" }
  | { kind: "stuck"; taskId: string }
  | { kind: "give"; taskId: string; cleanerId: string; start: Date; end: Date; late: number }
  | { kind: "swap"; taskId: string; cleanerId: string; end: Date; planned: Date }
  | { kind: "late"; taskId: string; end: Date; late: number; doing: boolean; leaves: Date | null }
  | { kind: "check"; taskId: string }
  | { kind: "on_time"; doing: boolean; cleanerId: string | null; start: Date; end: Date };

/** `leaves` on a late step: the last guest goes so late that nobody could start sooner. */
export function nextStep(v: VillaDay, tasks: CleaningTask[], slots: Slot[], now: Date): NextStep {
  if (v.closed) return { kind: "closed" };
  if (v.leaving?.state === "inside" && now >= v.leaving.at) return { kind: "guest_inside", since: v.leaving.at };
  const mine = tasks.filter((t) => t.villaId === v.villaId);
  if (mine.length === 0) return v.leaving && !v.cleaned ? { kind: "not_planned" } : { kind: "ready" };
  const stuck = mine.find((t) => t.state === "blocked");
  if (stuck) return { kind: "stuck", taskId: stuck.id };
  // The slot that finishes last decides when the villa is ready.
  const last = slots.filter((s) => s.villaId === v.villaId).sort((a, b) => b.end.getTime() - a.end.getTime());
  if (last.length === 0) return { kind: "check", taskId: mine[0].id };
  if (last.some((s) => s.cleanerId === null && s.kind === "proposed")) return { kind: "no_cleaners" };
  const free = last.find((s) => s.kind === "proposed");
  if (free) return { kind: "give", taskId: free.taskId, cleanerId: free.cleanerId!, start: free.start, end: free.end, late: free.late };
  const slow = last[0];
  if (slow.faster) return { kind: "swap", taskId: slow.taskId, cleanerId: slow.faster.cleanerId, end: slow.faster.end, planned: slow.end };
  if (slow.late > 0) return { kind: "late", taskId: slow.taskId, end: slow.end, late: slow.late, doing: slow.kind === "doing", leaves: v.leaving && v.leaving.state !== "left" && slow.start <= v.leaving.at ? v.leaving.at : null };
  return { kind: "on_time", doing: slow.kind === "doing", cleanerId: slow.cleanerId, start: slow.start, end: slow.end };
}

/** Villas that need a person come first, then the ones under way. */
export const needsPerson = (s: NextStep) => s.kind !== "ready" && s.kind !== "on_time";

/** How long this villa usually takes: the middle of its last real cleanings, else the company's norm. */
export function usualMinutes(measured: number[], norm: number): number {
  const real = measured.filter((m) => m >= 20 && m <= 480).sort((a, b) => a - b);
  if (real.length < 3) return norm > 0 ? norm : 60;
  return Math.round(real[Math.floor(real.length / 2)] / 5) * 5;
}
