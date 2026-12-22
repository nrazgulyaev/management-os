import "server-only";

import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb, type DB } from "@/lib/db/client";
import { chartOfAccounts, journalEntries, journalLines } from "@/lib/db/schema/general-ledger";
import { devInvoices, devInvoiceLines } from "@/lib/db/schema/invoices";
import { devCostCategories, devTransactions } from "@/lib/db/schema/dev-finance";
import { distributions } from "@/lib/db/schema/investor-capital";
import { getCurrentFXRate, getFXAtDate } from "@/lib/development/server/fx";
import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from "@/lib/development/constants/investor-constants";
import { postJournal } from "./post-journal";
import {
  CONSTRUCTION_GL_CODES,
  GL,
  mirrorLines,
  planBillEntry,
  planBillPaymentEntry,
  planTransactionEntry,
  type PlannedLine,
} from "./construction-gl-pure";
import { errorText } from "@/lib/errors/user-error-pure";

/**
 * Construction spend → GL (Phase 4 #4). Every function takes an executor so
 * the GL entry commits atomically with the business write (bill payment,
 * manual bank row). All entries are USD and idempotent on their source key:
 *   dev_invoices:<bill id>                 bill accrual
 *   dev_transactions:<txn id>              bank row (payment / other)
 *   dev_invoices_unlinked_paid:<bill id>   legacy paid amount with no bank row
 *   *_reversal:<id>                        mirror entry on void / delete
 * An org without the standard chart of accounts is skipped (never blocks a
 * payment) — the GL page offers "Seed chart of accounts" first.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Exec = DB | Tx;

export const BILL_SOURCE = "dev_invoices";
export const TXN_SOURCE = "dev_transactions";
export const UNLINKED_PAID_SOURCE = "dev_invoices_unlinked_paid";
const LIVE_BILL_STATUSES = ["issued", "partial_paid", "paid", "overdue", "disputed"];

export async function orgGlReady(exec: Exec, organizationId: string): Promise<boolean> {
  const rows = await exec
    .select({ code: chartOfAccounts.code })
    .from(chartOfAccounts)
    .where(
      and(
        eq(chartOfAccounts.organizationId, organizationId),
        eq(chartOfAccounts.isActive, true),
        inArray(chartOfAccounts.code, [...CONSTRUCTION_GL_CODES]),
      ),
    );
  return rows.length === CONSTRUCTION_GL_CODES.length;
}

async function findEntry(exec: Exec, organizationId: string, table: string, id: string) {
  const [e] = await exec
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.organizationId, organizationId),
        eq(journalEntries.sourceTable, table),
        eq(journalEntries.sourceId, id),
      ),
    )
    .limit(1);
  return e ?? null;
}

async function post(
  exec: Exec,
  organizationId: string,
  args: { date: string; memo: string; table: string; id: string; lines: PlannedLine[]; externalRef?: string; reversesEntryId?: string },
) {
  return postJournal(
    {
      organizationId,
      entryDate: args.date,
      currency: "USD",
      memo: args.memo,
      source: { table: args.table, id: args.id },
      externalRef: args.externalRef,
      reversesEntryId: args.reversesEntryId,
      lines: args.lines,
    },
    exec,
  );
}

async function fxFor(currency: string, date: string): Promise<number | null> {
  if (currency === "USD") return 1;
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(currency)) return null;
  const c = currency as SupportedCurrency;
  return (await getFXAtDate(c, date)) ?? (await getCurrentFXRate(c)) ?? null;
}

export type GlPostOutcome = "posted" | "exists" | "skipped";

/**
 * Accrue a vendor bill (Dr cost/WIP + input VAT / Cr AP). Drafts, receivables,
 * voided / cancelled bills are skipped unless `force` (a payment of a draft
 * makes it real, so payInvoiceInTx forces).
 */
export async function postBillToGl(
  exec: Exec,
  organizationId: string,
  invoiceId: string,
  opts: { force?: boolean; fallbackFx?: number } = {},
): Promise<{ outcome: GlPostOutcome; reason?: string }> {
  if (await findEntry(exec, organizationId, BILL_SOURCE, invoiceId)) return { outcome: "exists" };
  const [inv] = await exec
    .select()
    .from(devInvoices)
    .where(and(eq(devInvoices.id, invoiceId), eq(devInvoices.organizationId, organizationId)))
    .limit(1);
  if (!inv || inv.invoiceType !== "payable") return { outcome: "skipped", reason: "not a vendor bill" };
  if (!opts.force && !LIVE_BILL_STATUSES.includes(inv.status)) {
    return { outcome: "skipped", reason: `status ${inv.status}` };
  }
  const issue = String(inv.issueDate);
  const fx = inv.fxRateToUsd ? Number(inv.fxRateToUsd) : ((await fxFor(inv.currency, issue)) ?? opts.fallbackFx ?? null);
  if (!fx || !(fx > 0)) return { outcome: "skipped", reason: `no ${inv.currency}→USD rate` };

  const lines = await exec
    .select({
      subtotal: devInvoiceLines.lineSubtotalMinor,
      unitPrice: devInvoiceLines.unitPriceMinor,
      qty: devInvoiceLines.quantity,
      categoryType: devCostCategories.categoryType,
    })
    .from(devInvoiceLines)
    .leftJoin(devCostCategories, eq(devCostCategories.id, devInvoiceLines.costCategoryId))
    .where(and(eq(devInvoiceLines.invoiceId, inv.id), eq(devInvoiceLines.organizationId, organizationId)))
    .orderBy(asc(devInvoiceLines.lineNumber));
  const plan = planBillEntry({
    currency: inv.currency,
    fx,
    subtotalMinor: BigInt(inv.subtotalMinor),
    taxMinor: BigInt(inv.taxTotalMinor),
    hasProject: !!inv.projectId,
    lines: lines.map((l) => ({
      subtotalMinor:
        l.subtotal != null
          ? BigInt(l.subtotal)
          : BigInt(Math.round(Number(l.qty ?? 1) * Number(l.unitPrice))),
      categoryType: l.categoryType ?? null,
    })),
  });
  if (!plan) return { outcome: "skipped", reason: "zero amount" };
  await post(exec, organizationId, {
    date: issue,
    memo: `Vendor bill ${inv.invoiceNumber}`,
    table: BILL_SOURCE,
    id: inv.id,
    externalRef: inv.invoiceNumber,
    lines: plan.lines,
  });
  if (!inv.fxRateToUsd) {
    await exec
      .update(devInvoices)
      .set({ fxRateToUsd: fx.toFixed(8) })
      .where(and(eq(devInvoices.id, inv.id), eq(devInvoices.organizationId, organizationId)));
  }
  return { outcome: "posted" };
}

async function billApUsd(exec: Exec, organizationId: string, invoiceId: string): Promise<bigint | null> {
  const [r] = await exec
    .select({ ap: sql<string>`coalesce(sum(${journalLines.creditMinor}), 0)::text` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(chartOfAccounts, eq(chartOfAccounts.id, journalLines.accountId))
    .where(
      and(
        eq(journalEntries.organizationId, organizationId),
        eq(journalEntries.sourceTable, BILL_SOURCE),
        eq(journalEntries.sourceId, invoiceId),
        eq(chartOfAccounts.code, GL.ap),
      ),
    );
  const v = BigInt(r?.ap ?? "0");
  return v > BigInt(0) ? v : null;
}

/** Post one bank row: a bill payment clears AP; anything else by category. */
export async function postTransactionToGl(
  exec: Exec,
  organizationId: string,
  transactionId: string,
): Promise<{ outcome: GlPostOutcome; reason?: string }> {
  if (await findEntry(exec, organizationId, TXN_SOURCE, transactionId)) return { outcome: "exists" };
  const [t] = await exec
    .select({
      id: devTransactions.id,
      code: devTransactions.transactionCode,
      direction: devTransactions.direction,
      amountMinor: devTransactions.amountMinor,
      amountUsdMinor: devTransactions.amountUsdMinor,
      date: devTransactions.transactionDate,
      description: devTransactions.description,
      projectId: devTransactions.projectId,
      relatedInvoiceId: devTransactions.relatedInvoiceId,
      relatedDrawdownId: devTransactions.relatedDrawdownId,
      relatedDistributionId: devTransactions.relatedDistributionId,
      categoryType: devCostCategories.categoryType,
    })
    .from(devTransactions)
    .leftJoin(devCostCategories, eq(devCostCategories.id, devTransactions.categoryId))
    .where(and(eq(devTransactions.id, transactionId), eq(devTransactions.organizationId, organizationId)))
    .limit(1);
  if (!t) return { outcome: "skipped", reason: "not found" };
  const date = String(t.date);
  const memo = `${t.code} · ${t.description}`;

  // Bill payment → clear AP.
  if (t.relatedInvoiceId && t.direction === "outflow") {
    const [bill] = await exec
      .select({ id: devInvoices.id, type: devInvoices.invoiceType, total: devInvoices.totalMinor })
      .from(devInvoices)
      .where(and(eq(devInvoices.id, t.relatedInvoiceId), eq(devInvoices.organizationId, organizationId)))
      .limit(1);
    if (bill && bill.type === "payable") {
      await postBillToGl(exec, organizationId, bill.id, { force: true });
      const ap = await billApUsd(exec, organizationId, bill.id);
      if (ap) {
        const lines = planBillPaymentEntry({
          billApUsd: ap,
          billTotalMinor: BigInt(bill.total),
          paidMinor: BigInt(t.amountMinor),
          cashUsd: BigInt(t.amountUsdMinor),
        });
        if (!lines) return { outcome: "skipped", reason: "zero amount" };
        await post(exec, organizationId, { date, memo, table: TXN_SOURCE, id: t.id, externalRef: t.code, lines });
        return { outcome: "posted" };
      }
    }
  }

  let distributionType: string | null = null;
  if (t.relatedDistributionId) {
    const [d] = await exec
      .select({ type: distributions.distributionType })
      .from(distributions)
      .where(and(eq(distributions.id, t.relatedDistributionId), eq(distributions.organizationId, organizationId)))
      .limit(1);
    distributionType = d?.type ?? "profit_distribution";
  }
  const lines = planTransactionEntry({
    direction: t.direction,
    amountUsdMinor: BigInt(t.amountUsdMinor),
    categoryType: t.categoryType ?? null,
    hasProject: !!t.projectId,
    isDrawdown: !!t.relatedDrawdownId,
    distributionType,
  });
  if (!lines) return { outcome: "skipped", reason: t.direction === "internal_transfer" ? "internal transfer" : "zero amount" };
  await post(exec, organizationId, { date, memo, table: TXN_SOURCE, id: t.id, externalRef: t.code, lines });
  return { outcome: "posted" };
}

/**
 * Reverse the entry posted for (table, id) with a mirror entry
 * (`<table>_reversal`). No-op when nothing was posted or already reversed.
 */
export async function reverseGlEntry(
  exec: Exec,
  organizationId: string,
  table: string,
  id: string,
  date: string,
  reason: string,
): Promise<boolean> {
  const original = await findEntry(exec, organizationId, table, id);
  if (!original) return false;
  if (await findEntry(exec, organizationId, `${table}_reversal`, id)) return false;
  const lines = await exec
    .select({
      accountCode: chartOfAccounts.code,
      debitMinor: journalLines.debitMinor,
      creditMinor: journalLines.creditMinor,
    })
    .from(journalLines)
    .innerJoin(chartOfAccounts, eq(chartOfAccounts.id, journalLines.accountId))
    .where(and(eq(journalLines.entryId, original.id), eq(journalLines.organizationId, organizationId)));
  if (lines.length === 0) return false;
  await post(exec, organizationId, {
    date,
    memo: `Reversal — ${reason}`,
    table: `${table}_reversal`,
    id,
    reversesEntryId: original.id,
    lines: mirrorLines(
      lines.map((l) => ({ accountCode: l.accountCode, debitMinor: BigInt(l.debitMinor), creditMinor: BigInt(l.creditMinor) })),
    ),
  });
  return true;
}

export interface ConstructionGlResult {
  billsPosted: number;
  transactionsPosted: number;
  unlinkedPaidPosted: number;
  reused: number;
  skipped: Array<{ ref: string; reason: string }>;
  error?: string;
}

/**
 * Backfill / catch-up: post every live vendor bill and every bank row of the
 * org that is not in the GL yet, then — for bills paid before payments went
 * through the bank (no linked bank row) — move the paid amount from AP to
 * 2900 Suspense so AP is right and the accountant sees what to reconcile.
 * Idempotent; safe to re-run.
 */
export async function postConstructionToGl(organizationId: string): Promise<ConstructionGlResult> {
  const db = getDb();
  const res: ConstructionGlResult = { billsPosted: 0, transactionsPosted: 0, unlinkedPaidPosted: 0, reused: 0, skipped: [] };
  if (!db) return { ...res, error: "Database is not configured." };
  if (!(await orgGlReady(db, organizationId))) {
    return { ...res, error: "Chart of accounts not seeded for this organization — seed it first." };
  }
  try {
    const bills = await db
      .select({ id: devInvoices.id, no: devInvoices.invoiceNumber })
      .from(devInvoices)
      .where(
        and(
          eq(devInvoices.organizationId, organizationId),
          eq(devInvoices.invoiceType, "payable"),
          inArray(devInvoices.status, LIVE_BILL_STATUSES),
        ),
      )
      .orderBy(asc(devInvoices.issueDate));
    for (const b of bills) {
      const r = await db.transaction((tx) => postBillToGl(tx, organizationId, b.id));
      if (r.outcome === "posted") res.billsPosted++;
      else if (r.outcome === "exists") res.reused++;
      else res.skipped.push({ ref: b.no, reason: r.reason ?? "skipped" });
    }

    const txns = await db
      .select({ id: devTransactions.id, code: devTransactions.transactionCode })
      .from(devTransactions)
      .where(eq(devTransactions.organizationId, organizationId))
      .orderBy(asc(devTransactions.transactionDate));
    for (const t of txns) {
      const r = await db.transaction((tx) => postTransactionToGl(tx, organizationId, t.id));
      if (r.outcome === "posted") res.transactionsPosted++;
      else if (r.outcome === "exists") res.reused++;
      else if (r.reason !== "internal transfer") res.skipped.push({ ref: t.code, reason: r.reason ?? "skipped" });
    }

    // Legacy: paid on the bill without a bank row → AP to suspense.
    const paid = await db
      .select({
        id: devInvoices.id,
        no: devInvoices.invoiceNumber,
        total: devInvoices.totalMinor,
        paid: devInvoices.paidMinor,
        date: devInvoices.statusChangedAt,
        issue: devInvoices.issueDate,
        linked: sql<string>`coalesce((select sum(t.amount_minor) from dev_transactions t
                 where t.related_invoice_id = "dev_invoices"."id" and t.organization_id = ${organizationId}
                   and t.direction = 'outflow'), 0)::text`,
      })
      .from(devInvoices)
      .where(
        and(
          eq(devInvoices.organizationId, organizationId),
          eq(devInvoices.invoiceType, "payable"),
          notInArray(devInvoices.status, ["draft", "cancelled", "voided"]),
          sql`${devInvoices.paidMinor} > 0`,
        ),
      );
    for (const b of paid) {
      const unlinked = BigInt(b.paid) - BigInt(b.linked);
      if (unlinked <= BigInt(0)) continue;
      if (await findEntry(db, organizationId, UNLINKED_PAID_SOURCE, b.id)) {
        res.reused++;
        continue;
      }
      const ap = await billApUsd(db, organizationId, b.id);
      if (!ap) continue;
      const usd = (ap * unlinked * BigInt(2) + BigInt(b.total)) / (BigInt(b.total) * BigInt(2));
      if (usd <= BigInt(0)) continue;
      await post(db, organizationId, {
        date: b.date ? b.date.toISOString().slice(0, 10) : String(b.issue),
        memo: `Bill ${b.no}: paid outside the bank ledger — reconcile in 2900 Suspense`,
        table: UNLINKED_PAID_SOURCE,
        id: b.id,
        externalRef: b.no,
        lines: [
          { accountCode: GL.ap, debitMinor: usd },
          { accountCode: GL.suspense, creditMinor: usd },
        ],
      });
      res.unlinkedPaidPosted++;
    }
  } catch (e) {
    return { ...res, error: errorText(e, "Posting failed.") };
  }
  return res;
}

