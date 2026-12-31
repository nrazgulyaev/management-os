import { poolOn, type Membership, type OwnStay } from "@/features/villa-pools/pure";
import { monthEnd } from "./norm-pure";

/**
 * Who pays for what one villa had beyond its service charge. While the villa is rented in a
 * pool, the pool does. Outside a pool, and on the days its owner lives in it, the villa does.
 * The bills and the pools both ask here, so nothing is charged twice or forgotten. No I/O.
 */

/** The clean on the arrival day is made after the guest before; the one on the departure day is made after the owner. */
export const ownerIn = (stays: OwnStay[], villaId: string, day: string) => stays.some((s) => s.villaId === villaId && s.from < day && day <= s.to);

/** The pool that pays on that day; null = the villa itself. */
export const poolPaying = (all: Membership[], stays: OwnStay[], villaId: string, day: string) => (ownerIn(stays, villaId, day) ? null : poolOn(all, villaId, day));

export interface VillaMonth {
  villaId: string;
  month: string;
  perWeek: number;
  memberships: Membership[];
  stays: OwnStay[];
  /** When the villa pays the service charge; open = no limit. */
  from: string | null;
  to: string | null;
  /** Days it was cleaned on. */
  cleanings: string[];
}
export interface CleaningSplit {
  /** Cleanings the villa answers for itself, those of them in an owner's stay, and how many it pays extra. */
  own: { done: number; inStay: number; extra: number };
  pools: Map<string, { done: number; norm: number }>;
}

const included = (perWeek: number, days: number) => Math.max(0, Math.ceil((perWeek * days) / 7 - 1e-9));

/**
 * The included cleanings of the villa are shared by days between the villa and its pool.
 * What one of them leaves unused covers the other: nobody pays extra while the villa is
 * within its number for the month.
 */
export function splitCleanings(v: VillaMonth): CleaningSplit {
  const last = Number(monthEnd(v.month).slice(8));
  let ownDays = 0;
  const poolDays = new Map<string, number>();
  for (let n = 1; n <= last; n++) {
    const day = `${v.month}-${String(n).padStart(2, "0")}`;
    const pool = poolPaying(v.memberships, v.stays, v.villaId, day);
    if (pool) poolDays.set(pool, (poolDays.get(pool) ?? 0) + 1);
    else if (((v.from ?? day) <= day && day <= (v.to ?? day)) || poolOn(v.memberships, v.villaId, day)) ownDays++;
  }
  const by = v.cleanings.map((day) => poolPaying(v.memberships, v.stays, v.villaId, day));
  const norm = included(v.perWeek, ownDays + [...poolDays.values()].reduce((s, d) => s + d, 0));
  const done = by.filter((p) => p === null).length;
  const extra = Math.max(0, Math.min(done - included(v.perWeek, ownDays), v.cleanings.length - norm));

  let left = norm - (done - extra);
  const pools: CleaningSplit["pools"] = new Map();
  [...poolDays].forEach(([poolId, days], i) => {
    const part = i === poolDays.size - 1 ? left : Math.min(left, included(v.perWeek, days));
    left -= part;
    pools.set(poolId, { done: by.filter((p) => p === poolId).length, norm: part });
  });
  return { own: { done, inStay: v.cleanings.filter((d) => ownerIn(v.stays, v.villaId, d)).length, extra }, pools };
}
