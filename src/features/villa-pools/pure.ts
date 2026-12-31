/** Rental pools: who is in one on a day, equal parts, the cleaning norm and what our fee is taken from. No I/O. */
import { splitByWeights } from "@/lib/money";
import { groupBy } from "@/lib/group-by";
import { addDaysIso } from "@/features/availability/villa-availability";
import { nightsBetween } from "@/lib/stay-dates";

export interface Membership {
  poolId: string;
  villaId: string;
  /** First and last day in the pool; no last day = still in it. */
  from: string;
  to: string | null;
}

/** An owner in the own villa. Those nights the villa is out of its pool, and comes back by itself. */
export interface OwnStay {
  villaId: string;
  /** The day of arrival and the day of departure. */
  from: string;
  to: string;
}

const isIn = (m: Membership, day: string) => m.from <= day && (m.to === null || day <= m.to);

export const poolOn = (all: Membership[], villaId: string, day: string) => all.find((m) => m.villaId === villaId && isIn(m, day))?.poolId ?? null;

/** Villas of the pool on that day, always in the same order: the odd rupiah must land on the same villa in every statement. */
export const membersOn = (all: Membership[], poolId: string, day: string) =>
  all.filter((m) => m.poolId === poolId && isIn(m, day)).map((m) => m.villaId).sort();

/** One villa's equal part. The parts of all members add up to the amount. */
export function equalPart(amountMinor: bigint, members: string[], villaId: string): bigint {
  const i = members.indexOf(villaId);
  return i < 0 ? 0n : splitByWeights(amountMinor, members.map(() => 1)).allocations[i]!;
}

// ── months ────────────────────────────────────────────────────────────────

const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const lastDay = (month: string) => `${month.slice(0, 7)}-${daysIn(month)}`;

// ── nights ───────────────────────────────────────────────────────────────────

/** Villas that share this night: the members, without those whose owner sleeps there. */
export function sharingOn(all: Membership[], stays: OwnStay[], poolId: string, night: string): string[] {
  const members = membersOn(all, poolId, night);
  const here = members.filter((id) => !stays.some((s) => s.villaId === id && s.from <= night && night < s.to));
  // Owners in every villa at once: what the pool still has belongs to all of them.
  return here.length > 0 ? here : members;
}

/** Nights of a booking that are divided the same way. */
export interface NightShare {
  /** Null = the villa was in no pool: the income is its own. */
  poolId: string | null;
  members: string[];
  nights: number;
}

/** Every night belongs to the villas that were in the pool that night. */
export function nightShares(all: Membership[], stays: OwnStay[], b: { villaId: string; checkIn: string; checkOut: string }): NightShare[] {
  const out = new Map<string, NightShare>();
  for (let i = 0; i < Math.max(1, nightsBetween(b.checkIn, b.checkOut)); i++) {
    const night = addDaysIso(b.checkIn, i);
    const poolId = poolOn(all, b.villaId, night);
    const members = poolId ? sharingOn(all, stays, poolId, night) : [b.villaId];
    const key = `${poolId}:${members.join()}`;
    const known = out.get(key);
    if (known) known.nights++;
    else out.set(key, { poolId, members, nights: 1 });
  }
  return [...out.values()];
}

/** One villa's part of a booking; with `poolId`, only of the nights in that pool. All parts add up to the amount. */
export function partOfStay(amountMinor: bigint, shares: NightShare[], villaId: string, poolId?: string): bigint {
  const byShare = splitByWeights(amountMinor, shares.map((s) => s.nights)).allocations;
  return shares.reduce((sum, s, i) => (poolId && s.poolId !== poolId ? sum : sum + equalPart(byShare[i]!, s.members, villaId)), 0n);
}

/** What of the booking belongs to the pool. */
export const poolPartOfStay = (amountMinor: bigint, shares: NightShare[], poolId: string): bigint =>
  splitByWeights(amountMinor, shares.map((s) => s.nights)).allocations.reduce((sum, a, i) => (shares[i]!.poolId === poolId ? sum + a : sum), 0n);

/** How many nights of the month each villa was in the pool: a cost of the whole month is divided by them. */
export function poolNights(all: Membership[], stays: OwnStay[], poolId: string, month: string): { villaId: string; nights: number }[] {
  const nights = new Map<string, number>();
  const last = lastDay(month);
  for (let d = `${month.slice(0, 7)}-01`; d <= last; d = addDaysIso(d, 1)) for (const id of sharingOn(all, stays, poolId, d)) nights.set(id, (nights.get(id) ?? 0) + 1);
  return [...nights].map(([villaId, n]) => ({ villaId, nights: n })).sort((a, b) => (a.villaId < b.villaId ? -1 : 1));
}

/** One villa's part of a pool cost, and in words. `day` = the day of the cost; null = it is for the whole month. */
export function partOfCost(all: Membership[], stays: OwnStay[], cost: { poolId: string; amountMinor: bigint; day: string | null; month: string }, villaId: string): { minor: bigint; of: string } {
  const by = cost.day ? sharingOn(all, stays, cost.poolId, cost.day).map((id) => ({ villaId: id, nights: 1 })) : poolNights(all, stays, cost.poolId, cost.month);
  const i = by.findIndex((v) => v.villaId === villaId);
  if (i < 0) return { minor: 0n, of: "" };
  const total = by.reduce((s, v) => s + v.nights, 0);
  const even = by.every((v) => v.nights === by[0]!.nights);
  return { minor: splitByWeights(cost.amountMinor, by.map((v) => v.nights)).allocations[i]!, of: even ? `1/${by.length}` : `${by[i]!.nights} of ${total} villa nights` };
}

// ── our fee ──────────────────────────────────────────────────────────────────

/**
 * Costs of owning a villa, not of having guests in it. The owner pays them, but they do not
 * lower our percentage: we would otherwise earn less because an air conditioner broke.
 * They are also what the Service Charge is made of, so moving a cost there changes no fee.
 */
const OWNING = new Set([
  "utilities", "electricity", "water", "internet", "gas", "utility_payment",
  "pool", "garden", "pest_control", "security", "staff_allocation",
  "maintenance", "repair", "capex", "renovation", "equipment",
]);
export const isOwningCost = (type: string, capitalized = false) => capitalized || OWNING.has(type);

/** Net income our percentage is taken from. Never below zero: a bad month costs the owner no fee, and us nothing. */
export function feeBaseMinor(p: { grossMinor: bigint; platformMinor: bigint; taxMinor: bigint; guestCostsMinor: bigint }): bigint {
  const base = p.grossMinor - p.platformMinor - p.taxMinor - p.guestCostsMinor;
  return base > 0n ? base : 0n;
}

// ── suggestions ──────────────────────────────────────────────────────────────

export interface PoolableVilla {
  id: string;
  code: string;
  bedrooms: number;
  projectId: string;
  projectName: string;
}

/** Villas of one size in one complex, when there are at least two of them outside any pool. */
export function suggestPools(free: PoolableVilla[]): { key: string; name: string; projectId: string; projectName: string; villas: PoolableVilla[] }[] {
  return [...groupBy(free.filter((v) => v.bedrooms > 0), (v) => `${v.projectId}:${v.bedrooms}`)]
    .filter(([, villas]) => villas.length > 1)
    .map(([key, villas]) => ({ key, name: `${villas[0]!.bedrooms}-bedroom villas`, projectId: villas[0]!.projectId, projectName: villas[0]!.projectName, villas }));
}

// ── words ────────────────────────────────────────────────────────────────────

export interface VillaPool {
  name: string;
  /** Villas in the pool besides this one. */
  others: number;
}

export function poolSentence(pool: VillaPool | null | undefined): string {
  if (pool === undefined) return "Villas share income only inside a rental pool.";
  if (pool === null) return "This villa is in no rental pool, so its income stays with its owner.";
  if (pool.others < 1) return `This villa is in the pool ${pool.name}, alone so far.`;
  return `This villa is in the pool ${pool.name} and shares income equally with ${pool.others} other ${pool.others === 1 ? "villa" : "villas"}.`;
}
