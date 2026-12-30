import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { rowsOf, type DB } from "@/lib/db/client";
import { statementGroups } from "./bill-pure";

/**
 * How the service charge reaches an owner's statement. An expense that an issued bill has
 * charged is left out of the statement, and the bill's own lines come in instead, so
 * nothing is taken from the owner twice.
 */

/** True for an expense that no issued bill has charged. `id` is the expense's id in the query. */
export const notInServiceCharge = (id: SQL = sql`expense_lines.id`): SQL => sql`NOT EXISTS (
  SELECT 1 FROM service_charge_run_expenses sx JOIN service_charge_runs sr ON sr.id = sx.run_id
   WHERE sx.expense_line_id = ${id} AND sr.cancelled_at IS NULL)`;

export interface BilledLine {
  billId: string;
  villaId: string;
  category: string;
  description: string;
  amountMinor: bigint;
  currency: string;
}

/** Issued bills of these villas for the months that end between the two dates. */
export async function billedLines(db: DB, organizationId: string, villaIds: string[], from: string, to: string): Promise<BilledLine[]> {
  if (villaIds.length === 0) return [];
  const rows = rowsOf<{ bill_id: string; villa_id: string; currency: string; month: string; section: string; category: string; name: string; amount: string }>(
    await db.execute(sql`
      SELECT b.id::text AS bill_id, b.villa_id::text AS villa_id, r.currency, to_char(r.month, 'YYYY-MM') AS month,
             l.section, l.category, l.name, l.amount_minor::text AS amount
        FROM service_charge_bills b
        JOIN service_charge_runs r ON r.id = b.run_id AND r.cancelled_at IS NULL
        JOIN service_charge_bill_lines l ON l.bill_id = b.id
       WHERE b.organization_id = ${organizationId}::uuid
         AND b.villa_id IN (${sql.join(villaIds.map((id) => sql`${id}::uuid`), sql`, `)})
         AND (r.month + interval '1 month - 1 day')::date BETWEEN ${from}::date AND ${to}::date
       ORDER BY r.month, b.villa_id, l.sort`),
  );
  // Node 20 has no Map.groupBy.
  const bills = new Map<string, typeof rows>();
  for (const r of rows) bills.set(r.bill_id, [...(bills.get(r.bill_id) ?? []), r]);
  return [...bills].flatMap(([billId, own]) =>
    statementGroups(own.map((r) => ({ section: r.section, category: r.category, name: r.name, amountMinor: BigInt(r.amount) }))).map((g) => ({
      billId, villaId: own[0]!.villa_id, category: g.category, description: g.name, amountMinor: g.amountMinor, currency: own[0]!.currency,
    })),
  );
}

/**
 * Villas whose complex bills a service charge but has not issued it for this month. Their
 * statements stay drafts: an approved one would go out without the charge.
 */
export async function villasAwaitingBill(db: DB, organizationId: string, month: string): Promise<Set<string>> {
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT v.id::text AS id
        FROM service_charge_settings s JOIN villas v ON v.project_id = s.project_id
       WHERE s.organization_id = ${organizationId}::uuid
         AND NOT EXISTS (SELECT 1 FROM service_charge_runs r WHERE r.project_id = s.project_id AND r.cancelled_at IS NULL AND r.month = ${month}::date)`),
  );
  return new Set(rows.map((r) => r.id));
}

/** Rupiah and dollars at the statement's own rate; null when there is no rate for the pair. */
export function inCurrency(amountMinor: bigint, from: string, to: string, usdToIdr: number): bigint | null {
  if (from === to) return amountMinor;
  if (from === "IDR" && to === "USD") return BigInt(Math.round(Number(amountMinor) / usdToIdr));
  if (from === "USD" && to === "IDR") return BigInt(Math.round(Number(amountMinor) * usdToIdr));
  return null;
}
