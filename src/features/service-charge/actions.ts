"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { rowsOf, requireDb } from "@/lib/db/client";
import { expenseLines } from "@/lib/db/schema/finance";
import { utilityAccounts, utilityReadings } from "@/lib/db/schema/maintenance-intelligence";
import { staff } from "@/lib/db/schema/payroll";
import {
  serviceChargeBillLines, serviceChargeBills, serviceChargeCorrections, serviceChargeItems, serviceChargePrices, serviceChargeRunExpenses, serviceChargeRuns, serviceChargeSettings, serviceChargeVillas, villaLaundry,
} from "@/lib/db/schema/service-charge";
import { recordAuditEvent } from "@/features/audit/services";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { bearerColumns } from "@/features/expenses/expense-types";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { findLockingPeriod } from "@/features/finance/validation";
import { parseAmount } from "@/features/payout-matching/pure";
import { baliDate } from "@/lib/stay-dates";
import { CHARGE, SERVES, SPLIT, UTILITY_KEYS, type ItemCharge, type Serves, type Split } from "./kinds";
import { monthEnd } from "./norm-pure";
import { complexOf, draftOf, itemsOf, metersOf, runOf, settingsOf, staffElsewhere, statementsOf, villasOf, type Reader } from "./queries";
import { usedCost } from "./bill-pure";

type Outcome = { ok: true } | { ok: false; error: string };
const no = (error: string): Outcome => ({ ok: false, error });
const OK: Outcome = { ok: true };

const uuid = z.string().uuid("Choose from the list.");
const monthText = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.");
const dayText = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/, "Choose a date.");
const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as [T, ...T[]];
const text = (max: number) => z.string().trim().max(max);
/** "1,250,000" to minor units; an empty field is null. */
const sum = z.string().trim().max(40).transform((v, ctx) => {
  if (!v) return null;
  const minor = parseAmount(v);
  if (minor === null || minor > 10n ** 15n || minor < -(10n ** 15n)) {
    ctx.addIssue({ code: "custom", message: "Check the amount." });
    return z.NEVER;
  }
  return minor;
});
const above = (minor: bigint | null) => minor !== null && minor > 0n;
const decimal = (max: number, message: string) =>
  z.string().trim().transform((v, ctx) => {
    if (!v) return null;
    const n = /^\d+([.,]\d+)?$/.test(v) ? Number(v.replace(",", ".")) : NaN;
    if (!Number.isFinite(n) || n > max) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    return n;
  });

interface Who {
  tx: Reader;
  organizationId: string;
  by: string | null;
}

/** Checks the role and the input, then runs `fn` with the complex locked, so two people cannot bill one month twice. */
async function act<S extends z.ZodType<{ projectId: string }>>(permission: string, schema: S, input: unknown, fn: (v: z.output<S>, who: Who) => Promise<Outcome>): Promise<Outcome> {
  try {
    const ctx = await requirePermission(permission);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return no(parsed.error.issues[0]?.message ?? "Check the values.");
    const organizationId = await requireOrgId();
    const v = parsed.data as z.output<S>;
    const out = await requireDb().transaction(async (tx) => {
      if (!(await complexOf(tx, organizationId, v.projectId))) return no("This complex was not found.");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"service-charge:" + v.projectId}, 0))`);
      return fn(v, { tx, organizationId, by: ctx.appUser?.id ?? null });
    });
    revalidatePath("/dashboard/finance", "layout");
    revalidatePath("/dashboard/utilities", "layout");
    revalidatePath("/owner", "layout");
    return out;
  } catch (err) {
    if (err instanceof AuthorizationError) return no("Your role does not allow this.");
    throw err;
  }
}

const inComplex = z.object({ projectId: uuid });

async function villaIn(tx: Reader, projectId: string, villaId: string): Promise<boolean> {
  const rows = rowsOf<{ id: string }>((await tx.execute(sql`select id::text as id from villas where id = ${villaId}::uuid and project_id = ${projectId}::uuid`)) as never);
  return rows.length > 0;
}
async function monthIssued(who: Who, projectId: string, month: string): Promise<string | null> {
  return (await runOf(who.tx, who.organizationId, projectId, month)) ? `The bills for ${monthName(month)} are issued. Cancel them first to change what they are made of.` : null;
}
const audit = (who: Who, action: string, entityType: string, entityId: string, after: Record<string, unknown>) =>
  recordAuditEvent({ organizationId: who.organizationId, actorUserId: who.by, action, entityType, entityId, after }, { tx: who.tx as never });

// Settings ---------------------------------------------------------------------

/** Starts with what every complex has; air conditioners and mosquitoes wait for a decision. */
export async function setUpServiceChargeAction(projectId: string): Promise<Outcome> {
  return act("finance.write", inComplex, { projectId }, async (v, who) => {
    const [made] = await who.tx.insert(serviceChargeSettings).values({ projectId: v.projectId, organizationId: who.organizationId, updatedBy: who.by }).onConflictDoNothing().returning({ id: serviceChargeSettings.projectId });
    if (!made) return OK;
    const base = { organizationId: who.organizationId, projectId: v.projectId, createdBy: who.by };
    await who.tx.insert(serviceChargeItems).values([
      { ...base, name: "Electricity of common areas", source: "meter", meterUtility: "electricity", meterServes: "common", sort: 20 },
      { ...base, name: "Water of common areas", source: "meter", meterUtility: "water", meterServes: "common", sort: 21 },
      { ...base, name: "Electricity of the office", source: "meter", meterUtility: "electricity", meterServes: "office", sort: 22 },
      { ...base, name: "Repairs of common areas", source: "costs", expenseTypes: ["repair", "maintenance", "renovation"], sort: 30 },
      { ...base, name: "Materials and supplies for common areas", source: "costs", sort: 31 },
      { ...base, name: "Air conditioner service", source: "per_ac", charge: "off", sort: 40 },
      { ...base, name: "Mosquito treatment", source: "per_villa", charge: "off", sort: 41 },
    ]);
    await audit(who, "service_charge.set_up", "project", v.projectId, {});
    return OK;
  });
}

const rulesSchema = inComplex.extend({
  cleaningsPerWeek: decimal(14, "Cleanings a week: a number up to 14."),
  extraCleaning: sum,
  laundryBy: z.enum(["own", "supplier"]),
  laundryName: text(80),
  laundryKg: sum,
});
export async function saveRulesAction(input: z.input<typeof rulesSchema>): Promise<Outcome> {
  return act("finance.write", rulesSchema, input, async (v, who) => {
    if (v.cleaningsPerWeek === null) return no("Enter how many cleanings a week are included.");
    if ((v.extraCleaning !== null && v.extraCleaning < 0n) || (v.laundryKg !== null && v.laundryKg <= 0n)) return no("A price cannot be below zero.");
    const set = { cleaningsPerWeek: String(v.cleaningsPerWeek), extraCleaningMinor: v.extraCleaning, laundryBy: v.laundryBy, laundryName: v.laundryName || null, laundryKgMinor: v.laundryKg, updatedBy: who.by, updatedAt: new Date() };
    await who.tx.update(serviceChargeSettings).set(set).where(and(eq(serviceChargeSettings.projectId, v.projectId), eq(serviceChargeSettings.organizationId, who.organizationId)));
    await audit(who, "service_charge.rules", "project", v.projectId, { ...set, updatedAt: undefined });
    return OK;
  });
}

const priceSchema = inComplex.extend({ utility: z.enum(UTILITY_KEYS), price: sum, fromMonth: monthText });
export async function savePriceAction(input: z.input<typeof priceSchema>): Promise<Outcome> {
  return act("finance.write", priceSchema, input, async (v, who) => {
    if (!above(v.price)) return no("Enter the price of one unit.");
    const row = { projectId: v.projectId, organizationId: who.organizationId, utility: v.utility, fromMonth: `${v.fromMonth}-01`, priceMinor: v.price!, createdBy: who.by };
    await who.tx.insert(serviceChargePrices).values(row).onConflictDoUpdate({ target: [serviceChargePrices.projectId, serviceChargePrices.utility, serviceChargePrices.fromMonth], set: { priceMinor: v.price!, createdBy: who.by } });
    await audit(who, "service_charge.price", "project", v.projectId, { utility: v.utility, priceMinor: v.price, fromMonth: v.fromMonth });
    return OK;
  });
}

const staffSchema = inComplex.extend({ staffIds: z.array(uuid).min(1, "Choose at least one person.").max(100), sharePercent: decimal(100, "The share is a percent up to 100."), split: z.enum(keys(SPLIT)) });
export async function addStaffItemsAction(input: z.input<typeof staffSchema>): Promise<Outcome> {
  return act("finance.write", staffSchema, input, async (v, who) => {
    if (!v.sharePercent) return no("Enter what part of the salary this complex pays.");
    const people = await who.tx.select({ id: staff.id, name: staff.fullName, role: staff.roleLabel }).from(staff).where(eq(staff.organizationId, who.organizationId));
    const elsewhere = await staffElsewhere(who.tx, who.organizationId, v.projectId);
    const names = new Set((await itemsOf(who.tx, who.organizationId, v.projectId)).map((i) => i.name));
    for (const id of new Set(v.staffIds)) {
      const p = people.find((x) => x.id === id);
      if (!p) return no("This person is not in the payroll.");
      if ((elsewhere[id] ?? 0) + v.sharePercent > 100.0005) return no(`${p.name}: other complexes already pay ${elsewhere[id]}% of this salary. Together it cannot be over 100%.`);
      // The owner reads this name next to the salary, so it is the job and not the person.
      const role = p.role.slice(0, 110);
      let name = role;
      for (let n = 2; names.has(name); n++) name = `${role} ${n}`;
      names.add(name);
      await who.tx
        .insert(serviceChargeItems)
        .values({ organizationId: who.organizationId, projectId: v.projectId, name, source: "staff", staffId: id, sharePercent: String(v.sharePercent), split: v.split, sort: 10, createdBy: who.by })
        .onConflictDoNothing();
    }
    await audit(who, "service_charge.staff", "project", v.projectId, { staffIds: v.staffIds, sharePercent: v.sharePercent });
    return OK;
  });
}

const itemSchema = inComplex.extend({
  /** Empty = a new item. */
  id: z.union([uuid, z.literal("")]),
  name: text(120).min(1, "Give the item a name."),
  source: z.enum(["staff", "costs", "meter", "fixed", "per_villa", "per_ac"]),
  charge: z.enum(keys(CHARGE)) as z.ZodType<ItemCharge>,
  split: z.enum(keys(SPLIT)) as z.ZodType<Split>,
  sharePercent: decimal(100, "The share is a percent up to 100."),
  amount: sum,
  everyMonths: z.coerce.number().int().min(1).max(24),
  firstMonth: z.union([monthText, z.literal("")]),
  expenseTypes: z.array(z.string().regex(/^[a-z_]{2,40}$/)).max(40),
  extraVillaIds: z.array(uuid).max(500),
  utility: z.enum(UTILITY_KEYS).optional(),
  serves: z.enum(keys(SERVES)).optional() as z.ZodType<Serves | undefined>,
});
export type ItemInput = z.input<typeof itemSchema>;

export async function saveItemAction(input: ItemInput): Promise<Outcome> {
  return act("finance.write", itemSchema, input, async (v, who) => {
    const mine = v.id ? and(eq(serviceChargeItems.id, v.id), eq(serviceChargeItems.projectId, v.projectId), eq(serviceChargeItems.organizationId, who.organizationId), isNull(serviceChargeItems.archivedAt)) : undefined;
    const [old] = mine ? await who.tx.select().from(serviceChargeItems).where(mine) : [undefined];
    if (v.id && !old) return no("This item is no longer there. Reload the page.");
    const source = old?.source ?? v.source;
    if (source === "staff" && !old) return no("Add people from the payroll list.");
    const priced = source === "fixed" || source === "per_villa" || source === "per_ac";
    if (priced && v.charge !== "off" && !above(v.amount)) return no("Enter the price.");
    if (v.amount !== null && v.amount <= 0n) return no("The price must be above zero.");
    if (v.charge === "extra" && source !== "per_villa" && source !== "per_ac") return no("Only a price per villa or per air conditioner can be a paid extra.");
    if (!v.sharePercent) return no("The share must be above zero.");
    if (v.everyMonths > 1 && !v.firstMonth) return no("Choose the first month.");
    if (source === "meter" && !old && (!v.utility || !v.serves)) return no("Choose the meter.");
    if (old?.staffId && v.charge === "included") {
      const elsewhere = (await staffElsewhere(who.tx, who.organizationId, v.projectId))[old.staffId] ?? 0;
      if (elsewhere + v.sharePercent > 100.0005) return no(`Other complexes already pay ${elsewhere}% of this salary. Together it cannot be over 100%.`);
    }
    if (v.extraVillaIds.length > 0) {
      const own = new Set((await villasOf(who.tx, who.organizationId, v.projectId, baliDate().slice(0, 7))).map((x) => x.id));
      if (v.extraVillaIds.some((id) => !own.has(id))) return no("Choose villas of this complex.");
    }
    const set = {
      name: v.name, charge: v.charge, split: v.split, sharePercent: String(v.sharePercent), amountMinor: priced ? v.amount : null,
      everyMonths: priced ? v.everyMonths : 1, firstMonth: priced && v.firstMonth ? `${v.firstMonth}-01` : null,
      expenseTypes: source === "costs" ? v.expenseTypes : [], extraVillaIds: v.charge === "extra" ? v.extraVillaIds : [], updatedAt: new Date(),
    };
    if (old) await who.tx.update(serviceChargeItems).set(set).where(mine);
    else {
      const meter = source === "meter" ? { meterUtility: v.utility!, meterServes: v.serves! } : {};
      const [made] = await who.tx.insert(serviceChargeItems).values({ ...set, ...meter, source, organizationId: who.organizationId, projectId: v.projectId, sort: 50, createdBy: who.by }).onConflictDoNothing().returning({ id: serviceChargeItems.id });
      if (!made) return no("This meter is already in the list.");
    }
    await audit(who, old ? "service_charge.item.update" : "service_charge.item.create", "project", v.projectId, { ...set, source, updatedAt: undefined });
    return OK;
  });
}

const oneSchema = inComplex.extend({ id: uuid });
export async function removeItemAction(input: z.input<typeof oneSchema>): Promise<Outcome> {
  return act("finance.write", oneSchema, input, async (v, who) => {
    await who.tx.update(serviceChargeItems).set({ archivedAt: new Date() }).where(and(eq(serviceChargeItems.id, v.id), eq(serviceChargeItems.projectId, v.projectId), eq(serviceChargeItems.organizationId, who.organizationId)));
    await audit(who, "service_charge.item.remove", "service_charge_item", v.id, {});
    return OK;
  });
}

const datesSchema = inComplex.extend({ villaId: uuid, from: z.union([dayText, z.literal("")]), to: z.union([dayText, z.literal("")]) });
/** From when a villa pays, and until when. */
export async function saveVillaDatesAction(input: z.input<typeof datesSchema>): Promise<Outcome> {
  return act("finance.write", datesSchema, input, async (v, who) => {
    if (!(await villaIn(who.tx, v.projectId, v.villaId))) return no("Choose a villa of this complex.");
    if (v.from && v.to && v.to < v.from) return no("The last day is before the first one.");
    const set = { fromDate: v.from || null, toDate: v.to || null };
    await who.tx.insert(serviceChargeVillas).values({ villaId: v.villaId, organizationId: who.organizationId, ...set }).onConflictDoUpdate({ target: serviceChargeVillas.villaId, set });
    await audit(who, "service_charge.villa", "villa", v.villaId, set);
    return OK;
  });
}

// Meters and laundry -------------------------------------------------------------

const meterSchema = inComplex.extend({ place: z.union([z.enum(keys(SERVES)), uuid]), utility: z.enum(UTILITY_KEYS), number: text(60) });
export async function addMeterAction(input: z.input<typeof meterSchema>): Promise<Outcome> {
  return act("utilities.write", meterSchema, input, async (v, who) => {
    const villaId = v.place in SERVES ? null : v.place;
    if (villaId && !(await villaIn(who.tx, v.projectId, villaId))) return no("Choose a villa of this complex.");
    const [row] = await who.tx.insert(utilityAccounts).values({ organizationId: who.organizationId, projectId: v.projectId, villaId, utilityType: v.utility, accountNumber: v.number || null, currency: "IDR" }).returning({ id: utilityAccounts.id });
    if (!villaId) await who.tx.execute(sql`update utility_accounts set serves = ${v.place} where id = ${row!.id}::uuid`);
    await audit(who, "utilities.account.create", "utility_account", row!.id, { villaId, serves: villaId ? null : v.place, utilityType: v.utility });
    return OK;
  });
}

const readingsSchema = inComplex.extend({ month: monthText, rows: z.array(z.object({ id: uuid, start: z.string().max(20), end: z.string().max(20) })).max(400) });
const readingValue = decimal(1e9, "A reading is a number, such as 1204.5.");

/** Readings at the ends of two months. An empty field changes nothing. */
export async function saveReadingsAction(input: z.input<typeof readingsSchema>): Promise<Outcome> {
  return act("utilities.write", readingsSchema, input, async (v, who) => {
    const today = baliDate();
    if (`${v.month}-01` > today) return no("This month has not started yet.");
    const locked = await monthIssued(who, v.projectId, v.month);
    if (locked) return no(locked);
    const before = addMonths(v.month, -1);
    const meters = new Map((await metersOf(who.tx, who.organizationId, v.projectId, v.month)).map((m) => [m.id, m]));
    const startLocked = await runOf(who.tx, who.organizationId, v.projectId, before);
    const changed: Record<string, unknown>[] = [];
    for (const row of v.rows) {
      const m = meters.get(row.id);
      if (!m) return no("One of the meters is no longer there. Reload the page.");
      const [start, end] = [readingValue.safeParse(row.start), readingValue.safeParse(row.end)];
      if (!start.success || !end.success) return no(`${m.label}: a reading is a number, such as 1204.5.`);
      const first = start.data ?? m.start;
      const last = end.data ?? m.end;
      if (first !== null && last !== null && last < first) return no(`${m.label}: the new reading is lower than the one before. If the meter was replaced, add the new one as another meter.`);
      if (start.data !== null && start.data !== m.start) {
        if (startLocked) return no(`${m.label}: ${monthName(before)} is already billed with ${m.start}. Cancel those bills to change it.`);
        await writeReading(who, m, before, monthEnd(before), start.data);
        changed.push({ meter: m.id, month: before, from: m.start, to: start.data });
      }
      if (end.data !== null && end.data !== m.end) {
        await writeReading(who, m, v.month, monthEnd(v.month) < today ? monthEnd(v.month) : today, end.data);
        changed.push({ meter: m.id, month: v.month, from: m.end, to: end.data });
      }
    }
    if (changed.length > 0) await audit(who, "utilities.readings.month", "project", v.projectId, { month: v.month, changed });
    return OK;
  });
}

/** The last reading of the month is corrected; without one a reading is added on its last day. */
async function writeReading(who: Who, m: { id: string; villaId: string | null }, month: string, date: string, value: number) {
  const updated = rowsOf<{ id: string }>(
    (await who.tx.execute(sql`
      UPDATE utility_readings SET reading_value = ${String(value)}::numeric, recorded_by = ${who.by}::uuid
       WHERE id = (SELECT id FROM utility_readings
                    WHERE utility_account_id = ${m.id}::uuid AND organization_id = ${who.organizationId}::uuid AND reading_type = 'meter' AND reading_value IS NOT NULL
                      AND (reading_at AT TIME ZONE 'Asia/Makassar')::date BETWEEN ${`${month}-01`}::date AND ${monthEnd(month)}::date
                    ORDER BY reading_at DESC, created_at DESC LIMIT 1)
      RETURNING id::text AS id`)) as never,
  );
  if (updated.length > 0) return;
  await who.tx.insert(utilityReadings).values({ organizationId: who.organizationId, utilityAccountId: m.id, villaId: m.villaId, readingType: "meter", readingValue: String(value), readingAt: new Date(`${date}T12:00:00+08:00`), source: "manual", recordedBy: who.by });
}

const laundrySchema = inComplex.extend({ villaId: uuid, date: dayText, kg: decimal(99999, "Enter the weight in kilograms."), inBase: z.enum(["yes", "no"]), amount: sum, receipt: text(80) });
export async function addLaundryAction(input: z.input<typeof laundrySchema>): Promise<Outcome> {
  return act("utilities.write", laundrySchema, input, async (v, who) => {
    if (!(await villaIn(who.tx, v.projectId, v.villaId))) return no("Choose a villa of this complex.");
    if (v.date > baliDate()) return no("The date is in the future.");
    if (!v.kg) return no("Enter the weight in kilograms.");
    const locked = await monthIssued(who, v.projectId, v.date.slice(0, 7));
    if (locked) return no(locked);
    const settings = await settingsOf(who.tx, who.organizationId, v.projectId);
    if (!settings) return no("Set up the service charge of this complex first.");
    if (v.amount !== null && v.amount <= 0n) return no("The amount must be above zero.");
    if (v.amount === null && !settings.laundryKgMinor) return no("Set the price of a kilogram in the settings, or enter the amount of the receipt.");
    const kg = Math.round(v.kg * 100) / 100;
    const amountMinor = v.amount ?? usedCost(kg, settings.laundryKgMinor!);
    const priceMinor = v.amount === null ? settings.laundryKgMinor! : BigInt(Math.max(1, Math.round(Number(v.amount) / kg)));
    const [row] = await who.tx
      .insert(villaLaundry)
      .values({ organizationId: who.organizationId, villaId: v.villaId, washedOn: v.date, kg: String(kg), inBase: v.inBase === "yes", priceMinor, amountMinor, currency: settings.currency, receipt: v.receipt || null, createdBy: who.by })
      .returning({ id: villaLaundry.id });
    await audit(who, "service_charge.laundry.add", "villa_laundry", row!.id, { villaId: v.villaId, kg, amountMinor });
    return OK;
  });
}

export async function removeLaundryAction(input: z.input<typeof oneSchema>): Promise<Outcome> {
  return act("utilities.write", oneSchema, input, async (v, who) => {
    const [row] = await who.tx.select().from(villaLaundry).where(and(eq(villaLaundry.id, v.id), eq(villaLaundry.organizationId, who.organizationId), isNull(villaLaundry.voidedAt)));
    if (!row || !(await villaIn(who.tx, v.projectId, row.villaId))) return no("This entry is no longer there.");
    const locked = await monthIssued(who, v.projectId, row.washedOn.slice(0, 7));
    if (locked) return no(locked);
    await who.tx.update(villaLaundry).set({ voidedAt: new Date() }).where(eq(villaLaundry.id, v.id));
    await audit(who, "service_charge.laundry.remove", "villa_laundry", v.id, {});
    return OK;
  });
}

// One villa ------------------------------------------------------------------------

const chargeSchema = inComplex.extend({ villaId: uuid, kind: z.enum(["damage", "repair", "extra_service", "linen_replacement"]), date: dayText, what: text(300).min(3, "Write what it is for."), amount: sum });
/** Damage, a repair or a service for one villa: an ordinary expense that its owner pays. */
export async function chargeVillaAction(input: z.input<typeof chargeSchema>): Promise<Outcome> {
  return act("finance.write", chargeSchema, input, async (v, who) => {
    if (!(await villaIn(who.tx, v.projectId, v.villaId))) return no("Choose a villa of this complex.");
    if (!above(v.amount)) return no("Enter the amount.");
    if (v.date > baliDate()) return no("The date is in the future.");
    const locked = await findLockingPeriod(who.tx as never, v.date, who.organizationId);
    if (locked) return no(`${locked.label} is closed. Choose a later date.`);
    const [row] = await who.tx
      .insert(expenseLines)
      .values({ villaId: v.villaId, projectId: v.projectId, expenseType: v.kind, description: v.what, amountMinor: v.amount!, currency: "IDR", expenseDate: v.date, ...bearerColumns("owner"), createdBy: who.by })
      .returning({ id: expenseLines.id });
    await audit(who, "finance.expense.create", "expense_line", row!.id, { villaId: v.villaId, kind: v.kind, amountMinor: v.amount, from: "service_charge" });
    return OK;
  });
}

const correctionSchema = inComplex.extend({ villaId: uuid, month: monthText, name: text(160).min(3, "Write what the correction is for."), sign: z.enum(["more", "less"]), amount: sum });
export async function addCorrectionAction(input: z.input<typeof correctionSchema>): Promise<Outcome> {
  return act("finance.write", correctionSchema, input, async (v, who) => {
    if (!(await villaIn(who.tx, v.projectId, v.villaId))) return no("Choose a villa of this complex.");
    if (!above(v.amount)) return no("Enter the amount.");
    const locked = await monthIssued(who, v.projectId, v.month);
    if (locked) return no(locked);
    const settings = await settingsOf(who.tx, who.organizationId, v.projectId);
    if (!settings) return no("Set up the service charge of this complex first.");
    const [row] = await who.tx
      .insert(serviceChargeCorrections)
      .values({ organizationId: who.organizationId, villaId: v.villaId, month: `${v.month}-01`, name: v.name, amountMinor: v.sign === "more" ? v.amount! : -v.amount!, currency: settings.currency, createdBy: who.by })
      .returning({ id: serviceChargeCorrections.id });
    await audit(who, "service_charge.correction.add", "service_charge_correction", row!.id, { villaId: v.villaId, month: v.month, amountMinor: v.amount, sign: v.sign });
    return OK;
  });
}
export async function removeCorrectionAction(input: z.input<typeof oneSchema>): Promise<Outcome> {
  return act("finance.write", oneSchema, input, async (v, who) => {
    const mine = and(eq(serviceChargeCorrections.id, v.id), eq(serviceChargeCorrections.organizationId, who.organizationId), isNull(serviceChargeCorrections.voidedAt));
    const [row] = await who.tx.select().from(serviceChargeCorrections).where(mine);
    if (!row || !(await villaIn(who.tx, v.projectId, row.villaId))) return no("This correction is no longer there.");
    const locked = await monthIssued(who, v.projectId, row.month.slice(0, 7));
    if (locked) return no(locked);
    await who.tx.update(serviceChargeCorrections).set({ voidedAt: new Date() }).where(mine);
    await audit(who, "service_charge.correction.remove", "service_charge_correction", v.id, {});
    return OK;
  });
}

// Issue and cancel -----------------------------------------------------------------

const issueSchema = inComplex.extend({ month: monthText, seenTotal: z.string().regex(/^-?\d{1,18}$/) });

/** Fixes the bills of the month. They go into the owner statements made after this. */
export async function issueBillsAction(input: z.input<typeof issueSchema>): Promise<Outcome> {
  return act("finance.issue_statement", issueSchema, input, async (v, who) => {
    if (baliDate() <= monthEnd(v.month)) return no(`${monthName(v.month)} is not over yet.`);
    if (await runOf(who.tx, who.organizationId, v.projectId, v.month)) return no("The bills for this month are already issued.");
    const { final } = await statementsOf(who.tx, who.organizationId, v.projectId, v.month);
    if (final.length > 0) return no(`Owner statements for ${final.join(", ")} are already approved or sent, without this charge. Void them first, then issue the bills and make the statements again.`);
    const closed = await findLockingPeriod(who.tx as never, `${v.month}-01`, who.organizationId);
    if (closed) return no(`${closed.label} is closed for statements.`);
    const draft = await draftOf(who.tx, who.organizationId, v.projectId, v.month);
    if (!draft) return no("Set up the service charge of this complex first.");
    const { result, settings } = draft;
    const stop = result.problems.find((p) => p.level === "stop");
    if (stop) return no(stop.text);
    if (result.totalMinor.toString() !== v.seenTotal) return no("The figures changed while you were looking. Check them again, then issue.");

    const [run] = await who.tx.insert(serviceChargeRuns).values({ organizationId: who.organizationId, projectId: v.projectId, month: `${v.month}-01`, currency: settings.currency, totalMinor: result.totalMinor, issuedBy: who.by }).returning({ id: serviceChargeRuns.id });
    for (const b of result.bills) {
      const [bill] = await who.tx
        .insert(serviceChargeBills)
        .values({
          organizationId: who.organizationId, runId: run!.id, villaId: b.villaId, areaSqm: b.areaSqm === null ? null : String(b.areaSqm), areaPercent: b.areaPercent === null ? null : String(b.areaPercent),
          cleaningsIncluded: b.cleaningsIncluded, cleaningsDone: b.cleaningsDone, serviceMinor: b.serviceMinor, utilitiesMinor: b.utilitiesMinor, extrasMinor: b.extrasMinor,
        })
        .returning({ id: serviceChargeBills.id });
      if (b.lines.length > 0) await who.tx.insert(serviceChargeBillLines).values(b.lines.map((l, sort) => ({ ...l, billId: bill!.id, sort })));
    }
    if (result.covered.length > 0) await who.tx.insert(serviceChargeRunExpenses).values(result.covered.map((c) => ({ runId: run!.id, expenseLineId: c.expenseId, chargedMinor: c.chargedMinor })));
    await audit(who, "service_charge.issue", "service_charge_run", run!.id, { month: v.month, totalMinor: result.totalMinor, villas: result.bills.length });
    return OK;
  });
}

const cancelSchema = inComplex.extend({ month: monthText });
export async function cancelBillsAction(input: z.input<typeof cancelSchema>): Promise<Outcome> {
  return act("finance.issue_statement", cancelSchema, input, async (v, who) => {
    const run = await runOf(who.tx, who.organizationId, v.projectId, v.month);
    if (!run) return no("There are no issued bills for this month.");
    const { final } = await statementsOf(who.tx, who.organizationId, v.projectId, v.month);
    if (final.length > 0) return no(`Owner statements for ${final.join(", ")} already include these bills. Void the statements first.`);
    await who.tx.update(serviceChargeRuns).set({ cancelledAt: new Date(), cancelledBy: who.by }).where(eq(serviceChargeRuns.id, run.id));
    await audit(who, "service_charge.cancel", "service_charge_run", run.id, { month: v.month });
    return OK;
  });
}
