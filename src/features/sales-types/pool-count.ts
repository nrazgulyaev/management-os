import { addDaysIso } from "@/features/availability/villa-availability";

/** Free villas of a pool, night by night. Pure, shared by the server and the browser. */

export interface PoolNights {
  id: string;
  name: string;
  villaIds: string[];
  /** One entry per night of the window: villas in the pool that night, and the codes of the free ones. */
  nights: Array<{ of: number; free: string[] }>;
}

/** Null = the pool has no villa on any of these nights. */
export function countPool(
  pool: { id: string; name: string },
  members: ReadonlyArray<{ villaId: string; code: string; from: string; to: string }>,
  /** By villa: is it free, for each night from `from`. */
  freeOf: ReadonlyMap<string, boolean[]>,
  from: string,
  to: string,
): PoolNights | null {
  const nights: PoolNights["nights"] = [];
  for (let i = 0, date = from; date < to; date = addDaysIso(from, ++i)) {
    const here = members.filter((m) => m.from <= date && date < m.to);
    nights.push({ of: here.length, free: here.filter((m) => freeOf.get(m.villaId)?.[i]).map((m) => m.code) });
  }
  if (nights.every((n) => n.of === 0)) return null;
  return { id: pool.id, name: pool.name, villaIds: [...new Set(members.map((m) => m.villaId))], nights };
}

export const poolText = (n: PoolNights["nights"][number]) => (n.of === 0 ? "" : `${n.free.length} of ${n.of}`);
export const poolHint = (n: PoolNights["nights"][number]) =>
  n.of === 0 ? "Not in the pool yet" : n.free.length === 0 ? `None of ${n.of} villas is free` : `Free: ${n.free.join(", ")}`;
