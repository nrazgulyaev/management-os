import "server-only";

import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { requireDb, type DB } from "@/lib/db/client";
import { villaRateOverrides } from "@/lib/db/schema/dynamic-pricing";
import { loadOccupancyFacts, type DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate, villaNights } from "@/features/availability/villa-availability";
import { channelNights, enumerateStayNights } from "@/features/dynamic-pricing/quote-pure";
import { loadVillaPricing } from "@/features/dynamic-pricing/services";
import { formatMoneyMinor } from "@/lib/money";
import { listBoardVillas } from "./board";
import { BOARD_HORIZON_DAYS, type NightChange, type NightsPreview, type NightsSelection } from "./board-types";

/** Price, minimum stay and closures of many nights at once: count, write, undo. */

export const MAX_NIGHTS = 10_000;

/** p price (minor, text), c currency, m min stay, x closed, a no arrival, z no departure. */
export interface NightState {
  p: string | null;
  c: string;
  m: number | null;
  x: boolean;
  a: boolean;
  z: boolean;
}
export interface NightItem {
  v: string;
  d: string;
  b: NightState | null;
  a: NightState | null;
}

export class EditRefused extends Error {}

/** What a selection and a change come to. Reads only. */
export async function planNights(
  organizationId: string,
  sel: NightsSelection,
  change: NightChange,
): Promise<{ preview: NightsPreview; items: NightItem[]; summary: string }> {
  const db = requireDb();
  const today = baliDate();
  const from = sel.from < today ? today : sel.from;
  const last = addDaysIso(today, BOARD_HORIZON_DAYS + 100);
  const to = sel.to > last ? last : sel.to;
  if (from >= to) throw new EditRefused("These nights have already passed.");
  if (Object.values(change).every((v) => v === undefined)) throw new EditRefused("Choose what to change.");

  const wanted = new Set(sel.villaIds);
  const villas = (await listBoardVillas(db, organizationId)).filter((v) => wanted.has(v.id));
  if (villas.length !== wanted.size) throw new EditRefused("Villa not found.");
  const days = new Set(sel.weekdays ?? []);
  const dates = enumerateStayNights(from, to).filter((d) => days.size === 0 || days.has(((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1));
  if (dates.length * villas.length > MAX_NIGHTS) throw new EditRefused(`That is more than ${MAX_NIGHTS.toLocaleString("en")} nights. Choose fewer villas or a shorter period.`);

  const [pricing, facts, current] = await Promise.all([
    loadVillaPricing(villas, organizationId, from, to),
    loadOccupancyFacts(db, villas.map((v) => v.id), from, to),
    readNights(db, villas.map((v) => v.id), from, to),
  ]);
  const now = new Date();
  const warnings: string[] = [];

  if (change.price) {
    const without = villas.filter((v) => !pricing.get(v.id)!.bundle).map((v) => v.name);
    if (without.length > 0) throw new EditRefused(`No price rules yet: ${short(without)}. Set a base price in Pricing first.`);
    const currencies = [...new Set(villas.map((v) => pricing.get(v.id)!.bundle!.ruleSet.currency))];
    if ("set" in change.price && currencies.length > 1) {
      throw new EditRefused(`These villas are priced in different currencies (${currencies.join(", ")}). Change them separately, or by percent.`);
    }
    if (villas.some((v) => pricing.get(v.id)!.bundle!.channels.some((r) => r.status === "active"))) {
      warnings.push("A price typed for a night is used on every channel as it is: channel markups are not added to it.");
    }
  }

  const items: NightItem[] = [];
  const rows: NightsPreview["rows"] = [];
  let taken = 0;
  let clampedNights = 0;
  let stillClosed = 0;
  for (const v of villas) {
    const { bundle, settings } = pricing.get(v.id)!;
    const currency = bundle?.ruleSet.currency ?? "USD";
    const priced = bundle ? new Map(channelNights({ from, to, today, channelKey: "direct", bundle, settings }).map((n) => [n.date, n])) : null;
    const busy = new Set(villaNights(facts.get(v.id)!, from, to, { now }).flatMap((n) => (n.available || n.reason === "turnover" ? [] : [n.date])));
    const mine: NightItem[] = [];
    for (const d of dates) {
      const before = current.get(`${v.id}:${d}`) ?? null;
      const after: NightState = before ? { ...before } : { p: null, c: currency, m: null, x: false, a: false, z: false };
      if (change.price === null) after.p = null;
      else if (change.price) {
        const base = priced!.get(d)!.priceMinor;
        const next = "set" in change.price ? BigInt(change.price.set) : base === null ? null : percentOf(base, change.price.percent, currency);
        if (next !== null) {
          after.p = String(next);
          after.c = currency;
          const { minRateMinor: lo, maxRateMinor: hi } = bundle!.ruleSet;
          if ((lo !== null && next < lo) || (hi !== null && next > hi)) clampedNights++;
        }
      }
      if (change.minStay !== undefined) after.m = change.minStay;
      if (change.closed !== undefined) after.x = change.closed;
      if (change.closedToArrival !== undefined) after.a = change.closedToArrival;
      if (change.closedToDeparture !== undefined) after.z = change.closedToDeparture;
      if (change.closed === false && !before?.x && priced?.get(d)?.closed) stillClosed++;
      const next = isEmpty(after) ? null : after;
      if (same(before, next)) continue;
      mine.push({ v: v.id, d, b: before, a: next });
      if (busy.has(d)) taken++;
    }
    items.push(...mine);
    if (mine.length > 0) {
      const old = mine.map((i) => priced?.get(i.d)?.priceMinor ?? null);
      const typed = mine.map((i) => (i.a?.p ? BigInt(i.a.p) : null));
      rows.push({
        villaId: v.id,
        name: v.name,
        changed: mine.length,
        before: priced ? span(old, currency) : "No price",
        after: change.price ? span(typed, currency) : change.price === null ? "By the price rules" : "",
      });
    }
  }
  if (clampedNights > 0) warnings.push(`${count(clampedNights, "night")} would be outside the lowest or highest price in your rules. Guests will see the limit, not the typed price.`);
  if (stillClosed > 0) warnings.push(`${count(stillClosed, "night")} stay closed because of a price rule. Change the rule in Pricing to open them.`);

  return {
    items,
    summary: describeChange(change, villas.length, items.length),
    preview: {
      villas: villas.length,
      nights: dates.length * villas.length,
      changed: items.length,
      taken,
      sentToPlatforms: villas.filter((v) => v.liveOn.length > 0 && items.some((i) => i.v === v.id)).length,
      rows,
      warnings,
      fingerprint: createHash("sha256").update(JSON.stringify(items)).digest("hex").slice(0, 32),
    },
  };
}

const isEmpty = (s: NightState) => s.p === null && s.m === null && !s.x && !s.a && !s.z;
/** The currency matters only next to a price. */
export function same(a: NightState | null, b: NightState | null): boolean {
  if (!a || !b) return a === b;
  return a.p === b.p && (a.p === null || a.c === b.c) && a.m === b.m && a.x === b.x && a.a === b.a && a.z === b.z;
}

/** Whole units of money; thousands for rupiah. */
function percentOf(base: bigint, percent: number, currency: string): bigint {
  const step = currency === "IDR" ? 100_000 : 100;
  const next = Math.round((Number(base) * (100 + percent)) / 100 / step) * step;
  return BigInt(Math.max(step, next));
}

function span(values: Array<bigint | null>, currency: string): string {
  const known = values.filter((v) => v !== null);
  if (known.length === 0) return "No price";
  const lo = known.reduce((a, b) => (b < a ? b : a));
  const hi = known.reduce((a, b) => (b > a ? b : a));
  return lo === hi ? formatMoneyMinor(lo, currency) : `${formatMoneyMinor(lo, currency)} to ${formatMoneyMinor(hi, currency)}`;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const short = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

function describeChange(c: NightChange, villas: number, nights: number): string {
  const what = [
    c.price === null ? "typed prices removed" : c.price ? ("set" in c.price ? "price set" : `price ${c.price.percent > 0 ? "+" : ""}${c.price.percent}%`) : null,
    c.minStay === null ? "minimum stay by the rules" : c.minStay !== undefined ? `minimum stay ${count(c.minStay, "night")}` : null,
    c.closed === undefined ? null : c.closed ? "closed for sale" : "opened for sale",
    c.closedToArrival === undefined ? null : c.closedToArrival ? "arrivals closed" : "arrivals opened",
    c.closedToDeparture === undefined ? null : c.closedToDeparture ? "departures closed" : "departures opened",
  ].filter(Boolean);
  const text = what.join(", ");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}: ${count(villas, "villa")}, ${count(nights, "night")}`;
}

export async function readNights(db: DbExecutor | DB, villaIds: string[], from: string, to: string): Promise<Map<string, NightState>> {
  const rows = await db
    .select()
    .from(villaRateOverrides)
    .where(and(inArray(villaRateOverrides.villaId, villaIds), sql`${villaRateOverrides.stayDate} >= ${from}::date`, sql`${villaRateOverrides.stayDate} < ${to}::date`));
  return new Map(
    rows.map((r) => [
      `${r.villaId}:${r.stayDate}`,
      { p: r.nightlyRateMinor === null ? null : String(r.nightlyRateMinor), c: r.currency, m: r.minStay, x: r.closed, a: r.closedToArrival, z: r.closedToDeparture },
    ]),
  );
}

/** One change of these villas' prices at a time. Not the occupancy lock: bookings go on. */
export async function lockPrices(tx: DbExecutor, villaIds: string[]): Promise<void> {
  const ids = JSON.stringify([...new Set(villaIds)].sort());
  await tx.execute(sql`
    select pg_advisory_xact_lock(hashtextextended('villa-prices:' || x.id, 0))
      from (select id from jsonb_array_elements_text(${ids}::text::jsonb) as t(id) order by id) x`);
}

/** The villas must already belong to the company. */
export async function writeNights(
  tx: DbExecutor,
  organizationId: string,
  userId: string | null,
  rows: Array<{ v: string; d: string; to: NightState | null }>,
): Promise<void> {
  const gone = rows.filter((r) => !r.to).map(({ v, d }) => ({ v, d }));
  const kept = rows.filter((r) => r.to).map(({ v, d, to }) => ({ v, d, ...to! }));
  if (gone.length > 0) {
    await tx.execute(sql`
      delete from villa_rate_overrides o using jsonb_to_recordset(${JSON.stringify(gone)}::text::jsonb) as x(v uuid, d date)
       where o.villa_id = x.v and o.stay_date = x.d`);
  }
  if (kept.length > 0) {
    await tx.execute(sql`
      insert into villa_rate_overrides
        (organization_id, villa_id, stay_date, nightly_rate_minor, currency, min_stay, closed, closed_to_arrival, closed_to_departure, created_by)
      select ${organizationId}::uuid, x.v, x.d, x.p, x.c, x.m, x.x, x.a, x.z, ${userId}::uuid
        from jsonb_to_recordset(${JSON.stringify(kept)}::text::jsonb) as x(v uuid, d date, p bigint, c text, m int, x boolean, a boolean, z boolean)
      on conflict (villa_id, stay_date) do update
        set organization_id = excluded.organization_id, nightly_rate_minor = excluded.nightly_rate_minor, currency = excluded.currency,
            min_stay = excluded.min_stay, closed = excluded.closed, closed_to_arrival = excluded.closed_to_arrival,
            closed_to_departure = excluded.closed_to_departure, updated_at = now()`);
  }
}
