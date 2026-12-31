/** Rental pools: who is in one on a day, equal parts, the cleaning norm and what our fee is taken from. No I/O. */
import { splitByWeights } from "@/lib/money";
import { groupBy } from "@/lib/group-by";

export interface Membership {
  poolId: string;
  villaId: string;
  /** First and last day in the pool; no last day = still in it. */
  from: string;
  to: string | null;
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

// ── cleanings ────────────────────────────────────────────────────────────────

const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const lastDay = (month: string) => `${month.slice(0, 7)}-${daysIn(month)}`;

/** Cleanings of one villa that the Service Charge covers in a month: 2 a week in a 31-day month is 9. */
export const includedCleanings = (perWeek: number, days: number) => Math.ceil((perWeek * days) / 7 - 1e-9);

/** The norm of the whole pool. A villa that joined on the 16th brings half a month. */
export function poolNorm(all: Membership[], poolId: string, perWeek: number, month: string): number {
  const first = `${month.slice(0, 7)}-01`;
  const last = lastDay(month);
  return all
    .filter((m) => m.poolId === poolId)
    .reduce((sum, m) => {
      const from = m.from > first ? m.from : first;
      const to = m.to && m.to < last ? m.to : last;
      return to < from ? sum : sum + includedCleanings(perWeek, Number(to.slice(8)) - Number(from.slice(8)) + 1);
    }, 0);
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
