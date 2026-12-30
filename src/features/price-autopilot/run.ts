import "server-only";

import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { pricingAutopilotLog, pricingAutopilots, pricingScenarios, villaPriceMoves, type PriceMove } from "@/lib/db/schema/price-autopilot";
import type { DbExecutor } from "@/features/availability/occupancy";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { lockPrices } from "@/features/calendar/nights";
import type { JobOutcome, JobRunHandle } from "@/features/jobs/runner";
import { loadPriceFacts, type VillaFacts } from "./facts";
import { decideNight, type Move, type MoveReason, type Scenario } from "./scenario";

/**
 * The minute-by-minute price control. Looks at every free night of the next half
 * year, asks the scenarios, and writes only what changed. A changed night goes to
 * the booking platforms through the usual queue (trigger in migration 0270).
 *
 * Left alone: nights with a price typed by hand, and nights already taken, whose
 * move stays as it was when the guest booked.
 */

export interface RunResult {
  mode: "off" | "suggest" | "auto";
  changed: number;
  note: string;
}

interface Row extends Move {
  villa: string;
  date: string;
  state: "live" | "idea";
  rule: string;
  price: string;
  currency: string;
  day: string;
  dayStart: number;
}

export async function listScenarios(db: DB | DbExecutor, organizationId: string) {
  return db
    .select()
    .from(pricingScenarios)
    .where(and(eq(pricingScenarios.organizationId, organizationId), isNull(pricingScenarios.archivedAt)))
    .orderBy(asc(pricingScenarios.createdAt), asc(pricingScenarios.id));
}

/** In suggest mode nothing is sold at these prices, so the daily step does not matter. */
const NO_DAILY = 1000;

/** What to write for one villa, given what is there now. */
export function planVilla(
  facts: Pick<VillaFacts, "villa" | "currency" | "free" | "taken" | "priceWith">,
  scenarios: Scenario[],
  limits: { maxChange: number; maxDaily: number },
  mode: "suggest" | "auto",
  today: string,
  before: ReadonlyMap<string, Pick<PriceMove, "state" | "percent" | "minStay" | "reasons" | "held" | "ruleMinor" | "priceMinor" | "currency" | "day" | "dayStart">>,
): { write: Row[]; gone: string[] } {
  const state = mode === "auto" ? "live" : "idea";
  const mine = scenarios.filter((s) => s.villaIds === null || s.villaIds.includes(facts.villa.id));
  const wanted = new Map<string, Row>();
  for (const n of facts.free) {
    const prev = before.get(n.date);
    const live = prev?.state === "live" ? prev : null;
    const dayStart = mode === "suggest" || !live ? 0 : live.day === today ? live.dayStart : live.percent;
    const move = decideNight(n, mine, mode === "auto" ? limits : { ...limits, maxDaily: NO_DAILY }, dayStart);
    // A night back at the price by the rules still has to remember where its day began.
    if (move.percent === 0 && move.minStay === null && dayStart === 0) continue;
    wanted.set(n.date, { ...move, villa: facts.villa.id, date: n.date, state, rule: String(n.ruleMinor), price: "", currency: facts.currency, day: today, dayStart });
  }
  if (wanted.size > 0) {
    const prices = facts.priceWith(wanted);
    for (const r of wanted.values()) r.price = String(prices.get(r.date) ?? 0n);
  }
  const write = [...wanted.values()].filter((r) => {
    const p = before.get(r.date);
    return !(
      p &&
      p.state === r.state &&
      p.percent === r.percent &&
      p.minStay === r.minStay &&
      p.held === r.held &&
      String(p.ruleMinor) === r.rule &&
      String(p.priceMinor) === r.price &&
      p.currency === r.currency &&
      sameReasons(p.reasons, r.reasons)
    );
  });
  const gone = [...before.keys()].filter((d) => !wanted.has(d) && !facts.taken.has(d));
  return { write, gone };
}

const sameReasons = (a: MoveReason[], b: MoveReason[]) => a.length === b.length && a.every((r, i) => r.id === b[i]!.id && r.name === b[i]!.name && r.percent === b[i]!.percent);

/** One pass for one company. Safe to call at any time. */
export async function runAutopilot(organizationId: string, now = new Date()): Promise<RunResult> {
  const db = getDb();
  if (!db) return { mode: "off", changed: 0, note: "Database is not configured." };
  const [settings] = await db.select().from(pricingAutopilots).where(eq(pricingAutopilots.organizationId, organizationId));
  if (!settings || settings.mode === "off") return { mode: "off", changed: 0, note: "Off." };
  const facts = await loadPriceFacts(db, organizationId, now);
  const { today } = facts;
  const guarded = facts.villas.map((v) => (settings.mode === "auto" && !v.hasFloor ? { ...v, free: [] } : v));
  const noFloor = settings.mode === "auto" ? facts.villas.filter((v) => !v.hasFloor).map((v) => v.villa.name) : [];

  const done = await db.transaction(async (tx) => {
    await lockPrices(tx, facts.villas.map((v) => v.villa.id));
    // Switched off or edited while the nights were being read: the next pass decides.
    const [still] = await tx.select().from(pricingAutopilots).where(eq(pricingAutopilots.organizationId, organizationId)).for("share");
    if (!still || still.mode !== settings.mode || still.maxChange !== settings.maxChange || still.maxDaily !== settings.maxDaily) return null;
    const scenarios = (await listScenarios(tx, organizationId)).filter((s) => s.isOn);
    const current = await tx.select().from(villaPriceMoves).where(and(eq(villaPriceMoves.organizationId, organizationId), gte(villaPriceMoves.stayDate, today)));

    const write: Row[] = [];
    const gone: { v: string; d: string }[] = [];
    const moved: { v: string; d: string; a: number; b: number }[] = [];
    const known = new Set<string>();
    for (const v of guarded) {
      known.add(v.villa.id);
      const before = new Map(current.filter((m) => m.villaId === v.villa.id).map((m) => [m.stayDate, m]));
      const was = (d: string) => (before.get(d)?.state === "live" ? before.get(d)!.percent : 0);
      const plan = planVilla(v, scenarios, still, settings.mode as "suggest" | "auto", today, before);
      write.push(...plan.write);
      gone.push(...plan.gone.map((d) => ({ v: v.villa.id, d })));
      if (settings.mode === "auto") {
        for (const r of plan.write) if (r.percent !== was(r.date)) moved.push({ v: r.villa, d: r.date, a: was(r.date), b: r.percent });
        for (const d of plan.gone) if (was(d) !== 0) moved.push({ v: v.villa.id, d, a: was(d), b: 0 });
      }
    }
    // Villas no longer rented or priced.
    gone.push(...current.filter((m) => !known.has(m.villaId)).map((m) => ({ v: m.villaId, d: m.stayDate })));

    if (gone.length > 0) {
      await tx.execute(sql`
        delete from villa_price_moves m using jsonb_to_recordset(${JSON.stringify(gone)}::text::jsonb) as x(v uuid, d date)
         where m.villa_id = x.v and m.stay_date = x.d and m.organization_id = ${organizationId}::uuid`);
    }
    if (write.length > 0) {
      await tx.execute(sql`
        insert into villa_price_moves as m
          (villa_id, stay_date, organization_id, state, percent, min_stay, reasons, held, rule_minor, price_minor, currency, day, day_start, since_at, updated_at)
        select x.villa, x.date, ${organizationId}::uuid, x.state, x.percent, x."minStay", x.reasons, x.held, x.rule, x.price, x.currency, x.day, x."dayStart", ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz
          from jsonb_to_recordset(${JSON.stringify(write)}::text::jsonb)
            as x(villa uuid, date date, state text, percent smallint, "minStay" smallint, reasons jsonb, held text, rule bigint, price bigint, currency text, day date, "dayStart" smallint)
        on conflict (villa_id, stay_date) do update
          set state = excluded.state, percent = excluded.percent, min_stay = excluded.min_stay, reasons = excluded.reasons, held = excluded.held,
              rule_minor = excluded.rule_minor, price_minor = excluded.price_minor, currency = excluded.currency, day = excluded.day, day_start = excluded.day_start,
              since_at = case when m.state = excluded.state and m.percent = excluded.percent then m.since_at else excluded.since_at end,
              updated_at = excluded.updated_at`);
    }
    if (moved.length > 0) {
      await tx.insert(pricingAutopilotLog).values({ organizationId, kind: "nights", summary: movedText(moved), items: moved.slice(0, 1000), createdAt: now });
    }
    return { changed: settings.mode === "auto" ? moved.length : write.length + gone.length };
  });
  if (!done) return { mode: settings.mode, changed: 0, note: "Settings changed meanwhile." };

  const note = [
    noFloor.length > 0 ? `No lowest price, left alone: ${noFloor.join(", ")}.` : null,
    facts.withoutRules.length > 0 ? `No price rules: ${facts.withoutRules.join(", ")}.` : null,
  ].filter(Boolean).join(" ");
  await db.update(pricingAutopilots).set({ lastRunAt: now, lastRunNote: note || null }).where(eq(pricingAutopilots.organizationId, organizationId));
  // Once a day, on the first pass: what is too old to tell anything.
  if (!settings.lastRunAt || baliDate(settings.lastRunAt) !== today) {
    await db.delete(villaPriceMoves).where(and(eq(villaPriceMoves.organizationId, organizationId), lt(villaPriceMoves.stayDate, addDaysIso(today, -400))));
    await db.delete(pricingAutopilotLog).where(and(eq(pricingAutopilotLog.organizationId, organizationId), lt(pricingAutopilotLog.createdAt, new Date(now.getTime() - 180 * 86_400_000))));
  }
  return { mode: settings.mode, changed: done.changed, note };
}

export function movedText(moved: { a: number; b: number }[]): string {
  const up = moved.filter((m) => m.b > m.a).length;
  const down = moved.length - up;
  const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
  return up > 0 && down > 0 ? `${nights(up)} raised, ${down} lowered` : up > 0 ? `${nights(up)} raised` : `${nights(down)} lowered`;
}

/** Stops changing prices at once: every night goes back to the price by the rules. */
export async function releasePrices(tx: DbExecutor, organizationId: string): Promise<void> {
  const mine = eq(villaPriceMoves.organizationId, organizationId);
  await tx.delete(villaPriceMoves).where(and(mine, eq(villaPriceMoves.state, "idea")));
  await tx.update(villaPriceMoves).set({ state: "kept", updatedAt: new Date() }).where(and(mine, eq(villaPriceMoves.state, "live")));
}

/** Companies that have the autopilot switched on. */
export async function autopilotOrganizations(): Promise<Set<string>> {
  const db = getDb();
  if (!db) return new Set();
  const rows = await db.select({ id: pricingAutopilots.organizationId }).from(pricingAutopilots).where(sql`${pricingAutopilots.mode} <> 'off'`);
  return new Set(rows.map((r) => r.id));
}

export async function runAutopilotJob(_handle: JobRunHandle, organizationId: string): Promise<JobOutcome> {
  const r = await runAutopilot(organizationId);
  return { status: "success", summary: r.mode === "off" ? "Off." : `${r.changed} nights changed. ${r.note}`.trim(), metrics: { nightsChanged: r.changed } };
}
