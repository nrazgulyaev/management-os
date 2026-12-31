/**
 * Which villa of a type a stay gets, and how many villas of the type can be sold on
 * each night. Pure: no database, no clock. The hotel way: a guest buys the type, the
 * villa is chosen here, and a stay that is still far away may change villa when that
 * lets another guest in.
 *
 * Nights are half-open [from, to), as everywhere (villa-availability.ts).
 */

export interface Span {
  from: string;
  to: string;
}

export interface TypeVilla {
  id: string;
  /** Cannot move: guests in the villa, owners, repairs, holds, bookings of this very villa. `stay` = needs cleaning around it. */
  fixed: ReadonlyArray<Span & { stay: boolean }>;
  /** Sold by type and still far enough away: may go to another villa. */
  movable: ReadonlyArray<Span & { id: string }>;
  /** Closed for sale by hand. Not occupied: used only when nothing else is left. */
  closed: ReadonlyArray<Span>;
}

export interface TypeCalendar {
  villas: ReadonlyArray<TypeVilla>;
  /** Nights to keep empty between two stays for cleaning; usually 0. */
  buffer: number;
  today: string;
}

export interface Move {
  id: string;
  fromVillaId: string;
  toVillaId: string;
}

export interface Placement {
  villaId: string;
  /** In the order they can be written without two stays overlapping in between. */
  moves: Move[];
}

/** More stays than this are never moved for one guest. */
export const MAX_MOVES = 4;
/** A stay longer than this that fits nowhere is left to a person; shorter ones are not sold at all. */
export const CHECKED_STAY_NIGHTS = 30;
/** Both sides of the stay, when villas are compared by how busy they are. */
const BUSY_DAYS = 180;
const OPEN_END = 100_000;

const DAY_MS = 86_400_000;
const day = (iso: string): number => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const iso = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);

interface Item {
  from: number;
  to: number;
  stay: boolean;
  /** Set for a stay that may move. */
  id?: string;
}
interface Room {
  id: string;
  items: Item[];
  closed: Item[];
}
interface Guest {
  from: number;
  to: number;
  id?: string;
  /** Where a moved stay comes from. */
  home?: number;
}

const roomsOf = (c: TypeCalendar): Room[] =>
  c.villas.map((v) => ({
    id: v.id,
    items: [
      ...v.fixed.map((f) => ({ from: day(f.from), to: day(f.to), stay: f.stay })),
      ...v.movable.map((m) => ({ from: day(m.from), to: day(m.to), stay: true, id: m.id })),
    ],
    closed: v.closed.map((x) => ({ from: day(x.from), to: day(x.to), stay: false })),
  }));

const clash = (g: { from: number; to: number }, i: Item, buffer: number): boolean =>
  i.stay ? g.from < i.to + buffer && i.from - buffer < g.to : g.from < i.to && i.from < g.to;

/** Empty nights left on both sides once the stay is in: 0 = it fills the gap exactly. */
function slack(room: Room, g: Guest, today: number): number {
  let left = Math.max(0, g.from - today);
  let right = OPEN_END;
  for (const i of room.items) {
    if (i.to <= g.from) left = Math.min(left, g.from - i.to);
    if (i.from >= g.to) right = Math.min(right, i.from - g.to);
  }
  return left + right;
}

function busyNights(room: Room, g: Guest): number {
  const lo = g.from - BUSY_DAYS;
  const hi = g.to + BUSY_DAYS;
  return room.items.filter((i) => i.stay).reduce((n, i) => n + Math.max(0, Math.min(i.to, hi) - Math.max(i.from, lo)), 0);
}

interface Solved {
  room: number;
  moves: Array<{ guest: Guest; to: number }>;
}

/** The fewest moves that let the stay in, or null. `budget` bounds the work, not the answer's quality. */
function solve(rooms: Room[], buffer: number, today: number, wanted: Guest, opts: { useClosed: boolean; maxMoves: number; budget: number; leaving?: { room: number } & Item; prefer?: number }): Solved | null {
  let left = opts.budget;
  const placed: Array<{ guest: Guest; to: number }> = [];

  const place = (queue: Guest[], moves: number): boolean => {
    if (queue.length === 0) return orderOf(placed.slice(1)) !== null;
    if (left-- <= 0) return false;
    const [g, ...rest] = queue;
    const options = rooms
      .flatMap((room, index) => {
        if (g.home === index) return [];
        if (!opts.useClosed && room.closed.some((x) => clash(g, x, 0))) return [];
        // The changed booking itself still sits on its old nights while others are moved.
        if (g.id && opts.leaving?.room === index && clash(g, opts.leaving, 0)) return [];
        const inTheWay = room.items.filter((i) => clash(g, i, buffer));
        if (inTheWay.length > moves || inTheWay.some((i) => !i.id)) return [];
        return [{ room, index, inTheWay }];
      })
      .map((o) => ({ ...o, slack: slack(o.room, g, today), busy: busyNights(o.room, g), keep: !g.id && o.index === opts.prefer ? 0 : 1 }))
      .sort((a, b) => a.inTheWay.length - b.inTheWay.length || a.keep - b.keep || a.slack - b.slack || a.busy - b.busy || a.index - b.index);
    for (const o of options) {
      const before = o.room.items;
      o.room.items = [...before.filter((i) => !o.inTheWay.includes(i)), { from: g.from, to: g.to, stay: true }];
      placed.push({ guest: g, to: o.index });
      const evicted = o.inTheWay.map((i) => ({ from: i.from, to: i.to, id: i.id, home: o.index }));
      const ok = place([...rest, ...evicted], moves - evicted.length);
      o.room.items = before;
      if (ok) return true;
      placed.pop();
    }
    return false;
  };

  for (let moves = 0; moves <= opts.maxMoves; moves++) {
    placed.length = 0;
    if (place([wanted], moves)) return { room: placed[0].to, moves: orderOf(placed.slice(1))! };
    if (left <= 0) return null;
  }
  return null;
}

/** Every stay leaves its nights before another one takes them. Null = they wait for each other in a circle. */
function orderOf(moves: Array<{ guest: Guest; to: number }>): Array<{ guest: Guest; to: number }> | null {
  const waiting = [...moves];
  const out: typeof waiting = [];
  while (waiting.length > 0) {
    const next = waiting.findIndex((m) => !waiting.some((o) => o !== m && o.guest.home === m.to && m.guest.from < o.guest.to && o.guest.from < m.guest.to));
    if (next < 0) return null;
    out.push(...waiting.splice(next, 1));
  }
  return out;
}

/**
 * The villa for a stay: the one where the fewest nights are left empty around it, then
 * the one with fewer nights taken. When every villa is busy on some of the nights,
 * stays that may still move make room. Null = the type cannot take this stay.
 */
export function placeStay(
  calendar: TypeCalendar,
  stay: Span & {
    /** Already in this villa, on these nights: kept there when it still fits. */
    current?: { villaId: string } & Span;
  },
): Placement | null {
  const rooms = roomsOf(calendar);
  const at = stay.current ? rooms.findIndex((r) => r.id === stay.current!.villaId) : -1;
  const wanted = { from: day(stay.from), to: day(stay.to) };
  for (const useClosed of [false, true]) {
    const s = solve(rooms, calendar.buffer, day(calendar.today), wanted, {
      useClosed,
      maxMoves: MAX_MOVES,
      budget: 4_000,
      prefer: at,
      leaving: at >= 0 ? { room: at, from: day(stay.current!.from), to: day(stay.current!.to), stay: true } : undefined,
    });
    if (s) {
      return {
        villaId: rooms[s.room].id,
        moves: s.moves.map((m) => ({ id: m.guest.id!, fromVillaId: rooms[m.guest.home!].id, toVillaId: rooms[m.to].id })),
      };
    }
  }
  return null;
}

export interface SellableNight {
  date: string;
  units: number;
  /** A villa is free, and the night is still not offered: a longer stay across it would fit nowhere. */
  held: boolean;
}

/**
 * How many villas of the type to offer on each night of [from, to).
 *
 * A platform sells a stay whenever every night of it has one free villa. That is not
 * enough here: each night can have a free villa while no villa is free for all of them,
 * and moving other stays does not help. For every such stay one of its nights is
 * closed, as few nights as possible, so it cannot be sold.
 */
export function sellableNights(calendar: TypeCalendar, range: Span, promised: ReadonlyArray<Span> = []): SellableNight[] {
  const start = day(range.from);
  const length = Math.max(0, day(range.to) - start);
  const today = day(calendar.today);
  // A villa closed by hand is not offered; closed nights count as taken here.
  const rooms = roomsOf(calendar).map((r) => ({ ...r, items: [...r.items, ...r.closed] }));
  const free = rooms.map((r) => {
    const nights = new Array<boolean>(length).fill(true);
    for (const i of r.items) {
      const pad = i.stay ? calendar.buffer : 0;
      for (let n = Math.max(0, i.from - pad - start); n < Math.min(length, i.to + pad - start); n++) nights[n] = false;
    }
    return nights;
  });
  const units = Array.from({ length }, (_, n) => free.reduce((sum, f) => sum + (f[n] ? 1 : 0), 0));
  // Sold already, but without a villa yet: a person is deciding.
  for (const p of promised) for (let n = Math.max(0, day(p.from) - start); n < Math.min(length, day(p.to) - start); n++) units[n] = Math.max(0, units[n] - 1);

  const left = [...units];

  /** For each villa, the first taken night at or after n. */
  const until = free.map((f) => {
    const next = new Array<number>(length + 1).fill(length);
    for (let n = length - 1; n >= 0; n--) next[n] = f[n] ? next[n + 1] : n;
    return next;
  });
  const fits = (from: number, to: number): boolean =>
    until.some((u) => u[from] >= to) ||
    solve(rooms, calendar.buffer, today, { from: start + from, to: start + to }, { useClosed: true, maxMoves: MAX_MOVES, budget: 400 }) !== null;

  // When [n, end) fits, so does everything inside it: `end` never goes back.
  let end = 0;
  let closed = -1;
  for (let n = 0; n < length; n++) {
    end = Math.max(end, n + 1);
    while (end <= length && end - n <= CHECKED_STAY_NIGHTS && units[end - 1] > 0 && fits(n, end)) end++;
    const cannot = end <= length && end - n <= CHECKED_STAY_NIGHTS && units[end - 1] > 0;
    if (cannot && closed < n) {
      closed = end - 1;
      units[closed] = 0;
    }
  }
  return units.map((u, n) => ({ date: iso(start + n), units: u, held: u < left[n] }));
}
