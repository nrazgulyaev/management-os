import "server-only";

import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { villaRateOverrides } from "@/lib/db/schema/dynamic-pricing";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { villaNights } from "@/features/availability/villa-availability";
import { activeSalesTypes, typeMembers } from "./calendar";
import { countPool, type PoolNights } from "./pool-count";

/**
 * How many villas of each pool are free on each night of [from, to), for the team's
 * calendars. It says which villas are empty. What platforms may sell can be lower:
 * `sellableNights` also holds back nights that would leave a longer stay nowhere to go.
 */
export async function loadPoolNights(
  db: DbExecutor,
  organizationId: string,
  from: string,
  to: string,
  /** Already loaded for these nights, for every villa of the company. */
  known?: Awaited<ReturnType<typeof loadOccupancyFacts>>,
): Promise<PoolNights[]> {
  const types = await activeSalesTypes(db, organizationId);
  if (types.length === 0) return [];
  const members = await typeMembers(db, types);
  const ids = [...new Set(members.map((m) => m.villaId))];
  if (ids.length === 0) return [];
  const [facts, closed] = await Promise.all([
    known && ids.every((id) => known.has(id)) ? known : loadOccupancyFacts(db, ids, from, to),
    db
      .select({ villaId: villaRateOverrides.villaId, date: villaRateOverrides.stayDate })
      .from(villaRateOverrides)
      .where(and(inArray(villaRateOverrides.villaId, ids), eq(villaRateOverrides.closed, true), gte(villaRateOverrides.stayDate, from), lt(villaRateOverrides.stayDate, to))),
  ]);
  const now = new Date();
  const shut = new Set(closed.map((c) => `${c.villaId} ${c.date}`));
  const free = new Map(ids.map((id) => [id, villaNights(facts.get(id)!, from, to, { now }).map((n) => n.available && !shut.has(`${id} ${n.date}`))]));
  return types.flatMap((t) => countPool(t, members.filter((m) => m.salesTypeId === t.id), free, from, to) ?? []);
}
