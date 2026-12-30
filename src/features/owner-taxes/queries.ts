import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { requireDb, rowsOf, type DB } from "@/lib/db/client";
import { ownerTaxRules, ownerTaxTerms, taxDues, taxPayments } from "@/lib/db/schema/owner-taxes";
import { owners } from "@/lib/db/schema/ownership";
import { villas } from "@/lib/db/schema/projects";
import { NO_TERMS, rulesOf, taxOf, type OwnerTerms, type SplitStatement, type TaxDue, type TaxRule } from "./pure";

const asRule = (r: typeof ownerTaxRules.$inferSelect): TaxRule => ({ id: r.id, name: r.name, percent: Number(r.percent), base: r.base, paidBy: r.paidBy, fromMonth: r.fromMonth, toMonth: r.toMonth, dueDay: r.dueDay });

/** The taxes set for one owner. Used by the statement engine, so it takes its connection. */
export async function ownerRules(db: DB, organizationId: string, ownerId: string): Promise<TaxRule[]> {
  const rows = await db
    .select()
    .from(ownerTaxRules)
    .where(and(eq(ownerTaxRules.organizationId, organizationId), eq(ownerTaxRules.ownerId, ownerId), isNull(ownerTaxRules.archivedAt)))
    .orderBy(asc(ownerTaxRules.createdAt));
  return rows.map(asRule);
}

/** The scheme says the owner deals with the tax. Used by the statement engine too. */
export async function ownerPaysTax(db: DB, organizationId: string, ownerId: string): Promise<boolean> {
  const [row] = await db.select({ by: ownerTaxTerms.taxPaidBy }).from(ownerTaxTerms).where(and(eq(ownerTaxTerms.ownerId, ownerId), eq(ownerTaxTerms.organizationId, organizationId))).limit(1);
  return row?.by === "owner";
}

export interface OwnerWithTerms {
  id: string;
  name: string;
  email: string | null;
  villas: string[];
  /** One of the owner's villas, for its photo. */
  villaId: string | null;
  terms: OwnerTerms;
  rules: TaxRule[];
}

export async function ownersWithTerms(organizationId: string, ownerId?: string): Promise<OwnerWithTerms[]> {
  const db = requireDb();
  const [people, rules, held] = await Promise.all([
    db
      .select({ id: owners.id, name: owners.displayName, email: owners.email, terms: ownerTaxTerms })
      .from(owners)
      .leftJoin(ownerTaxTerms, and(eq(ownerTaxTerms.ownerId, owners.id), eq(ownerTaxTerms.organizationId, organizationId)))
      .where(and(eq(owners.organizationId, organizationId), sql`${owners.status} <> 'archived'`, ownerId ? eq(owners.id, ownerId) : undefined))
      .orderBy(asc(owners.displayName)),
    db.select().from(ownerTaxRules).where(and(eq(ownerTaxRules.organizationId, organizationId), isNull(ownerTaxRules.archivedAt))).orderBy(asc(ownerTaxRules.createdAt)),
    db.execute(sql`
      select os.owner_id::text as owner_id, v.id::text as villa_id, v.unit_code as code
        from ownership_shares os
        join villas v on v.id = os.villa_id
        join projects p on p.id = v.project_id
       where os.status = 'active' and p.organization_id = ${organizationId}::uuid
       order by v.unit_code`),
  ]);
  const villasOf = rowsOf<{ owner_id: string; villa_id: string; code: string }>(held);
  return people.map((o) => {
    const mine = villasOf.filter((v) => v.owner_id === o.id);
    const t = o.terms;
    return {
      id: o.id, name: o.name, email: o.email,
      villas: [...new Set(mine.map((v) => v.code))],
      villaId: mine[0]?.villa_id ?? null,
      terms: t
        ? { origin: t.origin, taxResident: t.taxResident, holding: t.holding, companyName: t.companyName, hasNpwp: t.hasNpwp, npwpLast4: t.npwpLast4, taxPaidBy: t.taxPaidBy, selfPayConfirmedOn: t.selfPayConfirmedOn, selfPayProof: t.selfPayProof, notes: t.notes, confirmedByName: t.confirmedByName, confirmedOn: t.confirmedOn }
        : NO_TERMS,
      rules: rules.filter((r) => r.ownerId === o.id).map(asRule),
    };
  });
}

/** Taxes of the months in [from, to), and older ones that are still not paid in full. */
export async function listTaxDues(organizationId: string, from: string, to: string): Promise<TaxDue[]> {
  const db = requireDb();
  const rows = await db
    .select({ d: taxDues, ownerName: owners.displayName, villaCode: villas.unitCode })
    .from(taxDues)
    .leftJoin(owners, eq(owners.id, taxDues.ownerId))
    .leftJoin(villas, eq(villas.id, taxDues.villaId))
    .where(
      and(
        eq(taxDues.organizationId, organizationId),
        isNull(taxDues.cancelledAt),
        sql`${taxDues.periodMonth} < ${to}::date`,
        sql`(${taxDues.periodMonth} >= ${from}::date or ${taxDues.amountMinor} > coalesce((select sum(p.amount_minor) from tax_payments p where p.due_id = ${taxDues.id} and p.voided_at is null), 0))`,
      ),
    )
    .orderBy(sql`${taxDues.dueOn} asc nulls last`, asc(taxDues.periodMonth), asc(taxDues.name));
  const payments = rows.length
    ? await db.select().from(taxPayments).where(and(eq(taxPayments.organizationId, organizationId), isNull(taxPayments.voidedAt))).orderBy(asc(taxPayments.paidOn))
    : [];
  const byDue = Map.groupBy(payments, (p) => p.dueId);
  return rows.map(({ d, ownerName, villaCode }) => ({
    id: d.id, name: d.name, month: d.periodMonth.slice(0, 7), ownerId: d.ownerId, ownerName, villaCode, amountMinor: d.amountMinor, currency: d.currency,
    dueOn: d.dueOn, paidBy: d.paidBy, fromStatement: d.sourceKey !== null, note: d.note,
    payments: (byDue.get(d.id) ?? []).map((p) => ({ id: p.id, amountMinor: p.amountMinor, paidOn: p.paidOn, reference: p.reference })),
  }));
}

export interface StatementTax {
  key: string;
  ownerId: string;
  villaId: string | null;
  name: string;
  amountMinor: bigint;
  currency: string;
  dueDay: number | null;
  paidBy: "company" | "owner";
}

/**
 * The taxes that follow from the approved statements of a month: what was held back on
 * them, and what an owner has to pay themselves by the taxes set for that owner.
 */
export async function taxesOfStatements(organizationId: string, month: string): Promise<StatementTax[]> {
  const db = requireDb();
  const live = sql`s.organization_id = ${organizationId}::uuid and s.period_month = ${`${month}-01`}::date and s.status in ('approved', 'sent', 'paid') and s.owner_state <> 'superseded'`;
  const [held, bases, rules] = await Promise.all([
    db.execute(sql`
      select s.owner_id::text as owner_id, s.villa_id::text as villa_id, s.currency, l.source_table, l.source_id::text as source_id,
             l.category, min(l.description) as name, (-sum(l.amount_minor))::text as amount
        from owner_statements s join statement_lines l on l.statement_id = s.id
       where ${live} and l.line_type = 'tax'
       group by 1, 2, 3, 4, 5, 6 having sum(l.amount_minor) < 0`),
    db.execute(sql`
      select s.owner_id::text as owner_id, s.villa_id::text as villa_id, s.currency, s.gross_revenue_minor::text as gross,
             (s.gross_revenue_minor + coalesce((select sum(l.amount_minor) from statement_lines l
               where l.statement_id = s.id and l.line_type <> 'revenue' and l.line_type <> 'reserve' and l.category <> 'owner_tax'), 0))::text as net
        from owner_statements s where ${live}`),
    db.select().from(ownerTaxRules).where(and(eq(ownerTaxRules.organizationId, organizationId), isNull(ownerTaxRules.archivedAt), eq(ownerTaxRules.paidBy, "owner"))),
  ]);
  const dueDays = new Map((await db.select({ id: ownerTaxRules.id, dueDay: ownerTaxRules.dueDay }).from(ownerTaxRules).where(eq(ownerTaxRules.organizationId, organizationId))).map((r) => [r.id, r.dueDay]));
  // Owner, villa and month, not the statement: a corrected statement updates the same tax.
  const key = (owner: string, villa: string | null, currency: string, what: string) => `st:${month}:${owner}:${villa ?? "all"}:${currency}:${what}`;

  return [
    ...rowsOf<{ owner_id: string; villa_id: string | null; currency: string; source_table: string | null; source_id: string | null; category: string; name: string; amount: string }>(held).map((h) => ({
      key: key(h.owner_id, h.villa_id, h.currency, h.source_table === "org_statement_settings" || !h.source_id ? h.category : h.source_id),
      ownerId: h.owner_id, villaId: h.villa_id, name: h.name, amountMinor: BigInt(h.amount), currency: h.currency,
      dueDay: h.source_table === "owner_tax_rules" ? (dueDays.get(h.source_id ?? "") ?? null) : null, paidBy: "company" as const,
    })),
    ...rowsOf<{ owner_id: string; villa_id: string | null; currency: string; gross: string; net: string }>(bases).flatMap((s) =>
      rulesOf(rules.filter((r) => r.ownerId === s.owner_id).map(asRule), month).flatMap((r) => {
        const amountMinor = taxOf(r, BigInt(s.gross), BigInt(s.net));
        return amountMinor > 0n
          ? [{ key: key(s.owner_id, s.villa_id, s.currency, r.id), ownerId: s.owner_id, villaId: s.villa_id, name: `${r.name} · ${r.percent}%`, amountMinor, currency: s.currency, dueDay: r.dueDay, paidBy: "owner" as const }]
          : [];
      }),
    ),
  ];
}

/** Who gets what: statements of the months in [from, to) that were not cancelled or replaced. */
export async function splitStatements(organizationId: string, from: string, to: string): Promise<SplitStatement[]> {
  const rows = rowsOf<Record<"villa_id" | "villa_code", string | null> & Record<"owner_id" | "owner_name" | "currency" | "status" | "gross" | "platform" | "costs" | "tax" | "reserve" | "ours" | "net" | "paid", string>>(
    await requireDb().execute(sql`
      select s.villa_id::text as villa_id, v.unit_code as villa_code, s.owner_id::text as owner_id, o.display_name as owner_name, s.currency, s.status,
             s.gross_revenue_minor::text as gross, s.total_fees_minor::text as platform, s.total_taxes_minor::text as tax,
             s.total_reserves_minor::text as reserve, s.management_fee_minor::text as ours, s.net_payout_minor::text as net,
             -- Costs are the rest, so the parts always add up to the income.
             (s.gross_revenue_minor - s.total_fees_minor - s.total_taxes_minor - s.total_reserves_minor - s.management_fee_minor - s.net_payout_minor)::text as costs,
             (case when s.status = 'paid' then s.net_payout_minor
                   else coalesce((select sum(pl.amount_minor) from payout_lines pl
                          where pl.statement_id = s.id and pl.organization_id = s.organization_id and pl.currency = s.currency and pl.status = 'paid'), 0) end)::text as paid
        from owner_statements s
        join owners o on o.id = s.owner_id
        left join villas v on v.id = s.villa_id
       where s.organization_id = ${organizationId}::uuid
         and s.period_month >= ${from}::date and s.period_month < ${to}::date
         and s.status not in ('voided', 'cancelled') and s.owner_state <> 'superseded'`),
  );
  return rows.map((r) => ({
    villaId: r.villa_id, villaCode: r.villa_code, ownerId: r.owner_id, ownerName: r.owner_name, currency: r.currency, status: r.status,
    incomeMinor: BigInt(r.gross), platformMinor: BigInt(r.platform), costsMinor: BigInt(r.costs), taxMinor: BigInt(r.tax), reserveMinor: BigInt(r.reserve),
    oursMinor: BigInt(r.ours), ownerMinor: BigInt(r.net), paidMinor: BigInt(r.paid),
  }));
}

/** Months whose approved statements hold taxes that the list does not have, or has with another amount. */
export async function monthsToTake(organizationId: string, months: string[]): Promise<{ month: string; taxes: number }[]> {
  const db = requireDb();
  const found = await Promise.all(
    months.map(async (month) => {
      const [taxes, listed] = await Promise.all([
        taxesOfStatements(organizationId, month),
        db
          .select({ key: taxDues.sourceKey, amountMinor: taxDues.amountMinor })
          .from(taxDues)
          .where(and(eq(taxDues.organizationId, organizationId), eq(taxDues.periodMonth, `${month}-01`), isNull(taxDues.cancelledAt), sql`${taxDues.sourceKey} is not null`)),
      ]);
      const known = new Map(listed.map((l) => [l.key, l.amountMinor]));
      return { month, taxes: taxes.filter((t) => known.get(t.key) !== t.amountMinor).length };
    }),
  );
  return found.filter((f) => f.taxes > 0);
}
