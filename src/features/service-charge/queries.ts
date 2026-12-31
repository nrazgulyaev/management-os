import "server-only";
import { cleaningDays } from "./cleanings";

import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { requireDb, rowsOf, type DB } from "@/lib/db/client";
import { staff } from "@/lib/db/schema/payroll";
import { projects } from "@/lib/db/schema/projects";
import { serviceChargeItems, serviceChargePrices, serviceChargeSettings } from "@/lib/db/schema/service-charge";
import { addMonths } from "@/features/finance/month-pure";
import { computeBills, linesForOwner, SALARY, type BillInput, type BillItem, type BillMeter, type BillVilla, type Section } from "./bill-pure";
import { SERVES, UTILITY, UTILITY_KEYS, type Serves, type Utility } from "./kinds";
import { madeOf, readyForOwners, type MadeOf } from "./made-of-pure";
import { monthEnd } from "./norm-pure";

export type Reader = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];
const list = async <T>(db: Reader, query: ReturnType<typeof sql>) => rowsOf<T>((await db.execute(query)) as Parameters<typeof rowsOf<T>>[0]);
const day = (column: ReturnType<typeof sql>) => sql`(${column} AT TIME ZONE 'Asia/Makassar')::date`;

export interface Complex {
  id: string;
  name: string;
  villas: number;
  setUp: boolean;
}

/** Complexes that have villas. */
export async function listComplexes(organizationId: string): Promise<Complex[]> {
  return list<Complex>(
    requireDb(),
    sql`SELECT p.id::text AS id, p.name, count(v.id)::int AS villas, (s.project_id IS NOT NULL) AS "setUp"
          FROM projects p
          JOIN villas v ON v.project_id = p.id AND v.status <> 'archived'
          LEFT JOIN service_charge_settings s ON s.project_id = p.id
         WHERE p.organization_id = ${organizationId}::uuid AND p.status <> 'archived'
         GROUP BY p.id, p.name, s.project_id ORDER BY p.name`,
  );
}

export async function complexOf(db: Reader, organizationId: string, projectId: string) {
  const [row] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId))).limit(1);
  return row ?? null;
}

export type Settings = Pick<typeof serviceChargeSettings.$inferSelect, "currency" | "extraCleaningMinor" | "laundryBy" | "laundryName" | "laundryKgMinor"> & { cleaningsPerWeek: number };

export async function settingsOf(db: Reader, organizationId: string, projectId: string): Promise<Settings | null> {
  const [row] = await db.select().from(serviceChargeSettings).where(and(eq(serviceChargeSettings.projectId, projectId), eq(serviceChargeSettings.organizationId, organizationId))).limit(1);
  return row ? { ...row, cleaningsPerWeek: Number(row.cleaningsPerWeek) } : null;
}

export async function itemsOf(db: Reader, organizationId: string, projectId: string): Promise<BillItem[]> {
  const rows = await db
    .select()
    .from(serviceChargeItems)
    .where(and(eq(serviceChargeItems.organizationId, organizationId), eq(serviceChargeItems.projectId, projectId), isNull(serviceChargeItems.archivedAt)))
    .orderBy(asc(serviceChargeItems.sort), asc(serviceChargeItems.createdAt));
  return rows.map((r) => ({ ...r, sharePercent: Number(r.sharePercent) }));
}

export interface PriceRow {
  utility: Utility;
  fromMonth: string;
  priceMinor: bigint;
}
/** Newest first. */
export async function pricesOf(db: Reader, organizationId: string, projectId: string): Promise<PriceRow[]> {
  return db
    .select({ utility: serviceChargePrices.utility, fromMonth: serviceChargePrices.fromMonth, priceMinor: serviceChargePrices.priceMinor })
    .from(serviceChargePrices)
    .where(and(eq(serviceChargePrices.organizationId, organizationId), eq(serviceChargePrices.projectId, projectId)))
    .orderBy(desc(serviceChargePrices.fromMonth));
}
export const pricesIn = (rows: PriceRow[], month: string): Partial<Record<Utility, bigint>> =>
  Object.fromEntries(UTILITY_KEYS.flatMap((u) => rows.filter((r) => r.utility === u && r.fromMonth.slice(0, 7) <= month).slice(0, 1).map((r) => [u, r.priceMinor])));

/** Meters with a counter; prepaid ones are paid by top-ups, which are ordinary expenses. */
export async function metersOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<BillMeter[]> {
  const reading = (ym: string) => sql`(
    SELECT r.reading_value::text FROM utility_readings r
     WHERE r.utility_account_id = a.id AND r.reading_type = 'meter' AND r.reading_value IS NOT NULL
       AND ${day(sql`r.reading_at`)} BETWEEN ${`${ym}-01`}::date AND ${monthEnd(ym)}::date
     ORDER BY r.reading_at DESC, r.created_at DESC LIMIT 1)`;
  const rows = await list<{ id: string; villaId: string | null; code: string | null; serves: Serves; utility: Utility; number: string | null; start: string | null; end: string | null }>(
    db,
    sql`SELECT a.id::text AS id, a.villa_id::text AS "villaId", v.unit_code AS code, a.serves, a.utility_type AS utility, a.account_number AS number,
               ${reading(addMonths(month, -1))} AS start, ${reading(month)} AS end
          FROM utility_accounts a
          LEFT JOIN villas v ON v.id = a.villa_id
         WHERE a.organization_id = ${organizationId}::uuid AND a.status = 'active' AND NOT a.token_meter
           AND a.utility_type IN ('electricity', 'water', 'gas')
           AND (v.project_id = ${projectId}::uuid OR (a.villa_id IS NULL AND a.project_id = ${projectId}::uuid))
         ORDER BY (a.villa_id IS NOT NULL), v.unit_code, a.serves, a.utility_type, a.created_at`,
  );
  return rows.map((r) => ({
    id: r.id, villaId: r.villaId, serves: r.serves, utility: r.utility,
    label: [r.villaId ? r.code : SERVES[r.serves], UTILITY[r.utility].name.toLowerCase(), r.number ? `(${r.number})` : null].filter(Boolean).join(" "),
    start: r.start === null ? null : Number(r.start), end: r.end === null ? null : Number(r.end),
  }));
}

export interface ChargeVilla extends BillVilla {
  owners: string[];
}

export async function villasOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<ChargeVilla[]> {
  const from = `${month}-01`;
  const to = monthEnd(month);
  // Both tables come with work of their own (migrations 0290 and 0300), before or after this one.
  const [has] = await list<{ ac: boolean; pools: boolean }>(db, sql`SELECT to_regclass('public.villa_ac_units') IS NOT NULL AS ac, to_regclass('public.villa_pool_members') IS NOT NULL AS pools`);
  const rows = await list<{ id: string; code: string; name: string | null; area: string | null; ac: number | null; pooled: boolean; from: string | null; to: string | null; cleanings: number; owners: string[] }>(
    db,
    sql`SELECT v.id::text AS id, v.unit_code AS code, v.name, v.built_area_sqm::text AS area,
               ${has!.ac ? sql`(SELECT sum(u.units)::int FROM villa_ac_units u WHERE u.villa_id = v.id)` : sql`NULL::int`} AS ac,
               ${has!.pools ? sql`EXISTS (SELECT 1 FROM villa_pool_members m WHERE m.villa_id = v.id AND m.from_date <= ${to}::date AND (m.to_date IS NULL OR m.to_date >= ${to}::date))` : sql`false`} AS pooled,
               c.from_date::text AS from, c.to_date::text AS to,
               (SELECT count(*)::int FROM ${cleaningDays(sql`(v.id)`, from, to)} d) AS cleanings,
               ARRAY(SELECT DISTINCT o.display_name FROM ownership_shares s JOIN owners o ON o.id = s.owner_id
                      WHERE s.villa_id = v.id AND s.status = 'active' AND s.starts_on <= ${to}::date AND (s.ends_on IS NULL OR s.ends_on >= ${from}::date)) AS owners
          FROM villas v
          JOIN projects p ON p.id = v.project_id
          LEFT JOIN service_charge_villas c ON c.villa_id = v.id
         WHERE v.project_id = ${projectId}::uuid AND p.organization_id = ${organizationId}::uuid AND v.status <> 'archived'
         ORDER BY v.unit_code`,
  );
  return rows.map((r) => ({
    id: r.id, code: r.code, name: r.name, areaSqm: Number(r.area ?? 0) > 0 ? Number(r.area) : null, acUnits: r.ac, pooled: r.pooled,
    from: r.from, to: r.to, cleaningsDone: r.cleanings, owners: r.owners,
  }));
}

export interface LaundryRow {
  id: string;
  villaId: string;
  code: string;
  date: string;
  kg: number;
  inBase: boolean;
  amountMinor: bigint;
  currency: string;
  receipt: string | null;
}
export async function laundryOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<LaundryRow[]> {
  const rows = await list<Omit<LaundryRow, "amountMinor" | "kg"> & { amount: string; kg: string }>(
    db,
    sql`SELECT l.id::text AS id, l.villa_id::text AS "villaId", v.unit_code AS code, l.washed_on::text AS date, l.kg::text AS kg, l.in_base AS "inBase",
               l.amount_minor::text AS amount, l.currency, l.receipt
          FROM villa_laundry l JOIN villas v ON v.id = l.villa_id
         WHERE l.organization_id = ${organizationId}::uuid AND v.project_id = ${projectId}::uuid AND l.voided_at IS NULL
           AND l.washed_on BETWEEN ${`${month}-01`}::date AND ${monthEnd(month)}::date
         ORDER BY l.washed_on DESC, v.unit_code`,
  );
  return rows.map(({ amount, ...r }) => ({ ...r, kg: Number(r.kg), amountMinor: BigInt(amount) }));
}

export interface CorrectionRow {
  id: string;
  villaId: string;
  name: string;
  amountMinor: bigint;
  currency: string;
}
async function correctionsOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<CorrectionRow[]> {
  const rows = await list<Omit<CorrectionRow, "amountMinor"> & { amount: string }>(
    db,
    sql`SELECT c.id::text AS id, c.villa_id::text AS "villaId", c.name, c.amount_minor::text AS amount, c.currency
          FROM service_charge_corrections c JOIN villas v ON v.id = c.villa_id
         WHERE c.organization_id = ${organizationId}::uuid AND v.project_id = ${projectId}::uuid AND c.month = ${`${month}-01`}::date AND c.voided_at IS NULL
         ORDER BY c.created_at`,
  );
  return rows.map(({ amount, ...r }) => ({ ...r, amountMinor: BigInt(amount) }));
}

export interface RunRow {
  id: string;
  issuedAt: Date;
  issuedBy: string | null;
  totalMinor: bigint;
  currency: string;
}
export async function runOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<RunRow | null> {
  const [r] = await list<{ id: string; at: string; by: string | null; total: string; currency: string }>(
    db,
    sql`SELECT r.id::text AS id, r.issued_at::text AS at, u.full_name AS by, r.total_minor::text AS total, r.currency
          FROM service_charge_runs r LEFT JOIN app_users u ON u.id = r.issued_by
         WHERE r.organization_id = ${organizationId}::uuid AND r.project_id = ${projectId}::uuid AND r.month = ${`${month}-01`}::date AND r.cancelled_at IS NULL`,
  );
  return r ? { id: r.id, issuedAt: new Date(r.at), issuedBy: r.by, totalMinor: BigInt(r.total), currency: r.currency } : null;
}

/** Owner statements of the month for villas of the complex: open ones can be made again, the rest are final. */
export async function statementsOf(db: Reader, organizationId: string, projectId: string, month: string): Promise<{ drafts: string[]; final: string[] }> {
  const rows = await list<{ code: string; draft: boolean }>(
    db,
    sql`SELECT DISTINCT v.unit_code AS code, (s.status IN ('draft', 'draft_revised')) AS draft
          FROM owner_statements s JOIN villas v ON v.id = s.villa_id
         WHERE s.organization_id = ${organizationId}::uuid AND v.project_id = ${projectId}::uuid AND s.period_month = ${`${month}-01`}::date
           AND s.status NOT IN ('void', 'voided', 'cancelled') AND s.owner_state <> 'superseded'
         ORDER BY v.unit_code`,
  );
  return { drafts: rows.filter((r) => r.draft).map((r) => r.code), final: rows.filter((r) => !r.draft).map((r) => r.code) };
}

/** Everything the bills of a month are made of, and the bills as they would be now. */
export async function draftOf(db: Reader, organizationId: string, projectId: string, month: string) {
  const settings = await settingsOf(db, organizationId, projectId);
  if (!settings) return null;
  const from = `${month}-01`;
  const to = monthEnd(month);
  // One after another: inside a transaction there is one connection.
  const villas = await villasOf(db, organizationId, projectId, month);
  const items = await itemsOf(db, organizationId, projectId);
  const meters = await metersOf(db, organizationId, projectId, month);
  const prices = pricesIn(await pricesOf(db, organizationId, projectId), month);
  const laundry = await laundryOf(db, organizationId, projectId, month);
  const corrections = await correctionsOf(db, organizationId, projectId, month);
  const people = items.filter((i) => i.staffId && i.charge === "included").map((i) => i.staffId!);
  const salary = people.length ? sql`e.staff_id IN (${sql.join(people.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`false`;
  const costs = await list<{ id: string; type: string; description: string; amount: string; currency: string; villaId: string | null; staffId: string | null }>(
    db,
    sql`SELECT e.id::text AS id, e.expense_type AS type, e.description, e.amount_minor::text AS amount, e.currency,
               CASE WHEN ${salary} THEN NULL ELSE e.villa_id::text END AS "villaId", e.staff_id::text AS "staffId"
          FROM expense_lines e
          LEFT JOIN villas v ON v.id = e.villa_id
          LEFT JOIN projects p ON p.id = coalesce(v.project_id, e.project_id)
          LEFT JOIN staff st ON st.id = e.staff_id
         WHERE e.status = 'posted' AND e.expense_date BETWEEN ${from}::date AND ${to}::date
           AND ((${salary} AND st.organization_id = ${organizationId}::uuid)
             OR (p.id = ${projectId}::uuid AND p.organization_id = ${organizationId}::uuid AND e.owner_chargeable
                 AND ((e.villa_id IS NULL AND e.allocation_scope = 'project_pool' AND e.cost_bearer = 'shared_pool')
                   OR (e.villa_id IS NOT NULL AND e.staff_id IS NULL AND e.expense_type IN ('electricity', 'water', 'gas', 'laundry')))))
         ORDER BY e.expense_date, e.id`,
  );
  const [payroll] = await list<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM payroll_runs WHERE organization_id = ${organizationId}::uuid AND period_month = ${from}::date AND status = 'posted'`);
  const input: BillInput = {
    month, currency: settings.currency, villas, items, meters, prices, laundry, corrections,
    costs: costs.map(({ amount, ...c }) => ({ ...c, amountMinor: BigInt(amount) })),
    cleaningsPerWeek: settings.cleaningsPerWeek, extraCleaningMinor: settings.extraCleaningMinor, payrollPosted: (payroll?.n ?? 0) > 0,
  };
  return { settings, villas, items, meters, prices, laundry, corrections, result: computeBills(input) };
}

export async function staffOf(organizationId: string) {
  return requireDb().select({ id: staff.id, name: staff.fullName, role: staff.roleLabel, active: staff.active }).from(staff).where(eq(staff.organizationId, organizationId)).orderBy(asc(staff.fullName));
}

/** How much of each salary the other complexes already carry, in percent. */
export async function staffElsewhere(db: Reader, organizationId: string, projectId: string): Promise<Record<string, number>> {
  const rows = await list<{ id: string; percent: string }>(
    db,
    sql`SELECT staff_id::text AS id, sum(share_percent)::text AS percent FROM service_charge_items
         WHERE organization_id = ${organizationId}::uuid AND project_id <> ${projectId}::uuid AND staff_id IS NOT NULL AND archived_at IS NULL AND charge = 'included'
         GROUP BY staff_id`,
  );
  return Object.fromEntries(rows.map((r) => [r.id, Number(r.percent)]));
}

// Issued bills -----------------------------------------------------------------

export interface SavedBill {
  id: string;
  villaId: string;
  code: string;
  villaName: string | null;
  complex: string;
  month: string;
  currency: string;
  issuedAt: Date;
  areaSqm: number | null;
  areaPercent: number | null;
  cleaningsIncluded: number;
  cleaningsDone: number;
  serviceMinor: bigint;
  utilitiesMinor: bigint;
  extrasMinor: bigint;
  totalMinor: bigint;
  lines: { section: Section; category: string; name: string; detail: string | null; amountMinor: bigint }[];
  /** All salaries of the complex in this month. */
  salariesMinor: bigint;
  /** Charged to the villa's owner outside the bill: repairs, damage, services. */
  also: { id: string; date: string; type: string; description: string; amountMinor: bigint; currency: string }[];
}

type SavedRow = {
  id: string; villaId: string; code: string; villaName: string | null; complex: string; month: string; currency: string; issuedAt: string; area: string | null; percent: string | null;
  included: number; done: number; service: string; utilities: string; extras: string; salaries: string; lines: { section: Section; category: string; name: string; detail: string | null; amount: string }[] | null;
};

/** A line of an issued bill that is somebody's pay. Bills issued before lines were marked are told by the name of the item. */
const isPay = sql`(l.category = ${SALARY} OR (l.section = 'service' AND EXISTS (
  SELECT 1 FROM service_charge_items i WHERE i.project_id = r.project_id AND i.source = 'staff' AND i.name = l.name)))`;

/** Each salary by itself: for our team only. Owners get `forOwner`. */
async function savedBills(db: Reader, organizationId: string, where: ReturnType<typeof sql>): Promise<SavedBill[]> {
  const rows = await list<SavedRow>(
    db,
    sql`SELECT b.id::text AS id, b.villa_id::text AS "villaId", v.unit_code AS code, v.name AS "villaName", p.name AS complex, to_char(r.month, 'YYYY-MM') AS month, r.currency,
               r.issued_at::text AS "issuedAt", b.area_sqm::text AS area, b.area_percent::text AS percent, b.cleanings_included AS included, b.cleanings_done AS done,
               b.service_minor::text AS service, b.utilities_minor::text AS utilities, b.extras_minor::text AS extras,
               (SELECT json_agg(json_build_object('section', l.section, 'category', CASE WHEN ${isPay} THEN ${SALARY}::text ELSE l.category END, 'name', l.name, 'detail', l.detail, 'amount', l.amount_minor::text) ORDER BY l.sort)
                  FROM service_charge_bill_lines l WHERE l.bill_id = b.id) AS lines,
               (SELECT coalesce(sum(l.amount_minor), 0)::text FROM service_charge_bill_lines l JOIN service_charge_bills o ON o.id = l.bill_id
                 WHERE o.run_id = b.run_id AND ${isPay}) AS salaries
          FROM service_charge_bills b
          JOIN service_charge_runs r ON r.id = b.run_id AND r.cancelled_at IS NULL
          JOIN villas v ON v.id = b.villa_id
          JOIN projects p ON p.id = r.project_id
         WHERE b.organization_id = ${organizationId}::uuid AND ${where}
         ORDER BY r.month DESC, v.unit_code`,
  );
  return rows.map((r) => {
    const [serviceMinor, utilitiesMinor, extrasMinor] = [BigInt(r.service), BigInt(r.utilities), BigInt(r.extras)];
    return {
      id: r.id, villaId: r.villaId, code: r.code, villaName: r.villaName, complex: r.complex, month: r.month, currency: r.currency, issuedAt: new Date(r.issuedAt),
      areaSqm: r.area === null ? null : Number(r.area), areaPercent: r.percent === null ? null : Number(r.percent), cleaningsIncluded: r.included, cleaningsDone: r.done,
      serviceMinor, utilitiesMinor, extrasMinor, totalMinor: serviceMinor + utilitiesMinor + extrasMinor,
      lines: (r.lines ?? []).map(({ amount, ...l }) => ({ ...l, amountMinor: BigInt(amount) })), salariesMinor: BigInt(r.salaries), also: [],
    };
  });
}

/** The same bill with one amount for all salaries. */
const forOwner = (b: SavedBill): SavedBill => ({ ...b, lines: linesForOwner(b.lines, b.salariesMinor, b.currency) });

export const billsOfRun = (organizationId: string, runId: string) => savedBills(requireDb(), organizationId, sql`b.run_id = ${runId}::uuid`);

/** What the owner of a villa pays for this month apart from the bill. */
export async function alsoFor(db: Reader, organizationId: string, villaId: string, month: string): Promise<SavedBill["also"]> {
  const rows = await list<{ id: string; date: string; type: string; description: string; amount: string; currency: string }>(
    db,
    sql`SELECT e.id::text AS id, e.expense_date::text AS date, e.expense_type AS type, e.description, e.amount_minor::text AS amount, e.currency
          FROM expense_lines e JOIN villas v ON v.id = e.villa_id JOIN projects p ON p.id = v.project_id
         WHERE e.villa_id = ${villaId}::uuid AND p.organization_id = ${organizationId}::uuid AND e.status = 'posted' AND e.owner_chargeable AND e.cost_bearer = 'owner' AND e.staff_id IS NULL
           AND e.expense_date BETWEEN ${`${month}-01`}::date AND ${monthEnd(month)}::date
           AND NOT EXISTS (SELECT 1 FROM service_charge_run_expenses x JOIN service_charge_runs r ON r.id = x.run_id AND r.cancelled_at IS NULL WHERE x.expense_line_id = e.id)
         ORDER BY e.expense_date`,
  );
  return rows.map(({ amount, ...r }) => ({ ...r, amountMinor: BigInt(amount) }));
}

/** The bill as its owner gets it, to read and print. */
export async function billById(organizationId: string, billId: string): Promise<SavedBill | null> {
  const db = requireDb();
  const [bill] = await savedBills(db, organizationId, sql`b.id = ${billId}::uuid`);
  return bill ? { ...forOwner(bill), also: await alsoFor(db, organizationId, bill.villaId, bill.month) } : null;
}

/** Only bills of villas the owner held during the month of the bill. */
const heldBy = (ownerId: string) => sql`EXISTS (
  SELECT 1 FROM ownership_shares s WHERE s.villa_id = b.villa_id AND s.owner_id = ${ownerId}::uuid AND s.status = 'active'
     AND s.starts_on < (r.month + interval '1 month')::date AND (s.ends_on IS NULL OR s.ends_on >= r.month))`;

export const billsOfOwner = async (organizationId: string, ownerId: string) => (await savedBills(requireDb(), organizationId, heldBy(ownerId))).map(forOwner);

export async function ownerBill(organizationId: string, ownerId: string, billId: string): Promise<SavedBill | null> {
  const db = requireDb();
  const [bill] = await savedBills(db, organizationId, sql`b.id = ${billId}::uuid AND ${heldBy(ownerId)}`);
  return bill ? { ...forOwner(bill), also: await alsoFor(db, organizationId, bill.villaId, bill.month) } : null;
}

export interface OwnerCharge {
  id: string;
  name: string;
  currency: string;
  /** The owner's villas here and the part of the complex each one pays. */
  villas: { code: string; name: string | null; areaSqm: number | null; percent: number | null }[];
  /** The month the amounts are from; null before the first bill. */
  month: string | null;
  /** Null while our team has not finished the list. */
  madeOf: MadeOf | null;
}

/** What the service charge consists of in every complex where the owner has a villa now. */
export async function chargesOfOwner(organizationId: string, ownerId: string, bills: SavedBill[], today: string): Promise<OwnerCharge[]> {
  const db = requireDb();
  const homes = await list<{ villaId: string; id: string; name: string }>(
    db,
    sql`SELECT DISTINCT v.id::text AS "villaId", p.id::text AS id, p.name
          FROM ownership_shares s JOIN villas v ON v.id = s.villa_id JOIN projects p ON p.id = v.project_id
         WHERE s.owner_id = ${ownerId}::uuid AND s.status = 'active' AND s.starts_on <= ${today}::date AND (s.ends_on IS NULL OR s.ends_on >= ${today}::date)
           AND p.organization_id = ${organizationId}::uuid AND v.status <> 'archived'
         ORDER BY p.name`,
  );
  const month = today.slice(0, 7);
  return Promise.all(
    [...new Map(homes.map((h) => [h.id, h.name]))].map(async ([id, name]): Promise<OwnerCharge> => {
      const mine = new Set(homes.filter((h) => h.id === id).map((h) => h.villaId));
      const [settings, items, prices, all] = await Promise.all([settingsOf(db, organizationId, id), itemsOf(db, organizationId, id), pricesOf(db, organizationId, id), villasOf(db, organizationId, id, month)]);
      const paying = all.filter((v) => (!v.from || v.from <= monthEnd(month)) && (!v.to || v.to >= `${month}-01`));
      const area = paying.every((v) => v.areaSqm) ? paying.reduce((s, v) => s + v.areaSqm!, 0) : 0;
      const own = bills.filter((b) => mine.has(b.villaId));
      const last = own[0]?.month ?? null;
      const lines = own.filter((b) => b.month === last).flatMap((b) => b.lines);
      return {
        id, name, currency: settings?.currency ?? "IDR", month: last,
        villas: all.filter((v) => mine.has(v.id)).map((v) => ({ code: v.code, name: v.name, areaSqm: v.areaSqm, percent: area > 0 && v.areaSqm && paying.includes(v) ? (v.areaSqm / area) * 100 : null })),
        madeOf: settings && readyForOwners(items, last !== null) ? madeOf({ ...settings, items, prices: pricesIn(prices, month), billed: lines, forOwner: true }) : null,
      };
    }),
  );
}
