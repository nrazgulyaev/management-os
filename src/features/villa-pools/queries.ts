import "server-only";
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { requireDb, rowsOf, type DB } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { serviceChargeSettings } from "@/lib/db/schema/service-charge";
import { villaPoolMembers, villaPools } from "@/lib/db/schema/villa-pools";
import { getUsdToIdr } from "@/features/integrations/fx-service";
import { billedExtras, cleaningDays } from "@/features/service-charge/cleanings";
import { findLockingPeriod } from "@/features/finance/validation";
import { poolOn, equalPart, lastDay, membersOn, poolNorm, type Membership, type PoolableVilla } from "./pure";

const ids = (list: string[]) => sql.join(list.map((id) => sql`${id}::uuid`), sql`, `);

/** Memberships that touch [from, to]; with `villaId`, only of the pools that villa was in. */
export async function memberships(db: DB, organizationId: string, from: string, to: string, villaId?: string): Promise<Membership[]> {
  const m = villaPoolMembers;
  const rows = await db
    .select({ poolId: m.poolId, villaId: m.villaId, from: m.fromDate, to: m.toDate })
    .from(m)
    .where(
      and(
        eq(m.organizationId, organizationId),
        lte(m.fromDate, to),
        or(isNull(m.toDate), gte(m.toDate, from)),
        villaId ? sql`${m.poolId} in (select x.pool_id from villa_pool_members x where x.villa_id = ${villaId}::uuid)` : undefined,
      ),
    );
  return rows;
}

export interface VillaPoolInfo {
  villaId: string;
  poolId: string;
  poolName: string;
  projectName: string;
  /** Villas in the pool on that day, this one included. */
  villas: number;
  since: string;
}

/** The pool each of these villas is in on `day`. A villa outside any pool is not in the answer. */
export async function listVillaPools(organizationId: string, villaIds: string[], day: string): Promise<VillaPoolInfo[]> {
  if (villaIds.length === 0) return [];
  const m = villaPoolMembers;
  const rows = await requireDb()
    .select({
      villaId: m.villaId, poolId: m.poolId, poolName: villaPools.name, projectName: projects.name, since: m.fromDate,
      villas: sql<number>`(select count(*)::int from villa_pool_members x where x.pool_id = ${villaPools.id} and x.from_date <= ${day}::date and (x.to_date is null or x.to_date >= ${day}::date))`,
    })
    .from(m)
    .innerJoin(villaPools, eq(villaPools.id, m.poolId))
    .innerJoin(projects, eq(projects.id, villaPools.projectId))
    .where(and(eq(m.organizationId, organizationId), inArray(m.villaId, villaIds), lte(m.fromDate, day), or(isNull(m.toDate), gte(m.toDate, day))));
  return rows;
}

export const listPools = (organizationId: string) =>
  requireDb()
    .select({
      id: villaPools.id, name: villaPools.name, projectId: villaPools.projectId, projectName: projects.name,
      // One number per complex: the one its service charge is billed with, when it has one.
      cleaningsPerWeek: sql<string>`coalesce(${serviceChargeSettings.cleaningsPerWeek}, ${villaPools.cleaningsPerWeek})::text`,
      normInCharge: sql<boolean>`${serviceChargeSettings.projectId} is not null`,
      extraCleaningMinor: villaPools.extraCleaningMinor, currency: villaPools.currency,
    })
    .from(villaPools)
    .innerJoin(projects, eq(projects.id, villaPools.projectId))
    .leftJoin(serviceChargeSettings, and(eq(serviceChargeSettings.projectId, villaPools.projectId), eq(serviceChargeSettings.organizationId, villaPools.organizationId)))
    .where(and(eq(villaPools.organizationId, organizationId), isNull(villaPools.archivedAt)))
    .orderBy(asc(projects.name), asc(villaPools.name));

export async function poolableVillas(organizationId: string): Promise<PoolableVilla[]> {
  return requireDb()
    .select({ id: villas.id, code: villas.unitCode, bedrooms: villas.bedrooms, projectId: villas.projectId, projectName: projects.name })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(projects.organizationId, organizationId), sql`${villas.status} <> 'archived'`))
    .orderBy(asc(projects.name), asc(villas.unitCode));
}

/** Finished cleanings by villa and day, within the month. */
async function cleaningsOf(db: DB, villaIds: string[], month: string): Promise<{ villaId: string; day: string }[]> {
  if (villaIds.length === 0) return [];
  return rowsOf<{ villa_id: string; day: string }>(
    await db.execute(sql`
      select d.villa_id::text as villa_id, d.day::text as day from ${cleaningDays(sql`(${ids(villaIds)})`, `${month}-01`, lastDay(month))} d`),
  ).map((r) => ({ villaId: r.villa_id, day: r.day }));
}

const cleaningsIn = (all: Membership[], poolId: string, done: { villaId: string; day: string }[]) => done.filter((c) => poolOn(all, c.villaId, c.day) === poolId).length;

/**
 * Laundry above the base that the Service Charge keeps by villa. Its table comes with that
 * work (migration 0285), so it may not be there yet.
 */
async function extraLaundry(db: DB, villaIds: string[], month: string): Promise<{ villaId: string; day: string; amountMinor: bigint }[]> {
  if (villaIds.length === 0) return [];
  const [table] = rowsOf<{ there: boolean }>(await db.execute(sql`select to_regclass('public.villa_laundry') is not null as there`));
  if (!table?.there) return [];
  return rowsOf<{ villa_id: string; day: string; amount: string }>(
    await db.execute(sql`
      select l.villa_id::text as villa_id, l.washed_on::text as day, l.amount_minor::text as amount from villa_laundry l
       where l.villa_id in (${ids(villaIds)}) and not l.in_base
         and l.washed_on between ${`${month}-01`}::date and ${lastDay(month)}::date`),
  ).map((r) => ({ villaId: r.villa_id, day: r.day, amountMinor: BigInt(r.amount) }));
}

/**
 * Writes what the month owes for cleanings above the norm and laundry above the base as
 * costs of the pool. Runs before statements are made; running it again corrects the same
 * lines. A month that is closed, or that an owner already has a statement for, stays as it is.
 */
export async function postPoolExtras(db: DB, organizationId: string, periodMonth: string): Promise<void> {
  const month = periodMonth.slice(0, 7);
  const last = lastDay(month);
  const pools = await listPools(organizationId);
  if (pools.length === 0) return;
  const all = await memberships(db, organizationId, `${month}-01`, last);
  if (all.length === 0 || (await findLockingPeriod(db, last, organizationId))) return;
  const villaIds = [...new Set(all.map((m) => m.villaId))];
  const [done, washed, billed, fixed] = await Promise.all([
    cleaningsOf(db, villaIds, month),
    extraLaundry(db, villaIds, month),
    billedExtras(db, organizationId, month),
    db.execute(sql`
      select distinct s.villa_id::text as villa_id from owner_statements s
       where s.organization_id = ${organizationId}::uuid and s.period_month = ${`${month}-01`}::date and s.villa_id in (${ids(villaIds)})
         and s.status not in ('draft', 'voided', 'cancelled')`),
  ]);
  const settled = new Set(rowsOf<{ villa_id: string }>(fixed).map((r) => r.villa_id));

  for (const pool of pools) {
    if (all.some((m) => m.poolId === pool.id && settled.has(m.villaId))) continue;
    // Charged on the last day; a pool that has ended by then is charged on its last day.
    const day = all.filter((m) => m.poolId === pool.id).map((m) => (m.to && m.to < last ? m.to : last)).sort().at(-1);
    if (!day) continue;
    const already = [...new Set(all.filter((m) => m.poolId === pool.id).map((m) => m.villaId))].reduce((n, id) => n + (billed.get(id)?.cleanings ?? 0), 0);
    const extra = Math.max(0, cleaningsIn(all, pool.id, done) - poolNorm(all, pool.id, Number(pool.cleaningsPerWeek), month) - already);
    const lines = [
      { key: "clean", type: "cleaning", text: `${extra} ${extra === 1 ? "cleaning" : "cleanings"} above the norm`, currency: pool.currency, amount: BigInt(extra) * (pool.extraCleaningMinor ?? 0n) },
      {
        key: "laundry", type: "laundry", text: "Laundry above the base", currency: "IDR",
        amount: washed.filter((w) => !billed.get(w.villaId)?.laundry && poolOn(all, w.villaId, w.day) === pool.id).reduce((s, w) => s + w.amountMinor, 0n),
      },
    ];
    for (const l of lines) {
      const importKey = `pool:${l.key}:${pool.id}:${month}`;
      if (l.amount > 0n)
        await db.execute(sql`
          insert into expense_lines (project_id, villa_pool_id, expense_type, description, amount_minor, currency, expense_date, cost_bearer, allocation_scope, owner_chargeable, status, import_key)
          values (${pool.projectId}::uuid, ${pool.id}::uuid, ${l.type}, ${l.text}, ${l.amount.toString()}::bigint, ${l.currency}, ${day}::date, 'shared_pool', 'rental_pool', true, 'posted', ${importKey})
          on conflict (import_key) where import_key is not null
          do update set description = excluded.description, amount_minor = excluded.amount_minor, currency = excluded.currency, expense_date = excluded.expense_date, status = 'posted', updated_at = now()`);
      else await db.execute(sql`update expense_lines set status = 'voided', updated_at = now() where import_key = ${importKey} and status = 'posted'`);
    }
  }
}

export interface PoolMonth {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  cleaningsPerWeek: number;
  /** The number comes from the service charge of the complex and is changed there. */
  normInCharge: boolean;
  extraCleaningMinor: bigint | null;
  currency: string;
  /** In the pool at some time of the month. */
  villas: { id: string; code: string; ownerNames: string[]; from: string; to: string | null; bookings: number; earnedMinor: bigint; partMinor: bigint; leaving: boolean }[];
  /** Rupiah, as in the statements. Before platform fees, taxes and our fee. */
  incomeMinor: bigint;
  platformMinor: bigint;
  costsMinor: bigint;
  costs: { id: string; type: string; description: string; day: string; amountMinor: bigint; currency: string }[];
  cleanings: number;
  norm: number;
}

/** What each pool earned and spent in a month, and the equal part of every villa. */
export async function poolMonths(organizationId: string, month: string): Promise<PoolMonth[]> {
  const db = requireDb();
  const pools = await listPools(organizationId);
  if (pools.length === 0) return [];
  const first = `${month}-01`;
  const last = lastDay(month);
  const all = await memberships(db, organizationId, first, last);
  const villaIds = [...new Set(all.map((m) => m.villaId))];
  const none = villaIds.length === 0;
  const [people, stays, costs, done, fx] = await Promise.all([
    none
      ? []
      : db.execute(sql`
          select v.id::text as id, v.unit_code as code,
                 array_remove(array_agg(distinct o.display_name), null) as owners,
                 coalesce(bool_or(coalesce(s.pending_status, s.pool_status) = 'out_of_pool'), false) as leaving
            from villas v
            left join ownership_shares os on os.villa_id = v.id and os.status = 'active'
            left join owners o on o.id = os.owner_id
            left join villa_pool_state s on s.villa_id = v.id
           where v.id in (${ids(villaIds)}) group by v.id, v.unit_code order by v.unit_code`),
    none
      ? []
      : db.execute(sql`
          select b.villa_id::text as villa_id, b.check_in::text as day, b.gross_amount::text as gross, b.channel_fee_amount::text as fee, b.currency
            from bookings b
           where b.villa_id in (${ids(villaIds)}) and b.status in ('confirmed', 'checked_in', 'checked_out')
             and b.check_in between ${first}::date and ${last}::date`),
    db.execute(sql`
      select e.id::text as id, e.villa_pool_id::text as pool_id, e.expense_type as type, e.description, e.expense_date::text as day, e.amount_minor::text as amount, e.currency
        from expense_lines e
       where e.villa_pool_id in (${ids(pools.map((p) => p.id))}) and e.status = 'posted' and e.expense_date between ${first}::date and ${last}::date
       order by e.expense_date desc, e.created_at desc`),
    cleaningsOf(db, villaIds, month),
    getUsdToIdr().catch(() => 15_800),
  ]);
  const idr = (minor: bigint, currency: string) => (currency === "IDR" ? minor : BigInt(Math.round(Number(minor) * (fx || 15_800))));
  const villaRows = rowsOf<{ id: string; code: string; owners: string[]; leaving: boolean }>(people);
  const stayRows = (rowsOf<{ villa_id: string; day: string; gross: string; fee: string; currency: string }>(stays)).map((b) => ({
    villaId: b.villa_id, day: b.day, poolId: poolOn(all, b.villa_id, b.day),
    grossMinor: idr(BigInt(Math.round(Number(b.gross) * 100)), b.currency), feeMinor: idr(BigInt(Math.round(Number(b.fee) * 100)), b.currency),
  }));
  const costRows = rowsOf<{ id: string; pool_id: string; type: string; description: string; day: string; amount: string; currency: string }>(costs);

  return pools.map((p) => {
    const mine = stayRows.filter((s) => s.poolId === p.id);
    const spent = costRows.filter((c) => c.pool_id === p.id).map((c) => ({ id: c.id, type: c.type, description: c.description, day: c.day, amountMinor: BigInt(c.amount), currency: c.currency }));
    return {
      ...p,
      cleaningsPerWeek: Number(p.cleaningsPerWeek),
      villas: villaRows.flatMap((v) => {
        const m = all.find((x) => x.poolId === p.id && x.villaId === v.id);
        if (!m) return [];
        const own = mine.filter((s) => s.villaId === v.id);
        return [{
          id: v.id, code: v.code, ownerNames: v.owners, from: m.from, to: m.to, leaving: v.leaving, bookings: own.length,
          earnedMinor: own.reduce((s, b) => s + b.grossMinor, 0n),
          partMinor: mine.reduce((s, b) => s + equalPart(b.grossMinor, membersOn(all, p.id, b.day), v.id), 0n),
        }];
      }),
      incomeMinor: mine.reduce((s, b) => s + b.grossMinor, 0n),
      platformMinor: mine.reduce((s, b) => s + b.feeMinor, 0n),
      costsMinor: spent.reduce((s, c) => s + idr(c.amountMinor, c.currency), 0n),
      costs: spent,
      cleanings: cleaningsIn(all, p.id, done),
      norm: poolNorm(all, p.id, Number(p.cleaningsPerWeek), month),
    };
  });
}
